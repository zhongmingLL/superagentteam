import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import {
	type ApprovalRequestInput,
	DEFAULT_REPORTING_MODE,
	type DeclaredWorkMode,
	isDeclaredWorkMode,
	isReportingMode,
	type ReportingMode,
	suggestedReportingModeForWorkMode,
	type Thread,
	type ThreadProposal,
	type ThreadProposalOverrides,
	type ThreadRevisionChoices,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "./store.ts";

const TITLE_MAX = 200;
const WHY_MAX = 2_000;
const AGENT_ID_MAX = 200;
const THREAD_ID_MAX = 200;
const INSTRUCTION_MAX = 2_000;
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
	/** F112 Phase 2: original proposal fields inherited when re-proposing after a revision request. */
	inherited?: ThreadProposal;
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
	wakeTargets: string[];
}

export interface ThreadProposalDecisionContext {
	sourceThreadId: string;
	userId: string;
	title: string;
	threads: ThreadStore;
	registry: AgentRegistry;
}

export interface ResolvedThreadProposalDecision {
	title: string;
	proposal: ThreadProposal;
	overrides: ThreadProposalOverrides | null;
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

function optionalBoolean(value: unknown, field: string): boolean | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "boolean") fail("thread_proposal_invalid", `${field} must be a boolean`);
	return value;
}

function readReportingMode(value: unknown, field: string): ReportingMode {
	if (!isReportingMode(value)) {
		fail("thread_proposal_invalid", `${field} must be none, final-only, state-transitions, or blocking-ack`);
	}
	return value;
}

function readDeclaredWorkMode(value: unknown, field: string): DeclaredWorkMode {
	if (!isDeclaredWorkMode(value)) {
		fail("thread_proposal_invalid", `${field} must be subtask, parallel, investigation, or standalone`);
	}
	return value;
}

function readPreferredAgentIds(value: unknown, field: string): string[] {
	if (!Array.isArray(value)) fail("thread_proposal_invalid", `${field} must be an array of agent ids`);
	if (value.length > THREAD_PROPOSAL_PREFERRED_AGENTS_MAX) {
		fail("thread_proposal_invalid", `${field} must contain at most ${THREAD_PROPOSAL_PREFERRED_AGENTS_MAX} items`);
	}
	const agents: string[] = [];
	for (const item of value) {
		const agentId = readString(item, `${field} item`, AGENT_ID_MAX);
		if (!agents.includes(agentId)) agents.push(agentId);
	}
	return agents;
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

function readAbsoluteProjectPath(value: unknown): string {
	const projectPath = readString(value, "projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX);
	if (!isAbsolute(projectPath)) {
		fail("thread_proposal_project_path_invalid", "projectPath must be an absolute directory path", 422);
	}
	assertDirectory(projectPath);
	return projectPath;
}

function resolveProjectPath(value: string | undefined, parentThread: Thread): string {
	if (value === undefined) {
		assertDirectory(parentThread.projectPath);
		return parentThread.projectPath;
	}
	return readAbsoluteProjectPath(value);
}

function validateRegisteredAgents(agentIds: readonly string[], registry: AgentRegistry): void {
	for (const agentId of agentIds) {
		const agent = registry.agents.get(agentId);
		if (!agent) fail("thread_proposal_agent_unavailable", `preferred agent ${agentId} was not found`);
		if (!agent.enabled) fail("thread_proposal_agent_unavailable", `preferred agent ${agentId} is disabled`);
	}
}

function readParentThreadId(value: unknown): string | undefined {
	return optionalString(value, "parentThreadId", THREAD_ID_MAX);
}

function resolveParentThread(
	parentThreadId: string | undefined,
	sourceThreadId: string,
	userId: string,
	threads: ThreadStore,
): { id: string; thread: Thread } {
	const id = parentThreadId ?? sourceThreadId;
	const thread = threads.get(id);
	if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
		fail("thread_proposal_thread_unavailable", `parent thread ${id} is unavailable`, 404);
	}
	if (thread.createdBy !== userId) {
		fail("thread_proposal_forbidden", `parent thread ${id} belongs to another user`, 403);
	}
	return { id, thread };
}

function agentHandle(registry: AgentRegistry, agentId: string): string {
	const agent = registry.agents.get(agentId);
	const first = agent?.mentionPatterns[0]?.trim();
	if (!first) return `@${agentId}`;
	return first.startsWith("@") ? first : `@${first}`;
}

function mentionTokens(registry: AgentRegistry): string[] {
	const tokens = new Set<string>();
	for (const agent of registry.agents.values()) {
		tokens.add(`@${agent.id}`);
		for (const pattern of agent.mentionPatterns) {
			const trimmed = pattern.trim();
			if (!trimmed) continue;
			tokens.add(trimmed.startsWith("@") ? trimmed : `@${trimmed}`);
		}
	}
	return [...tokens].sort((left, right) => right.length - left.length);
}

function stripLeadingMentionTokens(text: string, tokens: readonly string[]): string {
	let rest = text.trimStart();
	let changed = true;
	while (changed && rest !== "") {
		changed = false;
		for (const token of tokens) {
			if (!rest.toLowerCase().startsWith(token.toLowerCase())) continue;
			const next = rest.slice(token.length);
			if (next !== "" && !/^\s/u.test(next)) continue;
			rest = next.trimStart();
			changed = true;
			break;
		}
	}
	return rest.trim();
}

function normalizeInitialMessage(
	value: string | undefined,
	preferredAgents: readonly string[],
	registry: AgentRegistry,
): string | undefined {
	if (value === undefined) return undefined;
	if (preferredAgents.length === 0) return value.trim() === "" ? undefined : value;
	const stripped = stripLeadingMentionTokens(value, mentionTokens(registry));
	return stripped === "" ? undefined : stripped;
}

function hasExplicitTag(text: string | undefined, tag: string): boolean {
	if (!text) return false;
	return new RegExp(`#${tag}\\b`, "iu").test(text);
}

function proposalDigest(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);
}

