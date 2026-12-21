import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import type { ApprovalRequestInput, Thread, ThreadProposal } from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "./store.ts";

const TITLE_MAX = 200;
const WHY_MAX = 2_000;
const AGENT_ID_MAX = 200;
export const THREAD_PROPOSAL_PROJECT_PATH_MAX = 500;
export const THREAD_PROPOSAL_PREFERRED_AGENTS_MAX = 10;
export const THREAD_PROPOSAL_INITIAL_MESSAGE_MAX = 4_000;

export class ThreadProposalError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(code: string, message: string, status = 400) {
		super(message);
		this.name = "ThreadProposalError";
		this.code = code;
		this.status = status;
	}
}

export interface ThreadProposalDeps {
	threads: ThreadStore;
	registry: AgentRegistry;
}

export interface ThreadProposalContext {
	threadId: string;
	userId: string;
	callerAgentId: string;
}

export interface ThreadProposalApprovalDraft {
	input: ApprovalRequestInput;
	proposal: ThreadProposal;
}

export interface ThreadProposalExecutionDeps {
	db: DatabaseSync;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
}

export interface ThreadProposalExecution {
	ref: string;
	wakeEnqueued: boolean;
}

function fail(code: string, message: string, status = 400): never {
	throw new ThreadProposalError(code, message, status);
}

function readObject(value: unknown, field: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("thread_proposal_invalid", `${field} must be an object`);
	}
	return value as Record<string, unknown>;
}

