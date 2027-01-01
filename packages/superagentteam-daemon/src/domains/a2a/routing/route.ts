import type { AgentConfig, ProviderFailureDiagnostics, SopTurnTrace } from "@superagentteam/shared/types";
import type { MemoryCueService } from "../../../memory/turn-cues.ts";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../../../observability/runtime-telemetry.ts";
import type { A2ALog } from "../../../shared/a2a-log.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { AttachmentStore } from "../../attachments/store.ts";
import type { HistoryAssembler, HistoryWindow } from "../../context/assembler.ts";
import type { PreparedDispatch } from "../../execution/invoke-single-agent.ts";
import { loadSatMcpCatalog, resolveMcpActivation } from "../../mcp/index.ts";
import type { MessageStore } from "../../messages/store.ts";
import type { SessionArtifactStore } from "../../sessions/artifacts.ts";
import { buildSessionBootstrapBlock } from "../../sessions/bootstrap.ts";
import { formatSessionHandoffBlock, type SessionHandoffStore } from "../../sessions/handoff.ts";
import type { AgentSessionStore } from "../../sessions/store.ts";
import { type SopTurnPlan, SopTurnPlanError, type SopTurnPlanner } from "../../sop-platform/sop-turn-plan.ts";
import type { SystemPromptBuildResult, SystemPromptOptions } from "../../system-prompt/builder.ts";
import type { TaskStore } from "../../tasks/store.ts";
import type { ThreadStore } from "../../threads/store.ts";
import { runTurnContextPipeline } from "../../turn-context/pipeline.ts";
import type { TurnContextInput, TurnContextTrace, TurnPriorResponse } from "../../turn-context/types.ts";

// F044 route layer (0007 §3.5): QueueProcessor hands the Phase-A prepared
// targets to AgentRouter. routeParallel MUST assemble every child context at
// the batch boundary before any provider invocation starts, so siblings never
// observe each other's answers. routeSerial is the single-target operator/A2A
// hop (and the explicit serial mode for worklist tests); it keeps the same
// assemble → run → T2 commit → cleanup shape instead of bypassing the route.
// Phase B lives inside the runner (invoke-single-agent); the route owns T2.

export interface TurnContext {
	/** History snapshot captured by the route, not by the turn itself. */
	window: HistoryWindow;
	/** Prompt built from that same snapshot. */
	prompt: string;
	/** F079: images from the triggering message, passed to the pi RPC prompt. */
	images?: Array<{ data: string; mimeType: string }>;
	/** F089.3: explicit curated skill dirs for this turn (base first, SOP role after). */
	skillPaths?: string[];
	/** F128: exact worker tool allowlist for this turn (pi builtins + base/SOP SAT tools). */
	toolLoadout?: string[];
	/** F089.3: resolved SOP / prompt / skill plan audit for the turn. */
	sopTrace?: SopTurnTrace;
	/** F091: SAT-level system prompt appended to pi's default prompt. */
	systemPrompt?: string;
	/** F091: revision built for this turn; the actually injected revision lands on SopTurnTrace after worker acquisition. */
	systemPromptRevision?: string;
	/** F093.2: per-hook turn-context trace (not persisted yet; logged by the route). */
	turnContextTrace?: TurnContextTrace;
	/** F144: digest of the active MCP config for this turn (worker reuse fence). */
	mcpConfigDigest?: string;
}

export type PriorResponse = TurnPriorResponse;

export interface AgentTurnResult {
	agentId: string;
	turnExecutionId: string;
	responseMessageId: string;
	status: "completed" | "failed" | "interrupted" | "canceled";
	/** Fallback body; the durable draft is canonical when present. */
	responseText: string;
	/** F078: provider failure diagnostics persisted on the failed response lifecycle. */
	diagnostics?: ProviderFailureDiagnostics;
}

export interface AgentTurnInput {
	prepared: PreparedDispatch;
	context: TurnContext;
}

/**
 * T1 result plus the carrier release the route must call AFTER its T2 commit
 * (0007 §3.5 step 11 before step 14). The turn keeps ownership of worker
 * acquisition/release mechanics; the route owns when the release happens.
 */
export interface AgentTurnCompletion {
	result: AgentTurnResult;
	release(): Promise<void>;
}

export interface TurnRunner {
	run(input: AgentTurnInput): Promise<AgentTurnCompletion>;
}

export interface RouteCommitter {
	commit(result: AgentTurnResult): unknown;
}

export type AssembleContext = (prepared: PreparedDispatch, priorResponses: readonly PriorResponse[]) => TurnContext;

