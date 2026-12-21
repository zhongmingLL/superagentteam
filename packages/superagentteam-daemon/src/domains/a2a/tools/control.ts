import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Hold, InvocationCredential, ThreadContextInput, TurnExecution } from "@superagentteam/shared/types";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../../../observability/runtime-telemetry.ts";
import { ApprovalError } from "../../approvals/index.ts";
import type { InvocationCredentialStore } from "../../credentials/store.ts";
import type { HoldCommandRunner } from "../../holds/command-runner.ts";
import { HoldError } from "../../holds/index.ts";
import type { HoldService } from "../../holds/service.ts";
import type { TurnExecutionStore } from "../../invocation/index.ts";
import { RichBlockError, type RichBlockService } from "../../rich-blocks/service.ts";
import { TaskError } from "../../tasks/index.ts";
import type { WorkerBindingStore, WorkerStore } from "../../workers/store.ts";
import type { MultiMentionInput, MultiMentionOrchestrator } from "../multi-mention/orchestrator.ts";
import type { ThreadContextService } from "./thread-context.ts";
import {
	type A2AToolContext,
	A2AToolError,
	type A2AToolService,
	type CrossPostMessageInput,
	type ListAgentsInput,
	type PostMessageInput,
	type RecordSopGateInput,
	type UpdateWorkflowStageInput,
} from "./tool-service.ts";
import { A2A_V1_TOOL_NAMES, type A2A_V1ToolName } from "./tool-surface.ts";

// F018 R5-a: credential-scoped local control channel for the v1 pi extension.
// A worker process authenticates with its child-TurnExecution token; the
// server re-checks credential state, worker binding, and running turn before
// dispatching to the four A2A services or the F031 rich-block producer. No
// task/role/run coordinates.

const MAX_FRAME_BYTES = 4 * 1024 * 1024;
const MAX_CONNECTIONS = 128;
const DEFAULT_LEASE_TTL_MS = 300_000;

export type A2AControlErrorCode =
	| "invalid_request"
	| "invalid_token"
	| "worker_mismatch"
	| "turn_not_running"
	| "unknown_tool"
	| "internal_error";

export class A2AControlError extends Error {
	readonly code: A2AControlErrorCode;

	constructor(code: A2AControlErrorCode, message?: string) {
		super(message ?? code);
		this.code = code;
		this.name = "A2AControlError";
	}
}

export interface A2AControlServerDeps {
	socketPath: string;
	credentials: InvocationCredentialStore;
	turns: TurnExecutionStore;
	workers: WorkerStore;
	bindings: WorkerBindingStore;
	a2aTools: A2AToolService;
	multiMention: MultiMentionOrchestrator;
	threadContext: ThreadContextService;
	richBlocks: RichBlockService;
	holds: HoldService;
	holdCommands: HoldCommandRunner | null;
	/** F055: thread-first tool spans (best-effort). */
	telemetry?: RuntimeTelemetry;
	clock?: () => number;
	leaseTtlMs?: number;
}

interface ControlRequest {
	id?: string;
	type?: string;
	workerId?: string;
	token?: string;
	toolName?: string;
	input?: Record<string, unknown>;
	piExtToolCallId?: string;
}

export function defaultA2AControlSocketPath(dataDir: string): string {
	if (process.platform === "win32") return `\\\\.\\pipe\\superagentteam-a2a-${process.pid}`;
	const preferred = join(dataDir, "a2a.sock");
	if (Buffer.byteLength(preferred, "utf8") <= 100) return preferred;
	const hash = createHash("sha256").update(dataDir).digest("hex").slice(0, 16);
	const user = typeof process.getuid === "function" ? String(process.getuid()) : "user";
	return join(tmpdir(), `superagentteam-a2a-${user}`, `a2a-${hash}.sock`);
}

function requiredString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() === "") {
		throw new A2AControlError("invalid_request", `${field} is required`);
	}
	return value;
}