function readString(value: unknown, field: string, max: number): string {
	if (typeof value !== "string") fail("thread_proposal_invalid", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") fail("thread_proposal_invalid", `${field} must not be empty`);
	if (trimmed.length > max) fail("thread_proposal_invalid", `${field} must be at most ${max} characters`);
	return trimmed;
}

function optionalString(value: unknown, field: string, max: number): string | undefined {
	if (value === undefined || value === null) return undefined;
	return readString(value, field, max);
}

function assertDirectory(projectPath: string): void {
	try {
		if (!statSync(projectPath).isDirectory()) {
			fail("thread_proposal_project_path_invalid", `projectPath is not a directory: ${projectPath}`, 422);
		}
	} catch (error) {
		if (error instanceof ThreadProposalError) throw error;
		const code = (error as NodeJS.ErrnoException).code;
		fail(
			"thread_proposal_project_path_invalid",
			code === "ENOENT"
				? `projectPath does not exist: ${projectPath}`
				: `projectPath is not accessible: ${projectPath}`,
			422,
		);
	}
}

function resolveProjectPath(value: unknown, sourceThread: Thread): string {
	if (value === undefined || value === null) {
		assertDirectory(sourceThread.projectPath);
		return sourceThread.projectPath;
	}
	const projectPath = readString(value, "projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX);
	if (!isAbsolute(projectPath)) {
		fail("thread_proposal_project_path_invalid", "projectPath must be an absolute directory path", 422);
	}
	assertDirectory(projectPath);
	return projectPath;
}

function readPreferredAgents(value: unknown, callerAgentId: string, registry: AgentRegistry): string[] {
	let raw: unknown[];
	if (value === undefined || value === null) {
		raw = [callerAgentId];
	} else if (Array.isArray(value)) {
		raw = value;
	} else {
		fail("thread_proposal_invalid", "preferredAgents must be an array of agent ids");
	}
	if (raw.length > THREAD_PROPOSAL_PREFERRED_AGENTS_MAX) {
		fail(
			"thread_proposal_invalid",
			`preferredAgents must contain at most ${THREAD_PROPOSAL_PREFERRED_AGENTS_MAX} items`,
		);
	}
	const preferredAgents: string[] = [];
	for (const item of raw) {
		const agentId = readString(item, "preferredAgents item", AGENT_ID_MAX);
		if (!preferredAgents.includes(agentId)) preferredAgents.push(agentId);
	}
	for (const agentId of preferredAgents) {
		const agent = registry.agents.get(agentId);
		if (!agent) fail("thread_proposal_agent_unavailable", `preferred agent ${agentId} was not found`);
		if (!agent.enabled) fail("thread_proposal_agent_unavailable", `preferred agent ${agentId} is disabled`);
	}
	return preferredAgents;
}

function proposalDigest(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

function formatPreferredAgents(preferredAgents: readonly string[]): string {
	return preferredAgents.length === 0 ? "未指定（仅保留 seed 消息）" : preferredAgents.join(", ");
}

function buildSeedContent(
	proposal: ThreadProposal,
	meta: { title: string; why: string; sourceMessageId: string | null },
): string {
	const envelope = [
		`**来源**: ${meta.title}`,
		meta.why,
		...(meta.sourceMessageId ? [`**源消息**: ${meta.sourceMessageId}`] : []),
	].join("\n\n");
	return proposal.initialMessage ? `${proposal.initialMessage}\n\n---\n\n${envelope}` : envelope;
}

export function threadProposalThreadId(approvalId: string): string {
	return `thread:${createHash("sha256").update(`proposal\u0000${approvalId}`).digest("hex").slice(0, 32)}`;
}

export function threadProposalSeedMessageId(approvalId: string): string {
	return `msg:proposal-seed:${approvalId}`;
}

/** Validate and normalize a typed thread proposal coming from an agent/tool. */
export function readThreadProposal(value: unknown): ThreadProposal {
	const raw = readObject(value, "proposal");
	if (raw.kind !== "thread") fail("thread_proposal_invalid", "proposal.kind must be thread");
	const projectPath = readString(raw.projectPath, "projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX);
	if (!isAbsolute(projectPath)) {
		fail("thread_proposal_invalid", "projectPath must be an absolute directory path");
	}
	if (!Array.isArray(raw.preferredAgents)) {
		fail("thread_proposal_invalid", "preferredAgents must be an array");
	}
	if (raw.preferredAgents.length > THREAD_PROPOSAL_PREFERRED_AGENTS_MAX) {
		fail(
			"thread_proposal_invalid",
			`preferredAgents must contain at most ${THREAD_PROPOSAL_PREFERRED_AGENTS_MAX} items`,
		);
	}
	const preferredAgents: string[] = [];
	for (const item of raw.preferredAgents) {
		const agentId = readString(item, "preferredAgents item", AGENT_ID_MAX);
		if (!preferredAgents.includes(agentId)) preferredAgents.push(agentId);
	}
	const initialMessage = optionalString(raw.initialMessage, "initialMessage", THREAD_PROPOSAL_INITIAL_MESSAGE_MAX);
	return {
		kind: "thread",
		projectPath,
		preferredAgents,
		...(initialMessage !== undefined ? { initialMessage } : {}),
	};
}

/** Build the approval input for an agent-proposed thread. */
export function buildThreadProposalApproval(
	raw: Record<string, unknown>,
	ctx: ThreadProposalContext,
	deps: ThreadProposalDeps,
): ThreadProposalApprovalDraft {
	const title = readString(raw.title, "title", TITLE_MAX);
	const why = readString(raw.why, "why", WHY_MAX);
	const sourceThread = deps.threads.get(ctx.threadId);
	if (!sourceThread || (sourceThread.deletedAt !== null && sourceThread.deletedAt !== undefined)) {
		fail("thread_proposal_thread_unavailable", "source thread is unavailable", 404);
	}
	if (sourceThread.createdBy !== ctx.userId) {
		fail("thread_proposal_forbidden", "source thread belongs to another user", 403);
	}
	const projectPath = resolveProjectPath(raw.projectPath, sourceThread);
	const preferredAgents = readPreferredAgents(raw.preferredAgents, ctx.callerAgentId, deps.registry);
	const initialMessage = optionalString(raw.initialMessage, "initialMessage", THREAD_PROPOSAL_INITIAL_MESSAGE_MAX);
	const expiresInMs = raw.expiresInMs;
	const supersedesApprovalId = optionalString(raw.supersedesApprovalId, "supersedesApprovalId", 200);
	const proposal: ThreadProposal = {
		kind: "thread",
		projectPath,
		preferredAgents,
		...(initialMessage !== undefined ? { initialMessage } : {}),
	};
	const impact =
		preferredAgents.length === 0
			? `批准后将创建一个新 thread（项目：${projectPath}），写入 requester 来源说明，不指定首选 agent（仅保留 seed 消息）。不会修改现有 thread。`
			: `批准后将创建一个新 thread（项目：${projectPath}），写入 requester 来源说明，并把首选 agent 设为 ${preferredAgents.join(", ")}。不会修改现有 thread。`;
	const planMd = [
		`- proposed title: ${title}`,
		`- projectPath: ${projectPath}`,
		`- preferredAgents: ${formatPreferredAgents(preferredAgents)}`,
		`- source thread: ${ctx.threadId}`,
		`- requester agent: ${ctx.callerAgentId}`,
		"",
		"why:",
		why,
		...(initialMessage !== undefined ? ["", "initial message:", initialMessage] : []),
	].join("\n");
	const targetRefs = [projectPath, ...preferredAgents];
	return {
		proposal,
		input: {
			subjectRef: `thread:proposal:${proposalDigest({ sourceThreadId: ctx.threadId, title, projectPath })}`,
			title,
			summary: why,
			impact,
			requestKind: "action",
			actionKind: "write",
			risk: "medium",
			planMd,
			targetRefs,
			...(typeof expiresInMs === "number" ? { expiresInMs } : {}),
			...(supersedesApprovalId ? { supersedesApprovalId } : {}),
			proposal,
		},
	};
}

/** Execute an accepted thread proposal. Idempotent by approvalId (deterministic thread/seed/queue ids). */
export function executeThreadProposal(input: {
	proposal: ThreadProposal;
	approvalId: string;
	operatorUserId: string;
	requesterAgentId: string;
	sourceThreadId: string;
	sourceMessageId: string | null;
	title: string;
	why: string;
	deps: ThreadProposalExecutionDeps;
	now: number;
}): ThreadProposalExecution {
	const { proposal, deps, now } = input;
	const normalized = readThreadProposal(proposal);
	assertDirectory(normalized.projectPath);
	const sourceThread = deps.threads.get(input.sourceThreadId);
	if (!sourceThread || (sourceThread.deletedAt !== null && sourceThread.deletedAt !== undefined)) {
		fail("thread_proposal_thread_unavailable", "source thread is unavailable", 404);
	}
	if (sourceThread.createdBy !== input.operatorUserId) {
		fail("thread_proposal_forbidden", "source thread belongs to another user", 403);
	}
	const threadId = threadProposalThreadId(input.approvalId);
	const seedMessageId = threadProposalSeedMessageId(input.approvalId);
	const seedContent = buildSeedContent(normalized, {
		title: input.title,
		why: input.why,
		sourceMessageId: input.sourceMessageId,
	});

	return runInTransaction(deps.db, () => {
		const existingThread = deps.threads.get(threadId);
		if (existingThread) {
			if (existingThread.createdBy !== input.operatorUserId) {
				fail("thread_proposal_forbidden", "target thread belongs to another user", 403);
			}
			if (existingThread.deletedAt !== null && existingThread.deletedAt !== undefined) {
				fail("thread_proposal_failed", "target thread was deleted", 409);
			}
			if (
				normalized.preferredAgents.length > 0 &&
				JSON.stringify(existingThread.preferredAgents ?? []) !== JSON.stringify(normalized.preferredAgents)
			) {
				deps.threads.setPreferredAgents(threadId, normalized.preferredAgents, now);
			}
		} else {
			deps.threads.create({
				id: threadId,
				projectPath: normalized.projectPath,
				title: input.title,
				titleSource: "agent",
				createdBy: input.operatorUserId,
				now,
			});
			if (normalized.preferredAgents.length > 0) {
				deps.threads.setPreferredAgents(threadId, normalized.preferredAgents, now);
			}
		}

		const existingSeed = deps.messages.get(seedMessageId);
		const seed =
			existingSeed ??
			deps.messages.append({
				id: seedMessageId,
				threadId,
				from: { kind: "agent", agentId: input.requesterAgentId },
				content: seedContent,
				lifecycle: { kind: "input", dispatchRefs: [] },
				extra: {
					crossPost: {
						sourceThreadId: input.sourceThreadId,
						...(input.sourceMessageId ? { sourceTriggerMessageId: input.sourceMessageId } : {}),
					},
				},
				now,
			});

		let wakeEnqueued = false;
		const wakeTarget = normalized.preferredAgents.find((agentId) => {
			const agent = deps.registry.agents.get(agentId);
			return agent?.enabled && deps.registry.accounts.has(agent.accountRef);
		});
		if (wakeTarget) {
			try {
				const enqueued = deps.queue.enqueue(
					{
						threadId,
						sourceRecordId: seed.id,
						messageId: seed.id,
						attempt: 1,
						owner: { kind: "system", service: "thread_proposal" },
						kind: "message_wake",
						from: { kind: "agent", agentId: input.requesterAgentId },
						content: seed.content,
						targets: [{ kind: "agent", id: wakeTarget }],
						priority: "normal",
						execution: {
							a2aParentTurnExecutionId: null,
							a2aTriggerMessageId: seed.id,
							a2aDepth: 0,
							multiMentionRequestId: null,
							multiMentionCallbackDepth: null,
						},
					},
					now,
				);
				if (enqueued.outcome === "conflict") {
					fail("thread_proposal_wake_conflict", "seed wake conflicts with an existing queue admission", 409);
				}
				wakeEnqueued = true;
			} catch (error) {
				if (error instanceof ThreadProposalError) throw error;
				if (error instanceof Error && error.message === "queue_full") {
					fail("thread_proposal_queue_full", "queue is full for the new thread", 409);
				}
				throw error;
			}
		}
		return { ref: threadId, wakeEnqueued };
	});
}