export interface RouteError {
	agentId: string;
	error: unknown;
	/** `assemble` never entered Phase B; `run` committed or attempted Phase B. */
	stage: "assemble" | "run";
}

export interface RouteResult {
	mode: "parallel" | "serial";
	results: AgentTurnResult[];
	errors: RouteError[];
}

export interface AgentRouterDeps {
	assemble: AssembleContext;
	runner: TurnRunner;
	committer: RouteCommitter;
	/** Structured lifecycle/error log; T2 failures must never be silent (P3-c). */
	log?: A2ALog;
	/** F055: thread-first telemetry (best-effort). */
	telemetry?: RuntimeTelemetry;
}

export class AgentRouter {
	private readonly deps: AgentRouterDeps;
	private readonly telemetry: RuntimeTelemetry;

	constructor(deps: AgentRouterDeps) {
		this.deps = deps;
		this.telemetry = deps.telemetry ?? disabledRuntimeTelemetry("agent_router");
	}

	/**
	 * 0007 §3.5 routeAgents(mode). Parallel setup is synchronous and completes
	 * for every target before the first runner starts; per-target failures are
	 * isolated and returned for QueueProcessor's convergence/T3 ownership.
	 */
	async routeAgents(targets: readonly PreparedDispatch[], mode: "parallel" | "serial"): Promise<RouteResult> {
		const first = targets[0];
		const span = this.telemetry.startSpan(
			"superagentteam.route",
			{
				"thread.id": first?.threadId ?? "unknown",
				"user.id": first?.userId ?? "unknown",
				"invocation.id": first?.parentInvocationId ?? "unknown",
				"queue.entry.id": first?.queueEntryId ?? "unknown",
				"target.count": targets.length,
				phase: mode,
			},
			first?.trace,
		);
		const tracedTargets = targets.map((target) => ({ ...target, ...(span ? { trace: span.context } : {}) }));
		try {
			const result =
				mode === "serial" ? await this.routeSerial(tracedTargets) : await this.routeParallel(tracedTargets);
			span?.setAttribute("status", result.errors.length > 0 ? "partial" : "ok");
			span?.setStatus(result.errors.length > 0 ? "error" : "ok");
			if (result.errors.length > 0) this.telemetry.recordError("route", "target_error");
			return result;
		} catch (error) {
			span?.setStatus("error", "route_failed");
			this.telemetry.recordError("route", "exception");
			throw error;
		} finally {
			span?.end();
		}
	}

	private async routeParallel(targets: readonly PreparedDispatch[]): Promise<RouteResult> {
		const errors: RouteError[] = [];
		const worklist: Array<{ prepared: PreparedDispatch; context: TurnContext }> = [];

		// Barrier: no runner may start until all contexts are assembled.
		for (const prepared of targets) {
			try {
				worklist.push({ prepared, context: this.deps.assemble(prepared, []) });
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "assemble" });
			}
		}

		const settled = await Promise.all(
			worklist.map(async (item) => {
				try {
					const completion = await this.deps.runner.run(item);
					if (!completion) throw new Error(`turn_runner_returned_null: ${item.prepared.agentId}`);
					this.commit(completion.result);
					await this.release(completion);
					return { result: completion.result };
				} catch (error) {
					return { error };
				}
			}),
		);

		const results: AgentTurnResult[] = [];
		for (let index = 0; index < settled.length; index += 1) {
			const item = settled[index]!;
			if ("error" in item) {
				errors.push({ agentId: worklist[index]!.prepared.agentId, error: item.error, stage: "run" });
			} else if (item.result) {
				results.push(item.result);
			}
		}
		return { mode: "parallel", results, errors };
	}

	private async routeSerial(targets: readonly PreparedDispatch[]): Promise<RouteResult> {
		const results: AgentTurnResult[] = [];
		const errors: RouteError[] = [];
		const priorResponses: PriorResponse[] = [];

		for (const prepared of targets) {
			let context: TurnContext;
			try {
				context = this.deps.assemble(prepared, priorResponses);
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "assemble" });
				continue;
			}
			try {
				const completion = await this.deps.runner.run({ prepared, context });
				if (!completion) throw new Error(`turn_runner_returned_null: ${prepared.agentId}`);
				this.commit(completion.result);
				await this.release(completion);
				results.push(completion.result);
				priorResponses.push({ agentId: completion.result.agentId, content: completion.result.responseText });
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "run" });
			}
		}
		return { mode: "serial", results, errors };
	}

	/**
	 * Carrier release is cleanup, not turn outcome: a failing release must not
	 * turn an already-terminal T1 into a provider-phase error (the worker lease
	 * reaper owns the fallout).
	 */
	private async release(completion: AgentTurnCompletion): Promise<void> {
		try {
			await completion.release();
		} catch (error) {
			this.deps.log?.("warn", "route_carrier_release_failed", {
				status: completion.result.status,
				phase: "cleanup",
			});
			void error;
		}
	}

	/** T2 failure leaves response_pending for T4; it never fails the turn. */
	private commit(result: AgentTurnResult): void {
		try {
			this.deps.committer.commit(result);
		} catch (error) {
			// ResponseRecoveryService owns the retry; the route only guarantees
			// the failure is observable instead of silently swallowed.
			this.deps.log?.("warn", "route_t2_commit_failed", {
				status: result.status,
				phase: "t2",
			});
			void error;
		}
	}
}