function objectInput(value: unknown): Record<string, unknown> {
	if (value === undefined || value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new A2AControlError("invalid_request", "input must be an object");
	}
	return value as Record<string, unknown>;
}

function requiredInteger(value: unknown, field: string): number {
	if (typeof value !== "number" || !Number.isInteger(value)) {
		throw new A2AControlError("invalid_request", `${field} must be an integer`);
	}
	return value;
}

export class A2AControlServer {
	readonly socketPath: string;
	private readonly deps: A2AControlServerDeps;
	private readonly clock: () => number;
	private readonly telemetry: RuntimeTelemetry;
	private readonly leaseTtlMs: number;
	private server: Server | null = null;
	private readonly sockets = new Set<Socket>();
	private started = false;

	constructor(deps: A2AControlServerDeps) {
		this.deps = deps;
		this.socketPath = deps.socketPath;
		this.clock = deps.clock ?? Date.now;
		this.telemetry = deps.telemetry ?? disabledRuntimeTelemetry("a2a_control");
		this.leaseTtlMs = deps.leaseTtlMs ?? DEFAULT_LEASE_TTL_MS;
	}

	get isStarted(): boolean {
		return this.started;
	}

	async start(): Promise<string> {
		if (this.started) return this.socketPath;
		if (process.platform !== "win32") {
			const socketDir = dirname(this.socketPath);
			mkdirSync(socketDir, { recursive: true, mode: 0o700 });
			chmodSync(socketDir, 0o700);
			if (existsSync(this.socketPath)) {
				try {
					unlinkSync(this.socketPath);
				} catch {
					// A live server may still own the path; listen will fail closed.
				}
			}
		}
		const server = createServer((socket) => this.accept(socket));
		server.maxConnections = MAX_CONNECTIONS;
		await new Promise<void>((resolve, reject) => {
			const onError = (error: Error): void => {
				server.off("listening", onListening);
				reject(error);
			};
			const onListening = (): void => {
				server.off("error", onError);
				resolve();
			};
			server.once("error", onError);
			server.once("listening", onListening);
			server.listen(this.socketPath);
		});
		if (process.platform !== "win32") chmodSync(this.socketPath, 0o600);
		this.server = server;
		this.started = true;
		return this.socketPath;
	}