function formatPreferredAgents(preferredAgents: readonly string[]): string {
	return preferredAgents.length === 0 ? "未指定（仅保留 seed 消息）" : preferredAgents.join(", ");
}

export function threadProposalThreadId(approvalId: string): string {
	return `thread:${createHash("sha256").update(`proposal\u0000${approvalId}`).digest("hex").slice(0, 32)}`;
}

export function threadProposalSeedMessageId(approvalId: string): string {
	return `msg:proposal-seed:${approvalId}`;
}

/** Validate and normalize a typed thread proposal coming from an agent/tool or stored JSON. */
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
	const preferredAgents = readPreferredAgentIds(raw.preferredAgents, "preferredAgents");
	const parentThreadId = readParentThreadId(raw.parentThreadId);
	const initialMessage = optionalString(raw.initialMessage, "initialMessage", THREAD_PROPOSAL_INITIAL_MESSAGE_MAX);
	const reportingMode =
		raw.reportingMode === undefined || raw.reportingMode === null
			? undefined
			: readReportingMode(raw.reportingMode, "reportingMode");
	const declaredWorkMode =
		raw.declaredWorkMode === undefined || raw.declaredWorkMode === null
			? undefined
			: readDeclaredWorkMode(raw.declaredWorkMode, "declaredWorkMode");
	const suggestedPinned = optionalBoolean(raw.suggestedPinned, "suggestedPinned");
	return {
		kind: "thread",
		projectPath,
		...(parentThreadId !== undefined ? { parentThreadId } : {}),
		preferredAgents,
		...(initialMessage !== undefined ? { initialMessage } : {}),
		...(reportingMode !== undefined ? { reportingMode } : {}),
		...(declaredWorkMode !== undefined ? { declaredWorkMode } : {}),
		...(suggestedPinned !== undefined ? { suggestedPinned } : {}),
	};
}

const OVERRIDE_KEYS = new Set([
	"title",
	"projectPath",
	"parentThreadId",
	"preferredAgents",
	"initialMessage",
	"reportingMode",
	"declaredWorkMode",
	"pinned",
]);