export interface ContextAssemblerDeps {
	assembler: HistoryAssembler;
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	/** F079: reader for images attached to the triggering message. */
	attachments?: AttachmentStore | null;
	/** F089.3: daemon-owned SOP turn-plan resolver. */
	sopTurnPlanner?: SopTurnPlanner;
	/** F095.5: thread-scoped task reader for the per-turn task snapshot hook. */
	tasks?: Pick<TaskStore, "list">;
	/** F091: system prompt builder (test seam). */
	systemPromptBuilder?: (agent: AgentConfig, options?: SystemPromptOptions) => SystemPromptBuildResult;
	/** F109.3: bounded turn-context memory cues (failure-isolated; absent disables cues). */
	memoryCues?: Pick<MemoryCueService, "forTurn">;
	/** F123: default-write project governance before planning a turn on an active SOP binding. */
	ensureProjectGovernance?: (projectPath: string) => void;
	/** F116: one-shot session handoff note store (failure-isolated; absent disables). */
	sessionHandoffs?: SessionHandoffStore;
	/** F118: sealed session chain/artifacts for first-turn bootstrap. */
	sessions?: Pick<AgentSessionStore, "get" | "listByThread">;
	sessionArtifacts?: Pick<SessionArtifactStore, "getByThread">;
	/** F144: host-owned MCP catalog path; absent disables MCP activation. */
	mcpCatalogPath?: string;
	clock?: () => number;
	log?: A2ALog;
}

/**
 * 0007 §3.5.1 context assembly for one child: queue-source snapshot first,
 * then the exact prompt. Serial prior responses are appended after the thread
 * snapshot so the next target can see earlier answers without mutating the
 * history window/ack boundary.
 */