	async stop(): Promise<void> {
		if (!this.started) return;
		this.started = false;
		for (const socket of this.sockets) socket.destroy();
		this.sockets.clear();
		const server = this.server;
		this.server = null;
		if (server) {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
		if (process.platform !== "win32" && existsSync(this.socketPath)) {
			try {
				unlinkSync(this.socketPath);
			} catch {
				// Best effort cleanup.
			}
		}
	}

	private accept(socket: Socket): void {
		this.sockets.add(socket);
		let buffer = "";
		let closed = false;
		const close = (): void => {
			if (closed) return;
			closed = true;
			this.sockets.delete(socket);
			socket.destroy();
		};
		socket.setEncoding("utf8");
		socket.on("data", (chunk: string) => {
			buffer += chunk;
			while (true) {
				const index = buffer.indexOf("\n");
				if (index < 0) break;
				const line = buffer.slice(0, index);
				buffer = buffer.slice(index + 1);
				if (Buffer.byteLength(line, "utf8") > MAX_FRAME_BYTES) {
					close();
					return;
				}
				void this.handleLine(socket, line);
			}
			if (Buffer.byteLength(buffer, "utf8") > MAX_FRAME_BYTES) close();
		});
		socket.on("close", () => this.sockets.delete(socket));
		socket.on("error", () => this.sockets.delete(socket));
	}

	private async handleLine(socket: Socket, line: string): Promise<void> {
		const trimmed = line.trim();
		if (trimmed === "") return;
		let request: ControlRequest;
		try {
			request = JSON.parse(trimmed) as ControlRequest;
		} catch {
			this.reply(socket, { ok: false, error: { code: "invalid_json", message: "invalid JSON request" } });
			return;
		}
		try {
			const result = await this.handle(request);
			this.reply(socket, { id: request.id, ok: true, result });
		} catch (error) {
			if (
				error instanceof A2AControlError ||
				error instanceof A2AToolError ||
				error instanceof RichBlockError ||
				error instanceof HoldError ||
				error instanceof ApprovalError ||
				error instanceof TaskError
			) {
				this.reply(socket, { id: request.id, ok: false, error: { code: error.code, message: error.message } });
				return;
			}
			this.reply(socket, {
				id: request.id,
				ok: false,
				error: {
					code: "internal_error",
					message: error instanceof Error ? error.message : String(error),
				},
			});
		}
	}

	private async handle(request: ControlRequest): Promise<unknown> {
		if (request.type === "heartbeat") {
			const workerId = requiredString(request.workerId, "workerId");
			this.resolveWorker(request, false);
			this.deps.workers.heartbeat(workerId, this.clock(), this.leaseTtlMs);
			return { workerId };
		}
		if (request.type === "a2a_call") return this.handleA2ACall(request);
		if (request.type === "rich_block_create") return this.handleRichBlockCreate(request);
		throw new A2AControlError("invalid_request", `unknown control request type ${String(request.type)}`);
	}

	private handleRichBlockCreate(request: ControlRequest): unknown {
		const input = objectInput(request.input);
		const { credential } = this.resolveWorker(request, true);
		if (!credential.allowedTools.includes("create_rich_block")) {
			throw new A2AToolError("tool_not_allowed", "credential does not allow create_rich_block");
		}
		const span = this.telemetry.startToolSpan(credential.turnExecutionId, {
			"tool.name": "create_rich_block",
			"tool.category": "rich",
			"thread.id": credential.threadId,
			"user.id": credential.userId,
			"agent.id": credential.agentId,
			"invocation.id": credential.parentInvocationId,
			"turn.execution.id": credential.turnExecutionId,
		});
		try {
			const result = this.deps.richBlocks.create(credential.turnExecutionId, input.block);
			span?.setStatus("ok");
			this.telemetry.recordTool("create_rich_block", "rich", "ok");
			return result;
		} catch (error) {
			span?.setStatus("error", "rich_block_failed");
			this.telemetry.recordError("tool", "rich_block_error");
			this.telemetry.recordTool("create_rich_block", "rich", "error");
			throw error;
		} finally {
			span?.end();
		}
	}

	private async handleA2ACall(request: ControlRequest): Promise<unknown> {
		const toolName = requiredString(request.toolName, "toolName") as A2A_V1ToolName;
		if (!(A2A_V1_TOOL_NAMES as readonly string[]).includes(toolName)) {
			throw new A2AControlError("unknown_tool", `unknown A2A tool ${toolName}`);
		}
		const piExtToolCallId = requiredString(request.piExtToolCallId, "piExtToolCallId");
		const input = objectInput(request.input);
		const { credential, turn } = this.resolveWorker(request, true);
		const credentialTool = toolName.slice("superagentteam_".length);
		if (!credential.allowedTools.includes(credentialTool)) {
			throw new A2AToolError("tool_not_allowed", `credential does not allow ${toolName}`);
		}
		const ctx: A2AToolContext = {
			threadId: credential.threadId,
			userId: credential.userId,
			callerAgentId: credential.agentId,
			callerTurnExecutionId: credential.turnExecutionId,
			callerParentInvocationId: turn.parentInvocationId,
			piExtToolCallId,
			triggerMessageId: turn.causal.triggerMessageId,
			a2aDepth: turn.causal.a2aDepth ?? 0,
			multiMentionCallbackDepth: turn.causal.multiMentionCallbackDepth ?? null,
			multiMentionRequestId: turn.causal.multiMentionRequestId ?? null,
			now: this.clock(),
		};
		const span = this.telemetry.startToolSpan(credential.turnExecutionId, {
			"tool.name": credentialTool,
			"tool.category": "a2a",
			"tool.call.id": piExtToolCallId,
			"thread.id": credential.threadId,
			"user.id": credential.userId,
			"agent.id": credential.agentId,
			"invocation.id": turn.parentInvocationId,
			"turn.execution.id": credential.turnExecutionId,
			"a2a.depth": ctx.a2aDepth ?? 0,
		});
		let status = "ok";
		try {
			let result: unknown;
			switch (toolName) {
				case "superagentteam_post_message":
					result = this.deps.a2aTools.postMessage(ctx, input as unknown as PostMessageInput);
					break;
				case "superagentteam_cross_post_message":
					result = this.deps.a2aTools.crossPostMessage(ctx, input as unknown as CrossPostMessageInput);
					break;
				case "superagentteam_multi_mention":
					result = this.deps.multiMention.create(ctx, input as unknown as MultiMentionInput);
					break;
				case "superagentteam_thread_context":
					result = this.deps.threadContext.read(
						{
							threadId: credential.threadId,
							userId: credential.userId,
							callerAgentId: credential.agentId,
						},
						input as ThreadContextInput,
					);
					break;
				case "superagentteam_list_agents":
					result = this.deps.a2aTools.listAgents(input as unknown as ListAgentsInput);
					break;
				case "superagentteam_feat_index":
					result = this.deps.a2aTools.featIndex(ctx, input);
					break;
				case "superagentteam_workspace_navigate":
					result = await this.deps.a2aTools.workspaceNavigate(ctx, input);
					break;
				case "superagentteam_preview_open":
					result = await this.deps.a2aTools.previewOpen(ctx, input);
					break;
				case "superagentteam_publish_image":
					result = this.deps.a2aTools.publishImage(ctx, input);
					break;
				case "superagentteam_start_vote":
					result = this.deps.a2aTools.startVote(ctx, input);
					break;
				case "superagentteam_cast_vote":
					result = this.deps.a2aTools.castVote(ctx, input);
					break;
				case "superagentteam_create_task":
					result = this.deps.a2aTools.createTask(ctx, input);
					break;
				case "superagentteam_update_task":
					result = await this.deps.a2aTools.updateTask(ctx, input);
					break;
				case "superagentteam_list_tasks":
					result = this.deps.a2aTools.listTasks(ctx, input);
					break;
				case "superagentteam_handoff_task":
					result = this.deps.a2aTools.handoffTask(ctx, input);
					break;
				case "superagentteam_return_task":
					result = this.deps.a2aTools.returnTask(ctx, input);
					break;
				case "superagentteam_release_task":
					result = this.deps.a2aTools.releaseTask(ctx, input);
					break;
				case "superagentteam_list_custody":
					result = this.deps.a2aTools.listCustody(ctx, input);
					break;
				case "superagentteam_track_pr":
					result = this.deps.a2aTools.trackPr(ctx, input);
					break;
				case "superagentteam_track_issue":
					result = this.deps.a2aTools.trackIssue(ctx, input);
					break;
				case "superagentteam_close_contract_task":
					result = this.deps.a2aTools.closeContractTask(ctx, input);
					break;
				case "superagentteam_update_workflow_stage":
					result = this.deps.a2aTools.updateWorkflowStage(ctx, input as unknown as UpdateWorkflowStageInput);
					break;
				case "superagentteam_get_workflow_sop":
					result = this.deps.a2aTools.getWorkflowSop(ctx, input);
					break;
				case "superagentteam_search_evidence":
					result = this.deps.a2aTools.searchEvidence(ctx, input);
					break;
				case "superagentteam_memory_read":
					result = this.deps.a2aTools.memoryRead(ctx, input);
					break;
				case "superagentteam_list_recent":
					result = this.deps.a2aTools.listRecent(ctx, input);
					break;
				case "superagentteam_record_sop_gate":
					result = this.deps.a2aTools.recordSopGate(ctx, input as unknown as RecordSopGateInput);
					break;
				case "superagentteam_request_review":
					result = this.deps.a2aTools.requestReview(ctx, input);
					break;
				case "superagentteam_ack_review_request":
					result = this.deps.a2aTools.ackReviewRequest(ctx, input);
					break;
				case "superagentteam_record_review_verdict":
					result = this.deps.a2aTools.recordReviewVerdict(ctx, input);
					break;
				case "superagentteam_hold_ball":
					result = this.handleHoldBall(credential, turn, input, piExtToolCallId);
					break;
				case "superagentteam_get_hold_status":
					result = this.handleGetHoldStatus(credential, input);
					break;
				case "superagentteam_request_approval":
					result = this.deps.a2aTools.requestApproval(ctx, input);
					break;
				case "superagentteam_get_approval":
					result = this.deps.a2aTools.getApproval(ctx, input);
					break;
				case "superagentteam_withdraw_approval":
					result = this.deps.a2aTools.withdrawApproval(ctx, input);
					break;
				case "superagentteam_propose_schedule":
					result = this.deps.a2aTools.proposeSchedule(ctx, input);
					break;
				case "superagentteam_propose_thread":
					result = this.deps.a2aTools.proposeThread(ctx, input);
					break;
				case "superagentteam_propose_session_handoff":
					result = this.deps.a2aTools.proposeSessionHandoff(ctx, input);
					break;
			}
			span?.setStatus("ok");
			return result;
		} catch (error) {
			status = "error";
			span?.setStatus("error", "a2a_tool_failed");
			this.telemetry.recordError("tool", "a2a_tool_error");
			throw error;
		} finally {
			span?.end();
			this.telemetry.recordTool(credentialTool, "a2a", status);
		}
	}

	private handleHoldBall(
		credential: InvocationCredential,
		turn: TurnExecution,
		input: Record<string, unknown>,
		piExtToolCallId: string,
	): unknown {
		const reason = requiredString(input.reason, "reason");
		const nextStep = requiredString(input.nextStep, "nextStep");
		const wake = objectInput(input.wake);
		const kind = requiredString(wake.kind, "wake.kind");
		if (kind === "command") {
			if (!this.deps.holdCommands) {
				throw new HoldError("hold_command_unavailable", "hold_command_runner_unavailable");
			}
			const now = this.clock();
			const argv = Array.isArray(wake.argv) ? (wake.argv as string[]) : [];
			const armed = this.deps.holds.armCommand({
				threadId: credential.threadId,
				userId: credential.userId,
				agentId: credential.agentId,
				sourceTurnExecutionId: credential.turnExecutionId,
				sourceMessageId: turn.causal.triggerMessageId ?? `turn:${credential.turnExecutionId}`,
				toolCallId: piExtToolCallId,
				reason,
				nextStep,
				argv,
				cwd: typeof wake.cwd === "string" ? wake.cwd : undefined,
				timeoutMs: typeof wake.timeoutMs === "number" ? wake.timeoutMs : undefined,
				now,
			});
			if (armed.outcome === "held") {
				try {
					this.deps.holdCommands.launch(armed.command.commandJobId);
				} catch {
					this.deps.holds.failCommandHold(
						armed.command.holdId,
						"hold_command_spawn_failed",
						this.clock(),
						"failed",
					);
				}
			}
			return {
				status: "held",
				holdId: armed.hold.holdId,
				mode: armed.hold.mode,
				wakeAt: armed.wakeAt,
				deadlineAt: armed.deadlineAt,
				holdsInWindow: armed.holdsInWindow,
				maxHoldsPerWindow: armed.maxHoldsPerWindow,
				supersededHoldId: armed.supersededHoldId,
				replayed: armed.outcome === "replayed",
				command: {
					commandJobId: armed.command.commandJobId,
					argv: armed.command.argv,
					cwd: armed.command.cwd,
					timeoutMs: armed.command.timeoutMs,
					status: armed.command.status,
				},
			};
		}
		if (kind !== "timer") {
			throw new HoldError("hold_event_source_unavailable", "hold_event_source_unavailable");
		}
		const afterMs = requiredInteger(wake.afterMs, "wake.afterMs");
		const waitFor = objectInput(wake.waitFor);
		const subject = requiredString(waitFor.subject, "wake.waitFor.subject");
		const expectedSignal = requiredString(waitFor.expectedSignal, "wake.waitFor.expectedSignal");
		const deadlineAt = requiredInteger(waitFor.deadlineAt, "wake.waitFor.deadlineAt");
		const armed = this.deps.holds.arm({
			threadId: credential.threadId,
			userId: credential.userId,
			agentId: credential.agentId,
			sourceTurnExecutionId: credential.turnExecutionId,
			sourceMessageId: turn.causal.triggerMessageId ?? `turn:${credential.turnExecutionId}`,
			toolCallId: piExtToolCallId,
			reason,
			nextStep,
			afterMs,
			waitFor: { subject, expectedSignal, deadlineAt },
			now: this.clock(),
		});
		return {
			status: "held",
			holdId: armed.hold.holdId,
			mode: armed.hold.mode,
			wakeAt: armed.wakeAt,
			deadlineAt: armed.deadlineAt,
			holdsInWindow: armed.holdsInWindow,
			maxHoldsPerWindow: armed.maxHoldsPerWindow,
			supersededHoldId: armed.supersededHoldId,
			replayed: armed.outcome === "replayed",
		};
	}

	private handleGetHoldStatus(credential: InvocationCredential, input: Record<string, unknown>): unknown {
		const requestedHoldId =
			typeof input.holdId === "string" && input.holdId.trim() !== "" ? input.holdId.trim() : null;
		if (requestedHoldId) {
			const hold = this.deps.holds.get(requestedHoldId);
			if (!hold || hold.threadId !== credential.threadId) {
				throw new HoldError("hold_not_found", `hold_not_found: ${requestedHoldId}`);
			}
			return hold.agentId === credential.agentId
				? this.holdStatusView(hold, true)
				: this.holdStatusView(hold, false);
		}
		const active = this.deps.holds.getActive(credential.threadId, credential.agentId);
		return active ? this.holdStatusView(active, true) : { status: "none", holdId: null };
	}

	private holdStatusView(hold: Hold, full: boolean): Record<string, unknown> {
		if (full) return { ...hold, command: this.deps.holds.getCommand(hold.holdId) };
		return {
			holdId: hold.holdId,
			threadId: hold.threadId,
			agentId: hold.agentId,
			mode: hold.mode,
			status: hold.status,
			wakeAt: hold.wakeAt,
			deadlineAt: hold.deadlineAt,
		};
	}

	private resolveWorker(
		request: ControlRequest,
		requireRunningTurn: boolean,
	): { credential: InvocationCredential; turn: TurnExecution } {
		const workerId = requiredString(request.workerId, "workerId");
		const token = requiredString(request.token, "token");
		const verified = this.deps.credentials.verifyToken(token);
		if (!verified.ok) throw new A2AControlError("invalid_token", verified.reason);
		const credential = verified.credential;
		const binding = this.deps.bindings.getBySession(credential.agentSessionId);
		if (!binding || binding.workerId !== workerId) {
			throw new A2AControlError("worker_mismatch", "worker is not bound to this credential session");
		}
		const turn = this.deps.turns.get(credential.turnExecutionId);
		if (!turn) throw new A2AControlError("turn_not_running", "turn execution not found");
		if (requireRunningTurn && turn.status !== "running") {
			throw new A2AControlError("turn_not_running", `turn is ${turn.status}`);
		}
		return { credential, turn };
	}

	private reply(socket: Socket, payload: Record<string, unknown>): void {
		if (socket.destroyed) return;
		socket.write(`${JSON.stringify(payload)}\n`);
	}
}