/** Validate and normalize operator approve-time overrides for a thread proposal. */
export function readThreadProposalOverrides(value: unknown): ThreadProposalOverrides {
	if (value === undefined || value === null) return {};
	const raw = readObject(value, "overrides");
	for (const key of Object.keys(raw)) {
		if (!OVERRIDE_KEYS.has(key)) fail("thread_proposal_invalid", `overrides.${key} is not supported`);
	}
	const overrides: ThreadProposalOverrides = {};
	if (raw.title !== undefined) overrides.title = readString(raw.title, "overrides.title", TITLE_MAX);
	if (raw.projectPath !== undefined) {
		overrides.projectPath = readString(raw.projectPath, "overrides.projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX);
		if (!isAbsolute(overrides.projectPath)) {
			fail("thread_proposal_project_path_invalid", "projectPath must be an absolute directory path", 422);
		}
	}
	if (raw.parentThreadId !== undefined) {
		overrides.parentThreadId = readString(raw.parentThreadId, "overrides.parentThreadId", THREAD_ID_MAX);
	}
	if (raw.preferredAgents !== undefined) {
		overrides.preferredAgents = readPreferredAgentIds(raw.preferredAgents, "overrides.preferredAgents");
	}
	if (raw.initialMessage !== undefined) {
		overrides.initialMessage =
			raw.initialMessage === null
				? null
				: readString(raw.initialMessage, "overrides.initialMessage", THREAD_PROPOSAL_INITIAL_MESSAGE_MAX);
	}
	if (raw.reportingMode !== undefined) {
		overrides.reportingMode = readReportingMode(raw.reportingMode, "overrides.reportingMode");
	}
	if (raw.declaredWorkMode !== undefined) {
		overrides.declaredWorkMode = readDeclaredWorkMode(raw.declaredWorkMode, "overrides.declaredWorkMode");
	}
	if (raw.pinned !== undefined) overrides.pinned = optionalBoolean(raw.pinned, "overrides.pinned");
	return overrides;
}

const REVISION_CHOICE_KEYS = new Set(["projectPath", "reportingMode", "declaredWorkMode", "pinned"]);

export function readRevisionInstruction(value: unknown): string {
	return readString(value, "instruction", INSTRUCTION_MAX);
}

export function readRevisionChoices(value: unknown): ThreadRevisionChoices | undefined {
	if (value === undefined || value === null) return undefined;
	const raw = readObject(value, "choices");
	for (const key of Object.keys(raw)) {
		if (!REVISION_CHOICE_KEYS.has(key)) fail("thread_proposal_invalid", `choices.${key} is not supported`);
	}
	const choices: ThreadRevisionChoices = {};
	if (raw.projectPath !== undefined) {
		choices.projectPath = readString(raw.projectPath, "choices.projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX);
		if (!isAbsolute(choices.projectPath)) {
			fail("thread_proposal_project_path_invalid", "projectPath must be an absolute directory path", 422);
		}
		assertDirectory(choices.projectPath);
	}
	if (raw.reportingMode !== undefined) {
		choices.reportingMode = readReportingMode(raw.reportingMode, "choices.reportingMode");
	}
	if (raw.declaredWorkMode !== undefined) {
		choices.declaredWorkMode = readDeclaredWorkMode(raw.declaredWorkMode, "choices.declaredWorkMode");
	}
	if (raw.pinned !== undefined) choices.pinned = optionalBoolean(raw.pinned, "choices.pinned");
	return Object.keys(choices).length > 0 ? choices : undefined;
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
	const inherited = deps.inherited;
	const parentThreadId = readParentThreadId(raw.parentThreadId) ?? inherited?.parentThreadId;
	const parent = resolveParentThread(parentThreadId, ctx.threadId, ctx.userId, deps.threads);
	const projectPath = resolveProjectPath(
		raw.projectPath !== undefined
			? readString(raw.projectPath, "projectPath", THREAD_PROPOSAL_PROJECT_PATH_MAX)
			: inherited?.projectPath,
		parent.thread,
	);
	const preferredAgents =
		raw.preferredAgents !== undefined
			? readPreferredAgentIds(raw.preferredAgents, "preferredAgents")
			: [...(inherited?.preferredAgents ?? [])];
	validateRegisteredAgents(preferredAgents, deps.registry);
	const declaredWorkMode =
		raw.declaredWorkMode !== undefined
			? readDeclaredWorkMode(raw.declaredWorkMode, "declaredWorkMode")
			: inherited?.declaredWorkMode;
	const reportingMode =
		raw.reportingMode !== undefined
			? readReportingMode(raw.reportingMode, "reportingMode")
			: (inherited?.reportingMode ?? suggestedReportingModeForWorkMode(declaredWorkMode ?? undefined));
	const rawInitialMessage =
		raw.initialMessage !== undefined
			? readString(raw.initialMessage, "initialMessage", THREAD_PROPOSAL_INITIAL_MESSAGE_MAX)
			: inherited?.initialMessage;
	const initialMessage = normalizeInitialMessage(rawInitialMessage, preferredAgents, deps.registry);
	const suggestedPinned =
		raw.suggestedPinned !== undefined
			? optionalBoolean(raw.suggestedPinned, "suggestedPinned")
			: inherited?.suggestedPinned;
	const expiresInMs = raw.expiresInMs;
	const supersedesApprovalId = optionalString(raw.supersedesApprovalId, "supersedesApprovalId", 200);
	const proposal: ThreadProposal = {
		kind: "thread",
		projectPath,
		parentThreadId: parent.id,
		preferredAgents,
		...(initialMessage !== undefined ? { initialMessage } : {}),
		reportingMode,
		...(declaredWorkMode !== undefined ? { declaredWorkMode } : {}),
		...(suggestedPinned !== undefined ? { suggestedPinned } : {}),
	};
	const impact =
		preferredAgents.length === 0
			? `批准后将创建一个新 thread（项目：${projectPath}；父 thread：${parent.id}；回报模式：${reportingMode}），写入 requester 来源说明，不指定首选 agent（仅保留 seed 消息）。不会修改现有 thread。`
			: `批准后将创建一个新 thread（项目：${projectPath}；父 thread：${parent.id}；回报模式：${reportingMode}），写入 requester 来源说明，并把首选 agent 设为 ${preferredAgents.join(", ")}。不会修改现有 thread。`;
	const planMd = [
		`- proposed title: ${title}`,
		`- projectPath: ${projectPath}`,
		`- parentThreadId: ${parent.id}`,
		`- preferredAgents: ${formatPreferredAgents(preferredAgents)}`,
		`- reportingMode: ${reportingMode}`,
		`- declaredWorkMode: ${declaredWorkMode ?? "（未声明）"}`,
		`- suggestedPinned: ${suggestedPinned === true ? "true" : "false"}`,
		`- source thread: ${ctx.threadId}`,
		`- requester agent: ${ctx.callerAgentId}`,
		"",
		"why:",
		why,
		...(initialMessage !== undefined ? ["", "initial message:", initialMessage] : []),
	].join("\n");
	const targetRefs = [projectPath, parent.id, ...preferredAgents];
	return {
		proposal,
		input: {
			subjectRef: `thread:proposal:${proposalDigest({
				sourceThreadId: ctx.threadId,
				title,
				projectPath,
				parentThreadId: parent.id,
			})}`,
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

/** Resolve operator approve-time overrides into the final proposal used for materialization. */
export function resolveThreadProposalOverrides(
	original: ThreadProposal,
	rawOverrides: unknown,
	ctx: ThreadProposalDecisionContext,
): ResolvedThreadProposalDecision {
	const overrides = readThreadProposalOverrides(rawOverrides);
	const sourceThread = ctx.threads.get(ctx.sourceThreadId);
	if (!sourceThread || (sourceThread.deletedAt !== null && sourceThread.deletedAt !== undefined)) {
		fail("thread_proposal_thread_unavailable", "source thread is unavailable", 404);
	}
	if (sourceThread.createdBy !== ctx.userId) {
		fail("thread_proposal_forbidden", "source thread belongs to another user", 403);
	}
	const finalTitle =
		overrides.title !== undefined ? readString(overrides.title, "overrides.title", TITLE_MAX) : ctx.title;
	const originalParent = original.parentThreadId ?? ctx.sourceThreadId;
	const requestedParent = overrides.parentThreadId ?? originalParent;
	const parent = resolveParentThread(requestedParent, ctx.sourceThreadId, ctx.userId, ctx.threads);
	const reparented = parent.id !== originalParent;
	const requestedProjectPath = overrides.projectPath !== undefined ? overrides.projectPath : undefined;
	let projectPath: string;
	if (requestedProjectPath !== undefined) {
		projectPath = readAbsoluteProjectPath(requestedProjectPath);
	} else if (reparented) {
		projectPath = parent.thread.projectPath;
	} else {
		projectPath = original.projectPath;
	}
	const preferredAgents =
		overrides.preferredAgents !== undefined
			? readPreferredAgentIds(overrides.preferredAgents, "overrides.preferredAgents")
			: [...original.preferredAgents];
	if (overrides.preferredAgents !== undefined) validateRegisteredAgents(preferredAgents, ctx.registry);
	const declaredWorkMode =
		overrides.declaredWorkMode !== undefined ? overrides.declaredWorkMode : original.declaredWorkMode;
	const reportingMode =
		overrides.reportingMode ??
		original.reportingMode ??
		suggestedReportingModeForWorkMode(declaredWorkMode ?? undefined);
	const rawInitialMessage =
		overrides.initialMessage === null
			? undefined
			: overrides.initialMessage !== undefined
				? overrides.initialMessage
				: original.initialMessage;
	const initialMessage = normalizeInitialMessage(rawInitialMessage, preferredAgents, ctx.registry);
	const finalPinned = overrides.pinned !== undefined ? overrides.pinned : original.suggestedPinned;
	const proposal: ThreadProposal = {
		kind: "thread",
		projectPath,
		parentThreadId: parent.id,
		preferredAgents,
		...(initialMessage !== undefined ? { initialMessage } : {}),
		reportingMode,
		...(declaredWorkMode !== undefined ? { declaredWorkMode } : {}),
		...(finalPinned !== undefined ? { suggestedPinned: finalPinned } : {}),
	};
	return {
		title: finalTitle,
		proposal,
		overrides: Object.keys(overrides).length > 0 ? overrides : null,
	};
}

function workModeDescription(mode: DeclaredWorkMode): string {
	switch (mode) {
		case "subtask":
			return "持续跟随来源对话";
		case "parallel":
			return "同组并行推进";
		case "investigation":
			return "一次性相关调查";
		case "standalone":
			return "独立推进；只保留出生来源";
	}
}

function reportingProtocolLines(args: {
	reportingMode: ReportingMode;
	isIdeate: boolean;
	preferredHandles: readonly string[];
	sourceThreadId: string;
	requesterAgentId: string;
}): string[] {
	const routingLine = `**路由目标**：\`superagentteam_cross_post_message({ threadId: "${args.sourceThreadId}", targets: [{ kind: "agent", id: "${args.requesterAgentId}" }], bodyMd: "<汇报正文>" })\`（显式 targets 才会唤醒源 agent；文本 @ 不路由）。`;
	const reporter = args.isIdeate ? args.preferredHandles[0] : undefined;
	switch (args.reportingMode) {
		case "none":
			return [
				"**回报模式：autonomous（无强制回报）** — 本 Thread 自治推进，源 Thread 不默认持有回执责任。",
				"遇 operator 决策 / 阻塞 / 不可逆操作 / 跨 feature 冲突 / 共享文件争用，仍按家规主动用 `superagentteam_cross_post_message` 上报（“无强制回报”≠“禁止上报”）。",
				routingLine,
			];
		case "final-only":
			if (reporter) {
				return [
					`**回报模式：final-only（并行）** — 全部任务完成后由 report-back owner ${reporter}（第一棒）综合并行回复，用 \`superagentteam_cross_post_message\` 回报一次最终总结到主 Thread。`,
					"其它并行的 agent 独立思考 / 回复即可，不要各自 cross-post（由 report-back owner 统一汇总）。",
					"**⚠️ 过程中禁止 cross_post_message 回报主 Thread**（含进度、ACK、中间结果）。",
					"**最终回报专用路由凭证**：",
					routingLine,
				];
			}
			return [
				"**回报模式：final-only** — 本 Thread 自治推进，全部任务完成后由最后一棒 agent 用 `superagentteam_cross_post_message` 回报一次最终总结到主 Thread。",
				"**⚠️ 过程中禁止 cross_post_message 回报主 Thread**（含进度、ACK、中间结果）——协作在本 Thread 内用 `superagentteam_post_message` 显式唤醒。",
				"**最终回报专用路由凭证**：",
				routingLine,
			];
		case "state-transitions":
			if (reporter) {
				return [
					`**回报模式：state-transitions（并行）report-back owner**：${reporter}（第一棒）负责在每个 phase boundary 用 \`superagentteam_cross_post_message\` 回报主 Thread。`,
					"其它并行的 agent 独立回复，由 report-back owner 统一汇总状态。",
					routingLine,
				];
			}
			return [
				"**回报模式：state-transitions** — 在每个 phase boundary（阶段完成 / 重要决策 / 状态切换）用 `superagentteam_cross_post_message` 回报主 Thread。",
				routingLine,
			];
		case "blocking-ack":
			return [
				"**回报模式：blocking-ack** — 遇阻塞点必须等主 Thread ack 才能继续：用 `superagentteam_cross_post_message` 发 `[BLOCKING]` 请求到主 Thread，并等待对方回复（对方消息会自动唤醒你）；非阻塞推进无需逐步回报。",
				"持球在本（下游）Thread；不要用 hold_ball 等另一只猫回复。",
				routingLine,
			];
	}
}

function chainProtocolLines(
	preferredAgents: readonly string[],
	preferredHandles: readonly string[],
	reportingMode: ReportingMode,
): string[] {
	const order = preferredAgents.map((agentId, index) => `${preferredHandles[index]} (${agentId})`).join(" → ");
	const lines = [
		"",
		"## 接力链路",
		`顺序: ${order}`,
		'Server 只 wake 了第一棒；完成你的回合后，用 `superagentteam_post_message({ targets: [{ kind: "agent", id: "<下一棒 agentId>" }], bodyMd: "<传球正文>" })` 把球传给下一棒。',
	];
	for (let index = 0; index < preferredAgents.length - 1; index += 1) {
		lines.push(`- ${preferredAgents[index]} → ${preferredAgents[index + 1]}`);
	}
	if (reportingMode === "final-only") {
		lines.push("- 全部完成后，由最后一棒按上面的路由凭证回报一次最终总结到主 Thread");
	} else if (reportingMode === "state-transitions") {
		lines.push("- 每个 phase boundary 按上面的路由凭证回报主 Thread");
	} else if (reportingMode === "none") {
		lines.push("- 本 Thread 为 autonomous 模式，无强制回报；接力完成即可");
	}
	return lines;
}

function buildMainThreadHeader(args: {
	sourceThreadId: string;
	sourceThreadTitle: string | null;
	requesterAgentId: string;
	preferredAgents: readonly string[];
	preferredHandles: readonly string[];
	registry: AgentRegistry;
	reportingMode: ReportingMode;
	declaredWorkMode?: DeclaredWorkMode;
	isIdeate: boolean;
}): string {
	const lines = ["---", "## 主 Thread", `ID: \`${args.sourceThreadId}\``];
	if (args.sourceThreadTitle) lines.push(`标题: ${args.sourceThreadTitle}`);
	if (args.declaredWorkMode) {
		lines.push(`**协作方式**: ${args.declaredWorkMode}（${workModeDescription(args.declaredWorkMode)}）`);
	}
	lines.push("");
	lines.push(
		...reportingProtocolLines({
			reportingMode: args.reportingMode,
			isIdeate: args.isIdeate,
			preferredHandles: args.preferredHandles,
			sourceThreadId: args.sourceThreadId,
			requesterAgentId: args.requesterAgentId,
		}),
	);
	if (!args.isIdeate && args.preferredAgents.length > 0) {
		lines.push(...chainProtocolLines(args.preferredAgents, args.preferredHandles, args.reportingMode));
	}
	return lines.join("\n");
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
	const { deps, now } = input;
	const proposal = readThreadProposal(input.proposal);
	const sourceThread = deps.threads.get(input.sourceThreadId);
	if (!sourceThread || (sourceThread.deletedAt !== null && sourceThread.deletedAt !== undefined)) {
		fail("thread_proposal_thread_unavailable", "source thread is unavailable", 404);
	}
	if (sourceThread.createdBy !== input.operatorUserId) {
		fail("thread_proposal_forbidden", "source thread belongs to another user", 403);
	}
	const parent = resolveParentThread(
		proposal.parentThreadId ?? input.sourceThreadId,
		input.sourceThreadId,
		input.operatorUserId,
		deps.threads,
	);
	assertDirectory(proposal.projectPath);
	const reportingMode = proposal.reportingMode ?? DEFAULT_REPORTING_MODE;
	const threadId = threadProposalThreadId(input.approvalId);
	const seedMessageId = threadProposalSeedMessageId(input.approvalId);
	const preferredHandles = proposal.preferredAgents.map((agentId) => agentHandle(deps.registry, agentId));
	const rawInitial = proposal.initialMessage;
	const isIdeate = hasExplicitTag(rawInitial, "ideate");
	const displayBody = rawInitial ? stripLeadingMentionTokens(rawInitial, mentionTokens(deps.registry)) : undefined;
	const salutation = preferredHandles.join("\n");
	const displayMessage = [salutation, displayBody].filter((part) => part && part.trim() !== "").join("\n\n");
	const sourceEnvelope = [
		`**来源**: ${input.title}`,
		"",
		input.why,
		...(input.sourceMessageId ? ["", `**源消息**: ${input.sourceMessageId}`] : []),
	].join("\n");
	const seedBase = displayMessage ? `${displayMessage}\n\n---\n${sourceEnvelope}` : sourceEnvelope;
	const header = buildMainThreadHeader({
		sourceThreadId: input.sourceThreadId,
		sourceThreadTitle: sourceThread.title,
		requesterAgentId: input.requesterAgentId,
		preferredAgents: proposal.preferredAgents,
		preferredHandles,
		registry: deps.registry,
		reportingMode,
		declaredWorkMode: proposal.declaredWorkMode,
		isIdeate,
	});
	const seedContent = `${seedBase}\n\n${header}`;
	const sourceMessage = input.sourceMessageId ? deps.messages.get(input.sourceMessageId) : null;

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
				proposal.preferredAgents.length > 0 &&
				JSON.stringify(existingThread.preferredAgents ?? []) !== JSON.stringify(proposal.preferredAgents)
			) {
				deps.threads.setPreferredAgents(threadId, proposal.preferredAgents, now);
			}
		} else {
			deps.threads.create({
				id: threadId,
				projectPath: proposal.projectPath,
				title: input.title,
				titleSource: "agent",
				createdBy: input.operatorUserId,
				parentThreadId: parent.id,
				reportingMode,
				...(proposal.declaredWorkMode ? { declaredWorkMode: proposal.declaredWorkMode } : {}),
				now,
			});
			if (proposal.preferredAgents.length > 0) {
				deps.threads.setPreferredAgents(threadId, proposal.preferredAgents, now);
			}
		}
		for (const agentId of proposal.preferredAgents) {
			deps.threads.addParticipant(threadId, agentId, now);
		}
		if (proposal.suggestedPinned === true) {
			deps.threads.setPinned(threadId, true, now);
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
				...(sourceMessage?.contentBlocks ? { contentBlocks: sourceMessage.contentBlocks } : {}),
				extra: {
					crossPost: {
						sourceThreadId: input.sourceThreadId,
						...(input.sourceMessageId ? { sourceTriggerMessageId: input.sourceMessageId } : {}),
					},
					...(sourceMessage?.extra?.attachments ? { attachments: sourceMessage.extra.attachments } : {}),
				},
				now,
			});

		const routablePreferred = proposal.preferredAgents.filter((agentId) => {
			const agent = deps.registry.agents.get(agentId);
			return agent?.enabled && deps.registry.accounts.has(agent.accountRef);
		});
		const wakeTargets = isIdeate ? routablePreferred : routablePreferred.slice(0, 1);
		if (wakeTargets.length > 0) {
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
						targets: wakeTargets.map((agentId) => ({ kind: "agent", id: agentId })),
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
			} catch (error) {
				if (error instanceof ThreadProposalError) throw error;
				if (error instanceof Error && error.message === "queue_full") {
					fail("thread_proposal_queue_full", "queue is full for the new thread", 409);
				}
				throw error;
			}
		}
		return { ref: threadId, wakeTargets };
	});
}