export function createContextAssembler(deps: ContextAssemblerDeps): AssembleContext {
	return (prepared, priorResponses) => {
		const sourceMessage =
			prepared.sourceMessageId === null
				? null
				: deps.messages.get(prepared.sourceMessageId, { includeDeleted: true });
		const window = deps.assembler.loadHistory(prepared.threadId, prepared.agentId, undefined, {
			...(sourceMessage !== null ? { upToSeq: sourceMessage.seq } : {}),
			...(prepared.sourceMessageId !== null ? { includeSourceMessageId: prepared.sourceMessageId } : {}),
		});
		const thread = deps.threads.get(prepared.threadId);
		if (!thread) throw new Error(`route_thread_missing: ${prepared.threadId}`);
		// F144: the host catalog is the only MCP server source; activation is
		// scoped by this thread's project path and the acting agent.
		let mcpActivation: ReturnType<typeof resolveMcpActivation> | undefined;
		if (deps.mcpCatalogPath) {
			try {
				mcpActivation = resolveMcpActivation({
					catalog: loadSatMcpCatalog(deps.mcpCatalogPath),
					projectPath: thread.projectPath,
					agentId: prepared.agentId,
				});
			} catch (error) {
				deps.log?.("warn", "mcp_catalog_unavailable", {
					thread_id: thread.id,
					agent_id: prepared.agentId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		if (
			deps.ensureProjectGovernance &&
			thread.sopBinding?.status === "active" &&
			thread.projectPath.trim() !== "" &&
			thread.projectPath.trim() !== "default"
		) {
			try {
				deps.ensureProjectGovernance(thread.projectPath);
			} catch (error) {
				deps.log?.("warn", "project.bootstrap_failed", {
					thread_id: thread.id,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		let tasks: TurnContextInput["tasks"];
		if (deps.tasks) {
			try {
				tasks = deps.tasks.list({ threadId: prepared.threadId, limit: 200 }).tasks;
			} catch (error) {
				deps.log?.("warn", "task_snapshot_unavailable", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		let sopTurnPlan: SopTurnPlan | null = null;
		if (deps.sopTurnPlanner) {
			try {
				sopTurnPlan = deps.sopTurnPlanner({ thread, agent: prepared.agentConfig });
			} catch (error) {
				if (error instanceof SopTurnPlanError) {
					deps.log?.("warn", "sop.plan_invalid", {
						thread_id: prepared.threadId,
						agent_id: prepared.agentId,
						sop_definition_id: thread.sopBinding?.sopDefinitionId ?? null,
						code: error.code,
					});
				}
				throw error;
			}
		}
		if (sopTurnPlan) {
			const trace = sopTurnPlan.trace;
			if (trace.sopDefinitionId !== null || trace.agentSopDefinitionId !== null) {
				deps.log?.("info", "sop.binding_resolved", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					sop_definition_id: trace.sopDefinitionId,
					sop_version: trace.sopVersion,
					sop_revision: trace.sopRevision,
					acting_role: trace.actingRole,
					agent_sop_definition_id: trace.agentSopDefinitionId,
					agent_sop_role_id: trace.agentSopRoleId,
				});
			}
			if (sopTurnPlan.drift) {
				const drift = sopTurnPlan.drift;
				deps.log?.("warn", "sop.drift_detected", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					sop_definition_id: drift.sopDefinitionId,
					sop_version: drift.pinnedVersion,
					compiled_version: drift.compiledVersion,
					sop_revision: drift.pinnedRevision,
					compiled_revision: drift.compiledRevision,
					version_drift: drift.versionDrift,
					revision_drift: drift.revisionDrift,
				});
			}
			if (trace.degraded) {
				deps.log?.("warn", "sop.plan_invalid", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					sop_definition_id: trace.sopDefinitionId,
					code: trace.degraded,
					stage_hint: trace.stageHint ?? null,
				});
			} else {
				deps.log?.("info", "sop.plan_resolved", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					sop_definition_id: trace.sopDefinitionId,
					acting_role: trace.actingRole,
					plan_hash: trace.planHash,
					instruction_plan_hash: trace.promptPlanHash,
					base_skill_count: trace.baseSkillIds.length,
					sop_skill_count: trace.sopSkillIds.length,
					task_skill_count: trace.taskSkillIds.length,
					skill_hash_count: Object.keys(trace.skillContentHashes).length,
					stage_hint: trace.stageHint ?? null,
				});
			}
		}
		const participants = deps.threads.listParticipants(prepared.threadId);
		const knownAgents = [...deps.registry.agents.values()]
			.filter((agent) => agent.enabled)
			.map((agent) => ({
				id: agent.id,
				displayName: agent.displayName,
				mentionPatterns: agent.mentionPatterns,
			}));
		let memoryCuesBlock: string | undefined;
		if (deps.memoryCues) {
			try {
				const cue = deps.memoryCues.forTurn({
					thread,
					userId: prepared.userId,
					stageHint: sopTurnPlan?.trace.stageHint ?? null,
					...(tasks !== undefined ? { tasks } : {}),
					windowRows: window.source ? [...window.rows, window.source] : window.rows,
				});
				if (cue) memoryCuesBlock = cue.block;
			} catch (error) {
				deps.log?.("warn", "memory_cues_unavailable", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		let handoffNoteBlock: string | undefined;
		if (deps.sessionHandoffs) {
			try {
				const note = deps.sessionHandoffs.claimForTurn(
					prepared.threadId,
					prepared.agentId,
					(deps.clock ?? Date.now)(),
				);
				if (note) handoffNoteBlock = formatSessionHandoffBlock(note);
			} catch (error) {
				deps.log?.("warn", "session_handoff_unavailable", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		let sessionBootstrapBlock: string | undefined;
		if (deps.sessions && deps.sessionArtifacts) {
			try {
				const session = deps.sessions.get(prepared.agentSessionId);
				if (session) {
					const chain = deps.sessions.listByThread(prepared.threadId, prepared.agentId);
					const artifacts = deps.sessionArtifacts.getByThread(prepared.threadId, prepared.agentId);
					const bootstrap = buildSessionBootstrapBlock({ session, chain, artifacts });
					if (bootstrap) sessionBootstrapBlock = bootstrap.block;
				}
			} catch (error) {
				deps.log?.("warn", "session_bootstrap_unavailable", {
					thread_id: prepared.threadId,
					agent_id: prepared.agentId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
		const turnContextPlan = runTurnContextPipeline({
			thread,
			agent: prepared.agentConfig,
			window,
			participants,
			knownAgents,
			priorResponses,
			sopTurnPlan,
			...(tasks !== undefined ? { tasks } : {}),
			...(memoryCuesBlock !== undefined ? { memoryCuesBlock } : {}),
			...(handoffNoteBlock !== undefined ? { handoffNoteBlock } : {}),
			...(sessionBootstrapBlock !== undefined ? { sessionBootstrapBlock } : {}),
			...(mcpActivation && mcpActivation.toolNames.length > 0 ? { mcpExtraToolNames: mcpActivation.toolNames } : {}),
			...(deps.systemPromptBuilder ? { systemPromptBuilder: deps.systemPromptBuilder } : {}),
		});
		if (mcpActivation && mcpActivation.servers.length > 0) {
			deps.log?.("info", "mcp.config.resolved", {
				thread_id: thread.id,
				agent_id: prepared.agentId,
				servers: mcpActivation.servers.map((entry) => entry.name),
				exposures: [...new Set(mcpActivation.servers.map((entry) => entry.exposure))],
				tool_count: mcpActivation.toolNames.length,
				config_digest: mcpActivation.digest.slice(0, 12),
			});
		}
		if (sopTurnPlan && sopTurnPlan.warnings.length > 0) {
			deps.log?.("warn", "sop_plan_warning", {
				thread_id: prepared.threadId,
				agent_id: prepared.agentId,
				warnings: sopTurnPlan.warnings,
			});
		}
		const sopWarnings = new Set(sopTurnPlan?.warnings ?? []);
		const hookWarnings = turnContextPlan.warnings.filter((warning) => !sopWarnings.has(warning));
		if (hookWarnings.length > 0) {
			deps.log?.("warn", "turn_context_warning", {
				thread_id: prepared.threadId,
				agent_id: prepared.agentId,
				warnings: hookWarnings,
			});
		}
		const images: NonNullable<TurnContext["images"]> = [];
		if (deps.attachments && sourceMessage?.extra?.attachments) {
			for (const attachment of sourceMessage.extra.attachments) {
				if (!attachment.mimeType.startsWith("image/")) continue;
				const stored = deps.attachments.read(prepared.threadId, attachment.id);
				if (!stored) continue;
				images.push({ data: stored.bytes.toString("base64"), mimeType: stored.meta.mimeType });
			}
		}
		deps.log?.("info", "route_context_assembled", {
			thread_id: prepared.threadId,
			invocation_id: prepared.parentInvocationId,
			agent_id: prepared.agentId,
			mode: window.mode,
			boundary_seq: window.boundarySeq,
			// F135: rows exclude the trigger (`window.source`), which is delivered as
			// the final `## Current turn` block; keep row_count as delivered messages.
			row_count: window.rows.length + (window.source ? 1 : 0),
			system_prompt_revision: turnContextPlan.systemPromptRevision,
			turn_context_plan_hash: turnContextPlan.trace.planHash,
			turn_context_hooks_fired: turnContextPlan.trace.stages.reduce(
				(count, stage) => count + stage.hooks.filter((hook) => hook.status === "fired").length,
				0,
			),
			turn_context_hooks: turnContextPlan.trace.stages.flatMap((stage) =>
				stage.hooks.map((hook) => ({
					stage: stage.stage,
					hookId: hook.hookId,
					status: hook.status,
					...(hook.reasonCode ? { reasonCode: hook.reasonCode } : {}),
				})),
			),
			...(prepared.sourceMessageId !== null ? { source_record_id: prepared.sourceMessageId } : {}),
		});
		return {
			window,
			prompt: turnContextPlan.prompt,
			systemPrompt: turnContextPlan.systemPrompt,
			systemPromptRevision: turnContextPlan.systemPromptRevision,
			...(images.length > 0 ? { images } : {}),
			...(turnContextPlan.skillPaths.length > 0 ? { skillPaths: [...turnContextPlan.skillPaths] } : {}),
			...(turnContextPlan.toolLoadout.length > 0 ? { toolLoadout: [...turnContextPlan.toolLoadout] } : {}),
			...(turnContextPlan.sopTrace ? { sopTrace: turnContextPlan.sopTrace } : {}),
			...(mcpActivation ? { mcpConfigDigest: mcpActivation.digest } : {}),
			turnContextTrace: turnContextPlan.trace,
		};
	};
}
