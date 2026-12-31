import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
	type ActionLease,
	type AgentCapabilityTier,
	type ApprovalRequestInput,
	type CustodyListResult,
	type DispatchGateState,
	type FeatureIndexResult,
	MAX_A2A_DEPTH,
	type QueueTarget,
	type ReviewAckRecord,
	type ReviewFinding,
	type ReviewRequestRecord,
	type ReviewVerdict,
	type ReviewVerdictRecord,
	SOP_DEFINITIONS_BY_ID,
	type SopGateRecord,
	type SopSelectionRecord,
	type SopWorkflowChecks,
	type StoredMessage,
	type TaskDispatchAction,
	type TaskDispatchRecord,
	type TaskItem,
	type TaskListResult,
	type TaskView,
	type ThreadProposal,
	type ThreadSopBinding,
	type WorkflowGateDecisionView,
	type WorkflowReviewRequestView,
	type WorkflowReviewView,
	type WorkflowSopView,
} from "@superagentteam/shared/types";
import { runInTransaction } from "../../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../../infrastructure/events/bus.ts";
import {
	type MemoryReadResult,
	type MemoryRecentResult,
	type MemorySearchResult,
	MemoryToolError,
	type MemoryToolService,
} from "../../../memory/tools.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { ApprovalService } from "../../approvals/index.ts";
import type { AttachmentStore } from "../../attachments/store.ts";
import type { InvocationCredentialStore } from "../../credentials/store.ts";
import { FeatureIndexError, normalizeFeatureId, readFeatureIndex } from "../../feature-index/index.ts";
import { PublishImageError, type PublishImageResult, publishWorkspaceImage } from "../../media/publish-image.ts";
import type { MessageStore } from "../../messages/store.ts";
import { hasLineStartOperatorMention } from "../../messages/user-mention.ts";
import { openPreview, type PreviewOpenResult, PreviewTargetError } from "../../preview/open.ts";
import type { QueueLedgerStore } from "../../queue/ledger/store.ts";
import { buildSchedulerProposalApproval, SchedulerProposalError } from "../../scheduler/proposal.ts";
import type { SchedulerStore } from "../../scheduler/store.ts";
import { buildSessionHandoffApproval, SessionHandoffError } from "../../sessions/handoff.ts";
import type { AgentSessionStore } from "../../sessions/store.ts";
import { resolveProjectProfile } from "../../sop-platform/project-profile.ts";
import {
	resolveAgentModelIdentity,
	resolveCapabilityTier,
	resolveLeadArchitect,
	resolveRoleCandidates,
	selectAcceptorCandidate,
	selectCoderCandidate,
	selectLeadArchitect,
	selectReviewerCandidate,
} from "../../sop-platform/sop-role-selection.ts";
import { buildWorkflowRuleEvaluation } from "../../sop-platform/sop-rule-eval.ts";
import {
	isSopCheckStatus,
	materializeWorkflowChecks,
	SOP_WORKFLOW_CHECK_KEYS,
} from "../../sop-platform/workflow-checks.ts";
import {
	parseTaskWaitInput,
	type TaskActor,
	type TaskHandoffResult,
	type TaskLeaseReleaseResult,
	type TaskLeaseReturnResult,
	type TaskService,
	type TaskUpdateOptions,
	type TaskWaitBaselineProvider,
} from "../../tasks/index.ts";
import { buildThreadProposalApproval, ThreadProposalError } from "../../threads/proposal.ts";
import type { ThreadStore, UpdateSopStageBulletinInput } from "../../threads/store.ts";
import {
	type VoteCastResult,
	VoteError,
	type VoteErrorCode,
	type VoteService,
	type VoteStartResult,
} from "../../votes/index.ts";
import { WorkspaceError } from "../../workspace/files.ts";
import {
	navigateWorkspace,
	WorkspaceNavigateInputError,
	type WorkspaceNavigateResult,
} from "../../workspace/navigate.ts";
import type { LoopGuardService } from "../loop-guard.ts";

// F018 R3-a A2A text tools (0007 §3.8): post_message / cross_post_message.
// One agent target max; message + queue + dispatchRefs are one transaction.
// The queue processor creates the parent/child and appends the dispatchRefs.

const MAX_BODY_BYTES = 32 * 1024;

/** 0007 §3.7: the v1 child credential owns this A2A tool allowlist. */
export const A2A_CREDENTIAL_TOOL_NAMES = [
	"post_message",
	"cross_post_message",
	"multi_mention",
	"thread_context",
	"list_agents",
	"feat_index",
	"workspace_navigate",
	"preview_open",
	"publish_image",
	"start_vote",
	"cast_vote",
	"search_evidence",
	"memory_read",
	"list_recent",
	"create_task",
	"update_task",
	"list_tasks",
	"handoff_task",
	"return_task",
	"release_task",
	"list_custody",
	"track_pr",
	"track_issue",
	"close_contract_task",
	"update_workflow_stage",
	"get_workflow_sop",
	"hold_ball",
	"get_hold_status",
	"request_approval",
	"get_approval",
	"withdraw_approval",
	"propose_schedule",
	"propose_thread",
	"propose_session_handoff",
	"record_sop_gate",
	"request_review",
	"ack_review_request",
	"record_review_verdict",
] as const;

export type A2ACredentialTool = (typeof A2A_CREDENTIAL_TOOL_NAMES)[number];

/** F031: response presentation tools share the same child credential fence. */
export const RESPONSE_CREDENTIAL_TOOL_NAMES = ["create_rich_block"] as const;

export const WORKER_CREDENTIAL_TOOL_NAMES = [...A2A_CREDENTIAL_TOOL_NAMES, ...RESPONSE_CREDENTIAL_TOOL_NAMES] as const;

export type A2AToolErrorCode =
	| "invalid_input"
	| "body_empty"
	| "body_too_large"
	| "use_multi_mention"
	| "use_post_message"
	| "agent_not_found"
	| "agent_disabled"
	| "account_not_found"
	| "thread_not_found"
	| "thread_deleted"
	| "thread_access_denied"
	| "thread_project_path_required"
	| "attachments_unavailable"
	| "invalid_reply_to"
	| "invalid_anchor"
	| "invalid_cursor"
	| "invalid_window"
	| "a2a_depth_exceeded"
	| "loop_guard"
	| "pi_ext_tool_call_conflict"
	| "pi_ext_tool_call_replay_missing"
	| "queue_full"
	| "queue_admission_conflict"
	| "credential_not_found"
	| "credential_terminal"
	| "tool_not_allowed"
	| "multi_mention_invalid_targets"
	| "multi_mention_invalid_callback"
	| "multi_mention_invalid_timeout"
	| "multi_mention_cascade"
	| "multi_mention_not_found"
	| "multi_mention_auto_delivery"
	| "sop_binding_not_active"
	| "sop_stage_unknown"
	| "sop_stage_version_conflict"
	| "sop_role_unknown"
	| "sop_role_pin_invalid"
	| "sop_lead_architect_missing"
	| "sop_lead_architect_invalid"
	| "sop_capability_unfilled"
	| "sop_reviewer_unavailable"
	| "sop_acceptor_unavailable"
	| "sop_model_identity_missing"
	| "sop_discussion_not_authorized"
	| "sop_discussion_unavailable"
	| "sop_gate_unknown"
	| "sop_gate_not_authorized"
	| "sop_gate_stale_operator_message"
	| "feature_index_unavailable"
	| "memory_unavailable"
	| "session_unavailable"
	| "workspace_path_invalid"
	| "workspace_path_denied"
	| "workspace_path_not_found"
	| "workspace_not_a_file"
	| "review_request_not_found"
	| "review_not_reviewer"
	| "review_head_mismatch"
	| "review_already_verdict"
	| VoteErrorCode;

export class A2AToolError extends Error {
	readonly code: A2AToolErrorCode;

	constructor(code: A2AToolErrorCode, message?: string) {
		super(message ?? code);
		this.code = code;
		this.name = "A2AToolError";
	}
}

export interface A2AToolContext {
	/** Caller's thread. Never the target of post_message. */
	threadId: string;
	userId: string;
	callerAgentId: string;
	callerTurnExecutionId: string;
	/** F102: the parent invocation of this turn (server-derived; execution binding). */
	callerParentInvocationId?: string;
	/** Injected by the pi extension from toolCallId + toolName. */
	piExtToolCallId: string;
	/** Caller turn's causal trigger; used for crossPost.sourceTriggerMessageId. */
	triggerMessageId?: string | null;
	/** Caller's causal A2A depth; the new queue entry uses +1. */
	a2aDepth?: number | null;
	multiMentionCallbackDepth?: number | null;
	/** Set when this turn is executing a multi-mention target (or callback). */
	multiMentionRequestId?: string | null;
	now?: number;
}

export interface A2ATarget {
	kind: "agent" | "role";
	id: string;
	/** F092.2: coder difficulty; only valid on `kind: "role"` targets. */
	requiredCapability?: AgentCapabilityTier;
	/** F092.5: agents to exclude from role selection (e.g. a hard-failed coder). */
	excludeAgentIds?: string[];
}

export interface PostMessageInput {
	targets?: readonly A2ATarget[];
	bodyMd: string;
	replyTo?: string;
	/** F103: task-linked dispatch (派活); requires exactly one agent target. */
	dispatch?: TaskDispatchInput;
}

export interface CrossPostMessageInput extends PostMessageInput {
	/** Target thread; must differ from the caller thread. */
	threadId: string;
}

export interface TaskDispatchInput {
	taskId: string;
	action?: TaskDispatchAction;
	/** F104: explicit reassignment of an active implement lease (generation CAS). */
	replace?: { expectedGeneration: number };
}

export interface UpdateWorkflowStageInput {
	stage: string;
	batonHolder?: string;
	nextSkill?: string | null;
	resumeCapsule?: {
		goal?: string;
		done?: string[];
		currentFocus?: string;
	};
	checks?: Partial<SopWorkflowChecks>;
	featureId?: string | null;
	expectedVersion?: number;
}

export interface GetWorkflowSopInput {
	threadId?: string;
}

export interface RecordSopGateInput {
	gateId: string;
	decision: "approved" | "changes_requested" | "blocked";
	evidenceRefs: readonly string[];
	exactRevision?: string;
	consulted?: readonly string[];
	bodyMd?: string;
}

export interface RecordSopGateResult {
	gate: SopGateRecord;
	message: StoredMessage;
	replayed: boolean;
}

export interface PostMessageResult {
	message: StoredMessage;
	queueEntryId: string | null;
	replayed: boolean;
	warnPingPong?: boolean;
	/** F092.2: provenance when a role target was resolved daemon-side. */
	sopSelection?: SopSelectionRecord[];
	/** F103: present when the message was a task-linked dispatch. */
	taskDispatch?: TaskDispatchResult;
	/** F104: active lease when the dispatch acquired/replaced one. */
	lease?: ActionLease;
}

/** F104: dispatch hit an active lease (or a stale replace generation); no message/wake was created. */
export interface SafeWaitResult {
	outcome: "safe_wait" | "stale_generation";
	lease: ActionLease;
	replayed: false;
}

export interface TaskDispatchResult {
	taskId: string;
	action: TaskDispatchAction;
	messageId: string;
	queueEntryId: string | null;
	sourceThreadId: string;
	targetThreadId: string;
	dispatchGate?: DispatchGateState;
	lease?: ActionLease;
}

export interface CrossPostMessageResult extends PostMessageResult {
	sourceThreadId: string;
	targetThreadId: string;
}

export const AGENT_ROSTER_DEFAULT_LIMIT = 20;
export const AGENT_ROSTER_MAX_LIMIT = 50;
export const MAX_AGENT_ROSTER_FILTER_LENGTH = 100;

/** F093.3: read-only enabled-agent lookup input (all filters optional). */
export interface ListAgentsInput {
	sopDefinitionId?: string;
	roleId?: string;
	capabilityTier?: AgentCapabilityTier;
	limit?: number;
}

/** F093.3: minimal roster projection — no account/model/credential/profile data. */
export interface AgentRosterEntry {
	id: string;
	displayName: string;
	mentionPatterns: string[];
	sopDefinitionId: string | null;
	roleId: string;
	capabilityTier: AgentCapabilityTier;
}

export interface ListAgentsResult {
	agents: AgentRosterEntry[];
	total: number;
	truncated: boolean;
}

export interface A2AToolServiceDeps {
	db: DatabaseSync;
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	credentials: InvocationCredentialStore;
	loopGuard: LoopGuardService;
	approvals: ApprovalService;
	schedulerStore?: SchedulerStore;
	/** F095: thread-scoped task board. */
	tasks?: TaskService;
	/** F109.2: read-only evidence memory tools (search_evidence / memory_read / list_recent). */
	memoryTools?: MemoryToolService;
	/** F100: captures the wait baseline (PR/deployment observation) at registration. */
	waitBaseline?: TaskWaitBaselineProvider;
	/** F116: session store for propose_session_handoff. */
	sessions?: AgentSessionStore;
	/** F115: thread-scoped attachment storage for publish_image. */
	attachments?: AttachmentStore | null;
	/** F117: thread-scoped multi-agent votes. */
	votes?: VoteService;
	changeBus?: ChangeBus;
	/** F113: how long the navigate tool waits for a Hub client ack before returning queued. */
	navigateAckTimeoutMs?: number;
	/** F114: how long the preview tool waits for a Hub client ack before returning queued. */
	previewAckTimeoutMs?: number;
	/** F075: kick the daemon drain immediately after a targeted tool admission. */
	onQueueAdmitted?: (threadId: string) => void;
	clock?: () => number;
}

interface AdmittedMessage {
	message: StoredMessage;
	queueEntryId: string | null;
	replayed: boolean;
	targetThreadId: string;
	sourceThreadId: string;
	warnPingPong?: boolean;
	sopSelection?: SopSelectionRecord[];
	taskDispatch?: TaskDispatchResult;
	lease?: ActionLease;
}

interface AdmittedLeaseConflict {
	outcome: "safe_wait" | "stale_generation";
	lease: ActionLease;
	replayed: false;
	sourceThreadId: string;
	targetThreadId: string;
}

class ReplayRace extends Error {}
class LeaseConflictSignal extends Error {
	readonly result: { outcome: "safe_wait" | "stale_generation"; lease: ActionLease };

	constructor(result: { outcome: "safe_wait" | "stale_generation"; lease: ActionLease }) {
		super(result.outcome);
		this.result = result;
	}
}

function isAdmittedLeaseConflict(value: AdmittedMessage | AdmittedLeaseConflict): value is AdmittedLeaseConflict {
	return "outcome" in value;
}

function fail(code: A2AToolErrorCode, message?: string): never {
	throw new A2AToolError(code, message);
}

function readTaskDispatchInput(
	value: unknown,
): { taskId: string; action: TaskDispatchAction; replace?: { expectedGeneration: number } } | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "object" || Array.isArray(value)) fail("invalid_input", "dispatch must be an object");
	const record = value as Record<string, unknown>;
	const taskId = typeof record.taskId === "string" ? record.taskId.trim() : "";
	if (taskId === "" || taskId.length > 200) fail("invalid_input", "dispatch.taskId is required (1-200 chars)");
	const action = record.action;
	if (action !== undefined && action !== "implement" && action !== "review" && action !== "investigate") {
		fail("invalid_input", "dispatch.action must be implement, review, or investigate");
	}
	const resolvedAction = (action ?? "implement") as TaskDispatchAction;
	let replace: { expectedGeneration: number } | undefined;
	if (record.replace !== undefined && record.replace !== null) {
		if (resolvedAction !== "implement") {
			fail("invalid_input", "dispatch.replace is only valid for action=implement");
		}
		if (typeof record.replace !== "object" || Array.isArray(record.replace)) {
			fail("invalid_input", "dispatch.replace must be an object");
		}
		const expectedGeneration = (record.replace as Record<string, unknown>).expectedGeneration;
		if (typeof expectedGeneration !== "number" || !Number.isInteger(expectedGeneration) || expectedGeneration < 1) {
			fail("invalid_input", "dispatch.replace.expectedGeneration must be a positive integer");
		}
		replace = { expectedGeneration };
	}
	return { taskId, action: resolvedAction, ...(replace ? { replace } : {}) };
}

function composeDispatchBody(
	task: TaskItem,
	dispatch: { taskId: string; action: TaskDispatchAction },
	sourceThreadId: string,
	callerAgentId: string,
	callerBody: string,
): string {
	const why = task.why.replace(/\s+/g, " ").trim().slice(0, 240);
	const lines = [
		`[任务派发] ${task.title}`,
		`- 任务：${task.id}（来源 thread：${sourceThreadId}）`,
		`- 动作：${dispatch.action}`,
		`- 发起：${callerAgentId}`,
		...(why !== "" ? [`- 背景：${why}`] : []),
	];
	return `${lines.join("\n")}\n\n${callerBody}`;
}

function taskDispatchFromMessage(
	message: StoredMessage,
	queueEntryId: string | null,
	sourceThreadId: string,
	targetThreadId: string,
): TaskDispatchResult | undefined {
	const record = message.extra?.taskDispatch;
	if (!record) return undefined;
	return {
		taskId: record.taskId,
		action: record.action,
		messageId: message.id,
		queueEntryId,
		sourceThreadId,
		targetThreadId,
	};
}

export function normalizeTargets(
	raw: readonly A2ATarget[] | undefined,
	options: { allowRole?: boolean } = {},
): A2ATarget[] {
	if (raw === undefined) return [];
	if (!Array.isArray(raw)) fail("invalid_input", "targets must be an array");
	const seen = new Set<string>();
	const targets: A2ATarget[] = [];
	for (const target of raw) {
		if (!target || typeof target.id !== "string" || !target.id.trim()) {
			fail("invalid_input", "targets must be { kind: 'agent' | 'role', id: string }");
		}
		const id = target.id.trim();
		if (target.kind === "agent") {
			if (target.requiredCapability !== undefined || target.excludeAgentIds !== undefined) {
				fail("invalid_input", "requiredCapability/excludeAgentIds are only valid on role targets");
			}
			const key = `agent:${id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			targets.push({ kind: "agent", id });
			continue;
		}
		if (target.kind === "role") {
			if (!options.allowRole) fail("invalid_input", "targets must be { kind: 'agent', id: string }");
			const capability = target.requiredCapability;
			if (
				capability !== undefined &&
				capability !== "light" &&
				capability !== "standard" &&
				capability !== "strong"
			) {
				fail("invalid_input", "requiredCapability must be light/standard/strong");
			}
			let excludeAgentIds: string[] | undefined;
			const rawExclude = (target as { excludeAgentIds?: unknown }).excludeAgentIds;
			if (rawExclude !== undefined) {
				if (
					!Array.isArray(rawExclude) ||
					rawExclude.some((item: unknown) => typeof item !== "string" || item.trim() === "")
				) {
					fail("invalid_input", "excludeAgentIds must be a string array");
				}
				const unique = [...new Set((rawExclude as string[]).map((item) => item.trim()))].sort();
				if (unique.length > 0) excludeAgentIds = unique;
			}
			const key = `role:${id}:${capability ?? ""}:${excludeAgentIds?.join(",") ?? ""}`;
			if (seen.has(key)) continue;
			seen.add(key);
			targets.push({
				kind: "role",
				id,
				...(capability ? { requiredCapability: capability } : {}),
				...(excludeAgentIds ? { excludeAgentIds } : {}),
			});
			continue;
		}
		fail("invalid_input", "targets must be { kind: 'agent' | 'role', id: string }");
	}
	return targets;
}

/** 0007 §3.7: the invocation credential owns the A2A tool allowlist. */
export function assertCredentialAllowsTool(
	credentials: InvocationCredentialStore,
	turnExecutionId: string,
	tool: A2ACredentialTool,
): void {
	const credential = credentials.getByTurn(turnExecutionId);
	if (!credential) fail("credential_not_found");
	if (credential.state !== "active") fail("credential_terminal");
	if (!credential.allowedTools.includes(tool)) fail("tool_not_allowed");
}

/** Stable intent hash for piExtToolCallId replay/conflict (0007 §3.8). */
export function computeA2AToolIntentHash(input: {
	tool: "post_message" | "cross_post_message";
	sourceThreadId: string;
	targetThreadId: string;
	targets: readonly A2ATarget[];
	bodyMd: string;
	replyTo?: string;
	dispatch?: { taskId: string; action: string };
}): string {
	const stable = {
		tool: input.tool,
		sourceThreadId: input.sourceThreadId,
		targetThreadId: input.targetThreadId,
		targets: input.targets
			.map((target) =>
				target.kind === "role"
					? `role:${target.id}:${target.requiredCapability ?? ""}:${[...(target.excludeAgentIds ?? [])].sort().join(",")}`
					: `agent:${target.id}`,
			)
			.sort(),
		body: input.bodyMd,
		replyTo: input.replyTo ?? null,
		dispatch: input.dispatch ? `${input.dispatch.taskId}:${input.dispatch.action}` : null,
	};
	return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

const REVIEW_HEAD_SHA_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REVIEW_SUBJECT_REF_PATTERN = /^[a-z][a-z0-9_-]*:[^\s]{1,220}$/;
const REVIEW_FEATURE_SOURCE_PATTERN = /^docs\/features\/F\d{3,}[-A-Za-z0-9._/]*\.md$/;
const REVIEW_MESSAGE_SOURCE_PATTERN = /^(thread_[A-Za-z0-9_-]+)#([A-Za-z0-9_-]+)$/;

function validateReviewAcceptedSource(sourceRef: string, revision: string): void {
	if (sourceRef.length === 0 || sourceRef.length > 300) {
		fail("invalid_input", "acceptedSourceRef must be 1-300 chars");
	}
	if (revision.length === 0 || revision.length > 200) {
		fail("invalid_input", "acceptedRevision must be 1-200 chars");
	}
	if (REVIEW_FEATURE_SOURCE_PATTERN.test(sourceRef)) {
		if (!REVIEW_HEAD_SHA_PATTERN.test(revision)) {
			fail("invalid_input", "feature acceptedSourceRef requires a full 40/64-char hex acceptedRevision");
		}
		return;
	}
	const messageMatch = REVIEW_MESSAGE_SOURCE_PATTERN.exec(sourceRef);
	if (messageMatch) {
		if (messageMatch[2] !== revision) {
			fail("invalid_input", "message acceptedSourceRef requires acceptedRevision to equal the message id");
		}
		return;
	}
	fail("invalid_input", "acceptedSourceRef must be a docs/features/Fxxx*.md path or thread_<id>#<messageId>");
}

function readReviewFindings(value: unknown): ReviewFinding[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) fail("invalid_input", "findings must be an array");
	if (value.length > 50) fail("invalid_input", "findings supports at most 50 entries");
	const findings: ReviewFinding[] = [];
	for (const [index, raw] of value.entries()) {
		if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
			fail("invalid_input", `findings[${index}] must be an object`);
		}
		const item = raw as Record<string, unknown>;
		const severity = item.severity;
		if (severity !== "P1" && severity !== "P2" && severity !== "P3") {
			fail("invalid_input", `findings[${index}].severity must be P1/P2/P3`);
		}
		const stance = item.stance;
		if (stance !== "fix" && stance !== "accept") {
			fail("invalid_input", `findings[${index}].stance must be fix or accept`);
		}
		const summary = typeof item.summary === "string" ? item.summary.trim() : "";
		if (summary === "" || summary.length > 1000) {
			fail("invalid_input", `findings[${index}].summary must be 1-1000 chars`);
		}
		let file: string | undefined;
		if (item.file !== undefined) {
			if (typeof item.file !== "string" || item.file.trim() === "" || item.file.length > 300) {
				fail("invalid_input", `findings[${index}].file must be 1-300 chars`);
			}
			file = item.file.trim();
		}
		let line: number | undefined;
		if (item.line !== undefined) {
			if (typeof item.line !== "number" || !Number.isSafeInteger(item.line) || item.line < 1) {
				fail("invalid_input", `findings[${index}].line must be a positive integer`);
			}
			line = item.line;
		}
		findings.push({
			severity,
			stance,
			summary,
			...(file !== undefined ? { file } : {}),
			...(line !== undefined ? { line } : {}),
		});
	}
	return findings;
}

function validateReviewFindingRules(verdict: ReviewVerdict, findings: readonly ReviewFinding[]): void {
	const blocking = findings.filter((finding) => finding.severity !== "P3" && finding.stance === "fix");
	if (verdict === "changes_requested") {
		if (blocking.length === 0) {
			fail("invalid_input", "changes_requested requires at least one P1/P2 finding with stance=fix");
		}
		return;
	}
	if (blocking.length > 0) {
		fail("invalid_input", `${verdict} cannot include P1/P2 findings with stance=fix`);
	}
}

function readRosterFilter(value: unknown, field: string): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") fail("invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "" || trimmed.length > MAX_AGENT_ROSTER_FILTER_LENGTH) {
		fail("invalid_input", `${field} must be 1-${MAX_AGENT_ROSTER_FILTER_LENGTH} chars`);
	}
	return trimmed;
}

function readRosterTier(value: unknown): AgentCapabilityTier | undefined {
	if (value === undefined || value === null) return undefined;
	if (value !== "light" && value !== "standard" && value !== "strong") {
		fail("invalid_input", "capabilityTier must be light/standard/strong");
	}
	return value;
}

function readRosterLimit(value: unknown): number {
	if (value === undefined || value === null) return AGENT_ROSTER_DEFAULT_LIMIT;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > AGENT_ROSTER_MAX_LIMIT) {
		fail("invalid_input", `limit must be an integer in 1..${AGENT_ROSTER_MAX_LIMIT}`);
	}
	return value;
}

/**
 * F093.3: read-only, bounded enabled-agent lookup. The projection is limited
 * to roster fields (no account ref, model, credential or profile text) and
 * sorted by id so the same registry always yields the same result.
 */
export function listAgentsFromRegistry(registry: AgentRegistry, input: ListAgentsInput = {}): ListAgentsResult {
	const raw = (input ?? {}) as Record<string, unknown>;
	const sopDefinitionId = readRosterFilter(raw.sopDefinitionId, "sopDefinitionId");
	const roleId = readRosterFilter(raw.roleId, "roleId");
	const capabilityTierFilter = readRosterTier(raw.capabilityTier);
	const limit = readRosterLimit(raw.limit);
	const matched: AgentRosterEntry[] = [];
	for (const agent of registry.agents.values()) {
		if (agent.enabled === false) continue;
		if (sopDefinitionId !== undefined && agent.sopDefinitionId !== sopDefinitionId) continue;
		if (roleId !== undefined && agent.roleId !== roleId) continue;
		const capabilityTier = resolveCapabilityTier(agent);
		if (capabilityTierFilter !== undefined && capabilityTier !== capabilityTierFilter) continue;
		matched.push({
			id: agent.id,
			displayName: agent.displayName,
			mentionPatterns: [...agent.mentionPatterns],
			sopDefinitionId: agent.sopDefinitionId ?? null,
			roleId: agent.roleId,
			capabilityTier,
		});
	}
	matched.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
	const total = matched.length;
	const agents = matched.slice(0, limit);
	return { agents, total, truncated: total > agents.length };
}

export class A2AToolService {
	private readonly deps: A2AToolServiceDeps;
	private readonly clock: () => number;

	constructor(deps: A2AToolServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
	}

	listAgents(input: ListAgentsInput = {}): ListAgentsResult {
		return listAgentsFromRegistry(this.deps.registry, input);
	}

	/** F106: read-only feature index over the thread project's BACKLOG / docs/features / docs/plans. */
	featIndex(ctx: A2AToolContext, input: Record<string, unknown>): FeatureIndexResult {
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (!thread.projectPath.trim()) fail("thread_project_path_required");
		if (input.featureId !== undefined && typeof input.featureId !== "string") {
			fail("invalid_input", "featureId must be a string");
		}
		if (input.query !== undefined && typeof input.query !== "string") fail("invalid_input", "query must be a string");
		if (input.status !== undefined && typeof input.status !== "string")
			fail("invalid_input", "status must be a string");
		if (input.limit !== undefined && typeof input.limit !== "number") fail("invalid_input", "limit must be a number");
		try {
			return readFeatureIndex(thread.projectPath, {
				...(typeof input.featureId === "string" ? { featureId: input.featureId } : {}),
				...(typeof input.query === "string" ? { query: input.query } : {}),
				...(typeof input.status === "string" ? { status: input.status } : {}),
				...(typeof input.limit === "number" ? { limit: input.limit } : {}),
			});
		} catch (error) {
			if (error instanceof FeatureIndexError) {
				if (error.code === "project_path_required") fail("thread_project_path_required", error.message);
				if (error.code === "invalid_input") fail("invalid_input", error.message);
				fail("feature_index_unavailable", error.message);
			}
			throw error;
		}
	}

	/** F113: agent-initiated Workspace navigation via thread-scoped SSE + ack. */
	async workspaceNavigate(ctx: A2AToolContext, input: Record<string, unknown>): Promise<WorkspaceNavigateResult> {
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		if (!thread.projectPath.trim()) fail("thread_project_path_required");
		try {
			return await navigateWorkspace({
				threadId: ctx.threadId,
				projectPath: thread.projectPath,
				request: input,
				...(this.deps.changeBus ? { changeBus: this.deps.changeBus } : {}),
				...(this.deps.navigateAckTimeoutMs !== undefined ? { timeoutMs: this.deps.navigateAckTimeoutMs } : {}),
				now: this.clock,
			});
		} catch (error) {
			if (error instanceof WorkspaceNavigateInputError) fail("invalid_input", error.message);
			if (error instanceof WorkspaceError) this.failWorkspaceError(error);
			throw error;
		}
	}

	/** F115: publish a workspace image into a durable thread message (AttachmentStore + media_gallery). */
	publishImage(ctx: A2AToolContext, input: Record<string, unknown>): PublishImageResult {
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		if (!thread.projectPath.trim()) fail("thread_project_path_required");
		const now = ctx.now ?? this.clock();
		try {
			const result = publishWorkspaceImage({
				threadId: ctx.threadId,
				userId: ctx.userId,
				agentId: ctx.callerAgentId,
				projectPath: thread.projectPath,
				turnExecutionId: ctx.callerTurnExecutionId,
				toolCallId: ctx.piExtToolCallId,
				request: input,
				attachments: this.deps.attachments ?? null,
				messages: this.deps.messages,
				now,
			});
			if (!result.replayed) this.deps.changeBus?.publish(ctx.threadId, ["messages", "thread"]);
			return result;
		} catch (error) {
			if (error instanceof PublishImageError) {
				if (error.code === "attachments_unavailable") fail("attachments_unavailable", error.message);
				fail("invalid_input", error.message);
			}
			if (error instanceof WorkspaceError) this.failWorkspaceError(error);
			throw error;
		}
	}

	private failWorkspaceError(error: WorkspaceError): never {
		if (error.code === "workspace_root_missing") fail("thread_project_path_required", error.message);
		if (error.code === "path_invalid") fail("workspace_path_invalid", error.message);
		if (error.code === "path_denied") fail("workspace_path_denied", error.message);
		if (error.code === "path_not_found") fail("workspace_path_not_found", error.message);
		if (error.code === "not_a_file") fail("workspace_not_a_file", error.message);
		fail("workspace_path_invalid", error.message);
	}

	/** F114: agent-initiated localhost preview via thread-scoped SSE + ack. */
	async previewOpen(ctx: A2AToolContext, input: Record<string, unknown>): Promise<PreviewOpenResult> {
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		try {
			return await openPreview({
				threadId: ctx.threadId,
				request: input,
				...(this.deps.changeBus ? { changeBus: this.deps.changeBus } : {}),
				...(this.deps.previewAckTimeoutMs !== undefined ? { timeoutMs: this.deps.previewAckTimeoutMs } : {}),
				now: this.clock,
			});
		} catch (error) {
			if (error instanceof PreviewTargetError) fail("invalid_input", error.message);
			throw error;
		}
	}

	/** F109.2: read-only evidence memory search over docs / thread messages / sealed sessions. */
	searchEvidence(ctx: A2AToolContext, input: Record<string, unknown>): MemorySearchResult {
		return this.runMemoryTool(() =>
			this.deps.memoryTools!.searchEvidence({ userId: ctx.userId, threadId: ctx.threadId }, input),
		);
	}

	/** F109.2: open one indexed evidence anchor with bounded redacted content and typed coordinates. */
	memoryRead(ctx: A2AToolContext, input: Record<string, unknown>): MemoryReadResult {
		return this.runMemoryTool(() =>
			this.deps.memoryTools!.memoryRead({ userId: ctx.userId, threadId: ctx.threadId }, input),
		);
	}

	/** F109.2: zero-prior recent evidence listing. */
	listRecent(ctx: A2AToolContext, input: Record<string, unknown>): MemoryRecentResult {
		return this.runMemoryTool(() =>
			this.deps.memoryTools!.listRecent({ userId: ctx.userId, threadId: ctx.threadId }, input),
		);
	}

	private runMemoryTool<T>(fn: () => T): T {
		if (!this.deps.memoryTools) fail("memory_unavailable", "memory index tools are unavailable");
		try {
			return fn();
		} catch (error) {
			if (error instanceof MemoryToolError) fail(error.code, error.message);
			throw error;
		}
	}

	private requireTasks(): TaskService {
		if (!this.deps.tasks) fail("invalid_input", "task surface is unavailable");
		return this.deps.tasks;
	}

	private taskActor(ctx: A2AToolContext): TaskActor {
		return {
			userId: ctx.userId,
			agentId: ctx.callerAgentId,
			sourceMessageId: ctx.triggerMessageId ?? null,
			...(ctx.callerParentInvocationId
				? {
						execution: {
							turnExecutionId: ctx.callerTurnExecutionId,
							parentInvocationId: ctx.callerParentInvocationId,
							agentId: ctx.callerAgentId,
							threadId: ctx.threadId,
							sourceMessageId: ctx.triggerMessageId ?? null,
						},
					}
				: {}),
		};
	}

	createTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskView & { dispatchGateWarning?: string } {
		const task = this.requireTasks().create(ctx.threadId, input, this.taskActor(ctx));
		if (task.dispatchGate?.status !== "missing") return task;
		const refs = task.detectedFeatureIds?.length
			? task.detectedFeatureIds.join(", ")
			: (task.dispatchGate.suggestedAction?.featureId ?? "external features");
		return {
			...task,
			dispatchGateWarning:
				`DISPATCH GATE: This task references ${refs} outside the current feature scope but no dispatch decision was provided. ` +
				`Cross-post to the owning thread with superagentteam_cross_post_message({ threadId, targets, bodyMd, dispatch: { taskId: "${task.id}" } }) to resolve the gate automatically, ` +
				`or call superagentteam_update_task with dispatchGate { status: "not_dispatched", reason: "..." }; pass currentFeatureId on create if this is your current feature.`,
		};
	}

	/** F102: same-thread ordinary handoff (reassign + handoff message + wake target). */
	handoffTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskHandoffResult {
		const taskId = typeof input.taskId === "string" ? input.taskId : "";
		return this.requireTasks().handoff(taskId, input, this.taskActor(ctx));
	}

	/** F104.2: active holder returns the lease to its predecessor/owner (or unassigned). */
	returnTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskLeaseReturnResult {
		const taskId = typeof input.taskId === "string" ? input.taskId : "";
		return this.requireTasks().returnLease(taskId, input, this.taskActor(ctx));
	}

	/** F104.2: active holder releases the lease without a successor. */
	releaseTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskLeaseReleaseResult {
		const taskId = typeof input.taskId === "string" ? input.taskId : "";
		return this.requireTasks().releaseLease(taskId, input, this.taskActor(ctx));
	}

	/** F104.2: cross-thread custody list for the user's live threads. */
	listCustody(ctx: A2AToolContext, input: Record<string, unknown>): CustodyListResult {
		return this.requireTasks().listCustody(
			{ status: input.status, holderAgentId: input.holderAgentId, limit: input.limit },
			this.taskActor(ctx),
		);
	}

	updateTask(ctx: A2AToolContext, input: Record<string, unknown> & { wait?: null | undefined }): TaskView;
	updateTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskView | Promise<TaskView>;
	updateTask(
		ctx: A2AToolContext,
		input: Record<string, unknown>,
		options?: TaskUpdateOptions,
	): TaskView | Promise<TaskView> {
		const taskId = typeof input.taskId === "string" ? input.taskId : "";
		const actor = this.taskActor(ctx);
		const wait = input.wait;
		if (wait === undefined || wait === null || options?.waitBaseline || !this.deps.waitBaseline) {
			return this.requireTasks().update(taskId, input, actor, options);
		}
		const now = ctx.now ?? this.clock();
		parseTaskWaitInput(wait, now);
		this.requireTasks().validateWaitTarget(taskId, actor);
		const provider = this.deps.waitBaseline;
		return provider
			.captureBaseline(wait, now)
			.then((waitBaseline) => this.requireTasks().update(taskId, input, actor, { ...options, waitBaseline }));
	}

	trackPr(ctx: A2AToolContext, input: Record<string, unknown>): TaskView {
		return this.requireTasks().create(ctx.threadId, { ...input, kind: "pr_tracking" }, this.taskActor(ctx));
	}

	trackIssue(ctx: A2AToolContext, input: Record<string, unknown>): TaskView {
		return this.requireTasks().create(ctx.threadId, { ...input, kind: "issue_tracking" }, this.taskActor(ctx));
	}

	listTasks(ctx: A2AToolContext, input: Record<string, unknown>): TaskListResult {
		return this.requireTasks().list(
			ctx.threadId,
			{
				kind: input.kind,
				status: input.status,
				ownerAgentId: input.ownerAgentId,
				contract: input.contract,
				limit: input.limit,
			},
			this.taskActor(ctx),
		);
	}

	closeContractTask(ctx: A2AToolContext, input: Record<string, unknown>): TaskView {
		const taskId = typeof input.taskId === "string" ? input.taskId : "";
		return this.requireTasks().closeContract(taskId, input, this.taskActor(ctx));
	}

	postMessage(ctx: A2AToolContext, input: PostMessageInput & { dispatch?: undefined }): PostMessageResult;
	postMessage(ctx: A2AToolContext, input: PostMessageInput): PostMessageResult | SafeWaitResult;
	postMessage(ctx: A2AToolContext, input: PostMessageInput): PostMessageResult | SafeWaitResult {
		const admitted = this.admit(ctx, input, ctx.threadId, false);
		if (isAdmittedLeaseConflict(admitted)) {
			return { outcome: admitted.outcome, lease: admitted.lease, replayed: false };
		}
		this.deps.changeBus?.publish(admitted.targetThreadId, ["messages", "queue", "thread"]);
		if (admitted.queueEntryId) this.deps.onQueueAdmitted?.(admitted.targetThreadId);
		return {
			message: admitted.message,
			queueEntryId: admitted.queueEntryId,
			replayed: admitted.replayed,
			...(admitted.warnPingPong ? { warnPingPong: true } : {}),
			...(admitted.sopSelection ? { sopSelection: admitted.sopSelection } : {}),
			...(admitted.taskDispatch ? { taskDispatch: admitted.taskDispatch } : {}),
			...(admitted.lease ? { lease: admitted.lease } : {}),
		};
	}

	crossPostMessage(
		ctx: A2AToolContext,
		input: CrossPostMessageInput & { dispatch?: undefined },
	): CrossPostMessageResult;
	crossPostMessage(ctx: A2AToolContext, input: CrossPostMessageInput): CrossPostMessageResult | SafeWaitResult;
	crossPostMessage(ctx: A2AToolContext, input: CrossPostMessageInput): CrossPostMessageResult | SafeWaitResult {
		const admitted = this.admit(ctx, input, input.threadId, true);
		if (isAdmittedLeaseConflict(admitted)) {
			return { outcome: admitted.outcome, lease: admitted.lease, replayed: false };
		}
		this.deps.changeBus?.publish(admitted.targetThreadId, ["messages", "queue", "thread"]);
		if (admitted.taskDispatch?.dispatchGate) this.deps.changeBus?.publish(ctx.threadId, ["tasks"]);
		if (admitted.queueEntryId) this.deps.onQueueAdmitted?.(admitted.targetThreadId);
		return {
			message: admitted.message,
			queueEntryId: admitted.queueEntryId,
			replayed: admitted.replayed,
			sourceThreadId: admitted.sourceThreadId,
			targetThreadId: admitted.targetThreadId,
			...(admitted.warnPingPong ? { warnPingPong: true } : {}),
			...(admitted.sopSelection ? { sopSelection: admitted.sopSelection } : {}),
			...(admitted.taskDispatch ? { taskDispatch: admitted.taskDispatch } : {}),
			...(admitted.lease ? { lease: admitted.lease } : {}),
		};
	}

	updateWorkflowStage(ctx: A2AToolContext, input: UpdateWorkflowStageInput): { sopBinding: ThreadSopBinding | null } {
		const stage = typeof input.stage === "string" ? input.stage.trim() : "";
		if (stage === "") fail("invalid_input", "stage is required");
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		const binding = thread.sopBinding;
		if (!binding || binding.status !== "active") {
			fail("sop_binding_not_active", "thread has no active SOP binding");
		}
		const definition = SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID];
		if (!definition) fail("sop_binding_not_active", `SOP ${binding.sopDefinitionId} is not compiled`);
		if (!(definition.stages as readonly string[]).includes(stage)) {
			fail("sop_stage_unknown", `stage ${stage} is not in SOP ${definition.id}`);
		}
		const bulletinInput: UpdateSopStageBulletinInput = { stage };
		if (input.expectedVersion !== undefined) {
			if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
				fail("invalid_input", "expectedVersion must be a non-negative integer");
			}
			bulletinInput.expectedVersion = input.expectedVersion;
		}
		if (input.batonHolder !== undefined) {
			if (typeof input.batonHolder !== "string" || input.batonHolder.trim() === "") {
				fail("invalid_input", "batonHolder must be a non-empty string");
			}
			bulletinInput.batonHolder = input.batonHolder.trim();
		}
		if (input.nextSkill !== undefined) {
			if (input.nextSkill !== null && (typeof input.nextSkill !== "string" || input.nextSkill.trim() === "")) {
				fail("invalid_input", "nextSkill must be a non-empty string or null");
			}
			bulletinInput.nextSkill = input.nextSkill === null ? null : input.nextSkill.trim();
		}
		if (input.resumeCapsule !== undefined) {
			const capsule = input.resumeCapsule;
			if (typeof capsule !== "object" || capsule === null || Array.isArray(capsule)) {
				fail("invalid_input", "resumeCapsule must be an object");
			}
			const nextCapsule: NonNullable<UpdateSopStageBulletinInput["resumeCapsule"]> = {};
			if (capsule.goal !== undefined) {
				if (typeof capsule.goal !== "string") fail("invalid_input", "resumeCapsule.goal must be a string");
				nextCapsule.goal = capsule.goal;
			}
			if (capsule.currentFocus !== undefined) {
				if (typeof capsule.currentFocus !== "string") {
					fail("invalid_input", "resumeCapsule.currentFocus must be a string");
				}
				nextCapsule.currentFocus = capsule.currentFocus;
			}
			if (capsule.done !== undefined) {
				if (!Array.isArray(capsule.done) || !capsule.done.every((item) => typeof item === "string")) {
					fail("invalid_input", "resumeCapsule.done must be a string array");
				}
				nextCapsule.done = [...capsule.done];
			}
			bulletinInput.resumeCapsule = nextCapsule;
		}
		if (input.checks !== undefined) {
			if (typeof input.checks !== "object" || input.checks === null || Array.isArray(input.checks)) {
				fail("invalid_input", "checks must be an object");
			}
			const rawChecks = input.checks as Record<string, unknown>;
			const unknownKeys = Object.keys(rawChecks).filter(
				(key) => !(SOP_WORKFLOW_CHECK_KEYS as readonly string[]).includes(key),
			);
			if (unknownKeys.length > 0) fail("invalid_input", `unknown check key: ${unknownKeys.join(", ")}`);
			const nextChecks: Partial<SopWorkflowChecks> = {};
			for (const key of SOP_WORKFLOW_CHECK_KEYS) {
				const value = rawChecks[key];
				if (value === undefined) continue;
				if (value === "verified") {
					fail(
						"invalid_input",
						`checks.${key}=verified is reserved for daemon evidence; agents may write attested or unknown`,
					);
				}
				if (!isSopCheckStatus(value)) {
					fail("invalid_input", `checks.${key} must be attested or unknown`);
				}
				nextChecks[key] = value;
			}
			bulletinInput.checks = nextChecks;
		}
		if (input.featureId !== undefined) {
			if (input.featureId === null) {
				bulletinInput.featureId = null;
			} else if (typeof input.featureId !== "string") {
				fail("invalid_input", "featureId must be an F-number or null");
			} else {
				const normalized = normalizeFeatureId(input.featureId);
				if (!normalized) fail("invalid_input", "featureId must look like F107 or superagentteam/F107");
				if (!thread.projectPath.trim()) {
					fail("thread_project_path_required", "linking featureId requires the thread projectPath");
				}
				let indexed: FeatureIndexResult;
				try {
					indexed = readFeatureIndex(thread.projectPath, { featureId: normalized });
				} catch (error) {
					if (error instanceof FeatureIndexError) {
						if (error.code === "invalid_input") fail("invalid_input", error.message);
						fail("feature_index_unavailable", error.message);
					}
					throw error;
				}
				if (indexed.total === 0) {
					fail("invalid_input", `feature ${normalized} was not found in the project's BACKLOG/docs`);
				}
				bulletinInput.featureId = normalized;
			}
		}
		const result = this.deps.threads.updateSopBulletin(
			ctx.threadId,
			bulletinInput,
			ctx.callerAgentId,
			ctx.now ?? this.clock(),
		);
		if (result.outcome === "not_found") fail("thread_not_found");
		if (result.outcome === "no_active_binding") fail("sop_binding_not_active");
		if (result.outcome === "version_conflict") fail("sop_stage_version_conflict", "stage bulletin version conflict");
		if (result.outcome === "stage_unknown") {
			fail("sop_stage_unknown", `stage ${result.stage} is not in SOP ${binding.sopDefinitionId}`);
		}
		this.deps.changeBus?.publish(ctx.threadId, ["thread"]);
		return { sopBinding: result.thread.sopBinding ?? null };
	}

	/** F107: read-only workflow board over the thread SOP binding + stage bulletin. */
	getWorkflowSop(ctx: A2AToolContext, input: Record<string, unknown>): WorkflowSopView {
		let threadId = ctx.threadId;
		if (input.threadId !== undefined) {
			if (typeof input.threadId !== "string" || input.threadId.trim() === "") {
				fail("invalid_input", "threadId must be a non-empty string");
			}
			threadId = input.threadId.trim();
		}
		const thread = this.deps.threads.get(threadId);
		if (!thread) fail("thread_not_found");
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) fail("thread_deleted");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");

		const binding = thread.sopBinding;
		const definition = binding
			? SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID]
			: undefined;
		let sop: WorkflowSopView["sop"] = null;
		if (binding) {
			sop = {
				sopDefinitionId: binding.sopDefinitionId,
				sopVersion: binding.sopVersion,
				sopRevision: binding.sopRevision,
				status: binding.status,
				stages: definition ? [...(definition.stages as readonly string[])] : [],
				gates: definition ? [...(definition.gates as readonly string[])] : [],
			};
		}
		const bulletin = binding?.bulletin ?? null;
		const checks = materializeWorkflowChecks(bulletin?.checks);
		let feature: WorkflowSopView["feature"] = null;
		if (bulletin?.featureId && thread.projectPath.trim() !== "") {
			try {
				const indexed = readFeatureIndex(thread.projectPath, { featureId: bulletin.featureId });
				feature = indexed.results.find((entry) => entry.id === bulletin.featureId) ?? null;
			} catch {
				feature = null;
			}
		}
		const recentMessages = this.deps.messages.getByThread(thread.id, 200);
		const gateByGateId = new Map<string, WorkflowGateDecisionView>();
		const reviewRequests = new Map<string, ReviewRequestRecord & { messageId: string }>();
		const reviewAcks = new Set<string>();
		const reviewVerdicts = new Map<string, ReviewVerdictRecord & { messageId: string }>();
		let latestVerdict: (ReviewVerdictRecord & { messageId: string }) | null = null;
		for (const message of recentMessages) {
			const gate = message.extra?.sopGate;
			if (gate && typeof gate.gateId === "string") {
				gateByGateId.set(gate.gateId, {
					gateId: gate.gateId,
					decision: gate.decision,
					signerAgentId: gate.signerAgentId,
					signerRole: gate.signerRole,
					exactRevision: gate.exactRevision,
					recordedAt: gate.recordedAt,
					messageId: message.id,
				});
			}
			const request = message.extra?.reviewRequest;
			if (request) reviewRequests.set(request.requestId, { ...request, messageId: message.id });
			const ack = message.extra?.reviewAck;
			if (ack) reviewAcks.add(ack.requestId);
			const verdict = message.extra?.reviewVerdict;
			if (verdict) {
				const view = { ...verdict, messageId: message.id };
				reviewVerdicts.set(verdict.requestId, view);
				latestVerdict = view;
			}
		}
		const latestGates = [...gateByGateId.values()]
			.sort((left, right) => right.recordedAt - left.recordedAt || left.gateId.localeCompare(right.gateId))
			.slice(0, 20);
		let latestRequest: WorkflowReviewRequestView | null = null;
		for (const request of reviewRequests.values()) {
			const status = reviewVerdicts.has(request.requestId)
				? "verdicted"
				: reviewAcks.has(request.requestId)
					? "acknowledged"
					: "pending";
			latestRequest = { ...request, status };
		}
		const review: WorkflowReviewView = { latestRequest, latestVerdict };
		const ruleEvaluation =
			binding?.status === "active" && definition
				? buildWorkflowRuleEvaluation(definition, recentMessages, this.clock())
				: undefined;
		const projectProfileResolution =
			binding?.status === "active" && thread.projectPath.trim() !== ""
				? resolveProjectProfile(thread.projectPath)
				: null;
		const projectProfile =
			projectProfileResolution?.available && projectProfileResolution.profile
				? projectProfileResolution.profile
				: undefined;
		return {
			threadId: thread.id,
			sop,
			bulletin,
			checks,
			feature,
			latestGates,
			review,
			...(ruleEvaluation ? { ruleEvaluation } : {}),
			...(projectProfile ? { projectProfile } : {}),
		};
	}

	/** F108: create a review packet + wake the reviewer. */
	requestReview(
		ctx: A2AToolContext,
		input: Record<string, unknown>,
	): {
		request: ReviewRequestRecord & { status: "pending" };
		message: StoredMessage;
		queueEntryId: string | null;
		replayed: boolean;
	} {
		const now = ctx.now ?? this.clock();
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "request_review");
		const reviewerAgentId = typeof input.reviewerAgentId === "string" ? input.reviewerAgentId.trim() : "";
		if (reviewerAgentId === "") fail("invalid_input", "reviewerAgentId is required");
		if (reviewerAgentId === ctx.callerAgentId) fail("invalid_input", "cannot request review from yourself");
		const subjectRef = typeof input.subjectRef === "string" ? input.subjectRef.trim() : "";
		if (!REVIEW_SUBJECT_REF_PATTERN.test(subjectRef)) {
			fail("invalid_input", "subjectRef must look like pr:owner/repo#123");
		}
		const reviewedHeadSha = typeof input.reviewedHeadSha === "string" ? input.reviewedHeadSha.trim() : "";
		if (!REVIEW_HEAD_SHA_PATTERN.test(reviewedHeadSha)) {
			fail("invalid_input", "reviewedHeadSha must be a full 40/64-char lowercase hex SHA");
		}
		const summary = typeof input.summary === "string" ? input.summary.trim() : "";
		if (summary === "" || summary.length > 4000) fail("invalid_input", "summary must be 1-4000 chars");
		let acceptedSourceRef: string | null = null;
		let acceptedRevision: string | null = null;
		if (input.acceptedSourceRef !== undefined || input.acceptedRevision !== undefined) {
			if (typeof input.acceptedSourceRef !== "string" || typeof input.acceptedRevision !== "string") {
				fail("invalid_input", "acceptedSourceRef and acceptedRevision must be provided together as strings");
			}
			const source = input.acceptedSourceRef.trim();
			const revision = input.acceptedRevision.trim();
			validateReviewAcceptedSource(source, revision);
			acceptedSourceRef = source;
			acceptedRevision = revision;
		}
		let evidenceRefs: string[] = [];
		if (input.evidenceRefs !== undefined) {
			if (
				!Array.isArray(input.evidenceRefs) ||
				input.evidenceRefs.some((ref) => typeof ref !== "string" || ref.trim() === "")
			) {
				fail("invalid_input", "evidenceRefs must be a string array");
			}
			evidenceRefs = [...new Set(input.evidenceRefs.map((ref) => ref.trim()))].slice(0, 20);
		}
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) fail("thread_deleted");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		if (!thread.projectPath.trim()) fail("thread_project_path_required");
		const reviewer = this.deps.registry.agents.get(reviewerAgentId);
		if (!reviewer) fail("agent_not_found", `agent ${reviewerAgentId} not found`);
		if (!reviewer.enabled) fail("agent_disabled", `agent ${reviewerAgentId} is disabled`);
		if (!this.deps.registry.accounts.get(reviewer.accountRef)) {
			fail("account_not_found", `account ${reviewer.accountRef} not found`);
		}
		const depth = Math.max(0, ctx.a2aDepth ?? 0) + 1;
		if (depth > MAX_A2A_DEPTH) fail("a2a_depth_exceeded");
		const loopVerdict = this.deps.loopGuard.checkPush({
			callerTurnExecutionId: ctx.callerTurnExecutionId,
			callerAgentId: ctx.callerAgentId,
			targetAgentId: reviewerAgentId,
		});
		if (loopVerdict?.block) fail("loop_guard");

		const intentHash = createHash("sha256")
			.update(
				JSON.stringify({
					tool: "request_review",
					threadId: ctx.threadId,
					reviewerAgentId,
					subjectRef,
					reviewedHeadSha,
					acceptedSourceRef,
					acceptedRevision,
					summary,
					evidenceRefs,
				}),
			)
			.digest("hex");
		const existingClaim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) fail("pi_ext_tool_call_conflict");
			const existing = this.deps.messages.get(existingClaim.messageId, { includeDeleted: true });
			const existingRequest = existing?.extra?.reviewRequest;
			if (!existing || !existingRequest) fail("pi_ext_tool_call_replay_missing");
			return {
				request: { ...existingRequest, status: "pending" },
				message: existing,
				queueEntryId: existingClaim.queueEntryId ?? null,
				replayed: true,
			};
		}

		const binding = thread.sopBinding;
		if (
			binding &&
			binding.status === "active" &&
			binding.bulletin?.checks !== undefined &&
			binding.bulletin.checks.reviewApproved !== "unknown"
		) {
			this.deps.threads.updateSopBulletin(
				ctx.threadId,
				{
					stage: binding.bulletin.stage,
					expectedVersion: binding.bulletin.version,
					checks: { reviewApproved: "unknown" },
				},
				ctx.callerAgentId,
				now,
			);
		}

		const messageId = `msg:${ctx.threadId}:${now}:${randomUUID().slice(0, 8)}`;
		const record: ReviewRequestRecord = {
			requestId: messageId,
			subjectRef,
			reviewedHeadSha,
			reviewerAgentId,
			requesterAgentId: ctx.callerAgentId,
			acceptedSourceRef,
			acceptedRevision,
			summary,
			evidenceRefs,
			requestedAt: now,
		};
		const content = `[review_request] ${subjectRef} @ ${reviewedHeadSha.slice(0, 12)}\nReviewer: ${reviewerAgentId}\n\n${summary}`;
		let message: StoredMessage | null = null;
		let queueEntryId: string | null = null;
		class ReviewRequestReplayRace extends Error {}
		try {
			runInTransaction(this.deps.db, () => {
				message = this.deps.messages.append({
					id: messageId,
					threadId: ctx.threadId,
					from: { kind: "agent", agentId: ctx.callerAgentId },
					content,
					lifecycle: { kind: "input", dispatchRefs: [] },
					extra: {
						targetAgentIds: [reviewerAgentId],
						producerTurnExecutionId: ctx.callerTurnExecutionId,
						reviewRequest: record,
					},
					now,
				});
				let enqueued: ReturnType<QueueLedgerStore["enqueue"]>;
				try {
					enqueued = this.deps.queue.enqueue(
						{
							threadId: ctx.threadId,
							sourceRecordId: messageId,
							messageId,
							attempt: 1,
							owner: { kind: "system", service: "review_request" },
							kind: "message_wake",
							from: { kind: "agent", agentId: ctx.callerAgentId },
							content,
							targets: [{ kind: "agent", id: reviewerAgentId }],
							priority: "normal",
							execution: {
								a2aParentTurnExecutionId: ctx.callerTurnExecutionId,
								a2aTriggerMessageId: messageId,
								a2aDepth: depth,
								multiMentionRequestId: null,
								multiMentionCallbackDepth: ctx.multiMentionCallbackDepth ?? null,
							},
							piExtToolCallId: ctx.piExtToolCallId,
						},
						now,
					);
				} catch (error) {
					if (error instanceof Error && error.message === "queue_full") fail("queue_full");
					throw error;
				}
				if (enqueued.outcome !== "enqueued") fail("queue_admission_conflict");
				queueEntryId = enqueued.entry!.queueEntryId;
				const reserved = this.deps.credentials.reserveToolCallClaim(
					ctx.callerTurnExecutionId,
					{ piExtToolCallId: ctx.piExtToolCallId, intentHash, messageId, queueEntryId },
					now,
				);
				if (reserved.outcome === "conflict") fail("pi_ext_tool_call_conflict");
				if (reserved.outcome === "replayed") throw new ReviewRequestReplayRace();
			});
		} catch (error) {
			if (error instanceof ReviewRequestReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
				const existing = claim ? this.deps.messages.get(claim.messageId, { includeDeleted: true }) : null;
				const existingRequest = existing?.extra?.reviewRequest;
				if (!existing || !existingRequest) fail("pi_ext_tool_call_replay_missing");
				return {
					request: { ...existingRequest, status: "pending" },
					message: existing,
					queueEntryId: claim?.queueEntryId ?? null,
					replayed: true,
				};
			}
			throw error;
		}
		if (!message) fail("invalid_input", "review request message was not created");
		this.deps.changeBus?.publish(ctx.threadId, ["messages", "queue", "thread"]);
		this.deps.onQueueAdmitted?.(ctx.threadId);
		return { request: { ...record, status: "pending" }, message, queueEntryId, replayed: false };
	}

	/** F108: reviewer consumption receipt for a review request. */
	ackReviewRequest(
		ctx: A2AToolContext,
		input: Record<string, unknown>,
	): { ack: ReviewAckRecord; message: StoredMessage; replayed: boolean } {
		const now = ctx.now ?? this.clock();
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "ack_review_request");
		const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
		if (requestId === "") fail("invalid_input", "requestId is required");
		const requestMessage = this.deps.messages.get(requestId, { includeDeleted: true });
		const request = requestMessage?.extra?.reviewRequest;
		if (!requestMessage || !request || requestMessage.threadId !== ctx.threadId) fail("review_request_not_found");
		if (ctx.callerAgentId !== request.reviewerAgentId) {
			fail("review_not_reviewer", `only reviewer ${request.reviewerAgentId} can acknowledge this review request`);
		}
		const recent = this.deps.messages.getByThread(ctx.threadId, 200);
		for (let index = recent.length - 1; index >= 0; index -= 1) {
			const existing = recent[index]?.extra?.reviewAck;
			if (existing && existing.requestId === requestId && existing.reviewerAgentId === ctx.callerAgentId) {
				return { ack: existing, message: recent[index]!, replayed: true };
			}
		}
		const messageId = `msg:${ctx.threadId}:${now}:${randomUUID().slice(0, 8)}`;
		const ack: ReviewAckRecord = { requestId, reviewerAgentId: ctx.callerAgentId, acknowledgedAt: now };
		const message = this.deps.messages.append({
			id: messageId,
			threadId: ctx.threadId,
			from: { kind: "agent", agentId: ctx.callerAgentId },
			content: `[review_ack] ${request.subjectRef} @ ${request.reviewedHeadSha.slice(0, 12)}`,
			lifecycle: { kind: "input", dispatchRefs: [] },
			extra: { reviewAck: ack, producerTurnExecutionId: ctx.callerTurnExecutionId },
			now,
		});
		this.deps.changeBus?.publish(ctx.threadId, ["messages", "thread"]);
		return { ack, message, replayed: false };
	}

	/** F108: reviewer records an exact-HEAD verdict with severity+stance findings; approved updates checks. */
	recordReviewVerdict(
		ctx: A2AToolContext,
		input: Record<string, unknown>,
	): { verdict: ReviewVerdictRecord; message: StoredMessage; checkUpdated: boolean } {
		const now = ctx.now ?? this.clock();
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "record_review_verdict");
		const requestId = typeof input.requestId === "string" ? input.requestId.trim() : "";
		if (requestId === "") fail("invalid_input", "requestId is required");
		const reviewedHeadSha = typeof input.reviewedHeadSha === "string" ? input.reviewedHeadSha.trim() : "";
		if (!REVIEW_HEAD_SHA_PATTERN.test(reviewedHeadSha)) {
			fail("invalid_input", "reviewedHeadSha must be a full 40/64-char lowercase hex SHA");
		}
		const verdict = input.verdict;
		if (verdict !== "approved" && verdict !== "changes_requested" && verdict !== "commented") {
			fail("invalid_input", "verdict must be approved/changes_requested/commented");
		}
		const findings = readReviewFindings(input.findings);
		validateReviewFindingRules(verdict, findings);
		let summary: string | null = null;
		if (input.summary !== undefined) {
			if (typeof input.summary !== "string" || input.summary.trim() === "" || input.summary.length > 4000) {
				fail("invalid_input", "summary must be 1-4000 chars");
			}
			summary = input.summary.trim();
		}
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) fail("thread_deleted");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		const requestMessage = this.deps.messages.get(requestId, { includeDeleted: true });
		const request = requestMessage?.extra?.reviewRequest;
		if (!requestMessage || !request || requestMessage.threadId !== ctx.threadId) fail("review_request_not_found");
		if (ctx.callerAgentId !== request.reviewerAgentId) {
			fail("review_not_reviewer", `only reviewer ${request.reviewerAgentId} can record this verdict`);
		}
		if (ctx.callerAgentId === request.requesterAgentId) {
			fail("review_not_reviewer", "the requester cannot review their own request");
		}
		if (reviewedHeadSha !== request.reviewedHeadSha) {
			fail("review_head_mismatch", `reviewedHeadSha must equal the requested head ${request.reviewedHeadSha}`);
		}
		const intentHash = createHash("sha256")
			.update(
				JSON.stringify({
					tool: "record_review_verdict",
					threadId: ctx.threadId,
					requestId,
					reviewedHeadSha,
					verdict,
					findings,
					summary,
				}),
			)
			.digest("hex");
		const existingClaim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) fail("pi_ext_tool_call_conflict");
			const existing = this.deps.messages.get(existingClaim.messageId, { includeDeleted: true });
			const recorded = existing?.extra?.reviewVerdict;
			if (!existing || !recorded) fail("pi_ext_tool_call_replay_missing");
			return { verdict: recorded, message: existing, checkUpdated: false };
		}
		const recent = this.deps.messages.getByThread(ctx.threadId, 200);
		for (const message of recent) {
			if (message.extra?.reviewVerdict?.requestId === requestId) {
				fail(
					"review_already_verdict",
					"this review request already has a verdict; request a new review for a new head",
				);
			}
		}
		const record: ReviewVerdictRecord = {
			requestId,
			subjectRef: request.subjectRef,
			reviewedHeadSha,
			verdict,
			findings,
			summary,
			reviewerAgentId: request.reviewerAgentId,
			requesterAgentId: request.requesterAgentId,
			recordedAt: now,
		};
		const messageId = `msg:${ctx.threadId}:${now}:${randomUUID().slice(0, 8)}`;
		const content =
			summary ?? `[review_verdict] ${verdict} (${request.subjectRef} @ ${reviewedHeadSha.slice(0, 12)})`;
		let message: StoredMessage | null = null;
		class ReviewVerdictReplayRace extends Error {}
		try {
			runInTransaction(this.deps.db, () => {
				message = this.deps.messages.append({
					id: messageId,
					threadId: ctx.threadId,
					from: { kind: "agent", agentId: ctx.callerAgentId },
					content,
					lifecycle: { kind: "input", dispatchRefs: [] },
					extra: { reviewVerdict: record, producerTurnExecutionId: ctx.callerTurnExecutionId },
					now,
				});
				const reserved = this.deps.credentials.reserveToolCallClaim(
					ctx.callerTurnExecutionId,
					{ piExtToolCallId: ctx.piExtToolCallId, intentHash, messageId, queueEntryId: null },
					now,
				);
				if (reserved.outcome === "conflict") fail("pi_ext_tool_call_conflict");
				if (reserved.outcome === "replayed") throw new ReviewVerdictReplayRace();
			});
		} catch (error) {
			if (error instanceof ReviewVerdictReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
				const existing = claim ? this.deps.messages.get(claim.messageId, { includeDeleted: true }) : null;
				const recorded = existing?.extra?.reviewVerdict;
				if (!existing || !recorded) fail("pi_ext_tool_call_replay_missing");
				return { verdict: recorded, message: existing, checkUpdated: false };
			}
			throw error;
		}
		if (!message) fail("invalid_input", "review verdict message was not created");

		let checkUpdated = false;
		const binding = thread.sopBinding;
		if (binding && binding.status === "active" && binding.bulletin) {
			const nextCheck = verdict === "approved" ? "verified" : verdict === "changes_requested" ? "unknown" : null;
			if (nextCheck !== null) {
				const updated = this.deps.threads.updateSopBulletin(
					ctx.threadId,
					{
						stage: binding.bulletin.stage,
						expectedVersion: binding.bulletin.version,
						checks: { reviewApproved: nextCheck },
					},
					ctx.callerAgentId,
					now,
				);
				if (updated.outcome === "version_conflict") {
					const fresh = this.deps.threads.get(ctx.threadId)?.sopBinding;
					if (fresh?.bulletin) {
						const retry = this.deps.threads.updateSopBulletin(
							ctx.threadId,
							{
								stage: fresh.bulletin.stage,
								expectedVersion: fresh.bulletin.version,
								checks: { reviewApproved: nextCheck },
							},
							ctx.callerAgentId,
							now,
						);
						checkUpdated = retry.outcome === "updated";
					}
				} else {
					checkUpdated = updated.outcome === "updated";
				}
			}
		}
		this.deps.changeBus?.publish(ctx.threadId, ["messages", "thread"]);
		return { verdict: record, message, checkUpdated };
	}

	recordSopGate(ctx: A2AToolContext, input: RecordSopGateInput): RecordSopGateResult {
		const now = ctx.now ?? this.clock();
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		const gateId = typeof input.gateId === "string" ? input.gateId.trim() : "";
		if (gateId === "") fail("invalid_input", "gateId is required");
		const decision = input.decision;
		if (decision !== "approved" && decision !== "changes_requested" && decision !== "blocked") {
			fail("invalid_input", "decision must be approved/changes_requested/blocked");
		}
		if (
			!Array.isArray(input.evidenceRefs) ||
			input.evidenceRefs.length === 0 ||
			input.evidenceRefs.some((ref) => typeof ref !== "string" || ref.trim() === "")
		) {
			fail("invalid_input", "evidenceRefs must be a non-empty string array");
		}
		const evidenceRefs = input.evidenceRefs.map((ref) => ref.trim());
		if (
			input.exactRevision !== undefined &&
			(typeof input.exactRevision !== "string" || input.exactRevision.trim() === "")
		) {
			fail("invalid_input", "exactRevision must be a non-empty string when provided");
		}
		const exactRevision = input.exactRevision?.trim() ?? null;
		if (
			input.consulted !== undefined &&
			(!Array.isArray(input.consulted) || input.consulted.some((id) => typeof id !== "string" || id.trim() === ""))
		) {
			fail("invalid_input", "consulted must be a string array");
		}
		let bodyMd: string | undefined;
		if (input.bodyMd !== undefined) {
			if (
				typeof input.bodyMd !== "string" ||
				!input.bodyMd.trim() ||
				Buffer.byteLength(input.bodyMd, "utf8") > MAX_BODY_BYTES
			) {
				fail("invalid_input", "bodyMd must be non-empty and <= 32 KiB");
			}
			bodyMd = input.bodyMd.trim();
		}
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "record_sop_gate");

		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) fail("thread_deleted");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		const binding = thread.sopBinding;
		if (!binding || binding.status !== "active") {
			fail("sop_binding_not_active", "thread has no active SOP binding");
		}
		const definition = SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID];
		if (!definition) fail("sop_binding_not_active", `SOP ${binding.sopDefinitionId} is not compiled`);
		if (!(definition.gates as readonly string[]).includes(gateId)) {
			fail("sop_gate_unknown", `gate ${gateId} is not in SOP ${definition.id}`);
		}
		const caller = this.deps.registry.agents.get(ctx.callerAgentId);
		if (!caller || caller.sopDefinitionId !== binding.sopDefinitionId || caller.enabled === false) {
			fail("sop_gate_not_authorized", `agent ${ctx.callerAgentId} is not bound to SOP ${binding.sopDefinitionId}`);
		}
		const pool = { agents: this.deps.registry.agents, accounts: this.deps.registry.accounts };
		if (gateId === "design_gate") {
			const lead = resolveLeadArchitect(binding, pool);
			if (!lead.ok) fail(lead.code, lead.message);
			if (lead.agent.id !== ctx.callerAgentId) {
				fail("sop_gate_not_authorized", "only the lead architect can record design_gate");
			}
		} else {
			const gateAuthorities = (
				definition as {
					gateAuthorities?: Record<string, { roles: readonly string[]; authorities: readonly string[] }>;
				}
			).gateAuthorities?.[gateId];
			const allowedRoles = gateAuthorities?.roles ?? [];
			if (!allowedRoles.includes(caller.roleId)) {
				fail("sop_gate_not_authorized", `agent ${ctx.callerAgentId} (${caller.roleId}) cannot record ${gateId}`);
			}
		}

		let consulted: string[];
		if (input.consulted !== undefined) {
			consulted = [...new Set(input.consulted.map((id) => id.trim()))].filter((id) => id !== ctx.callerAgentId);
			for (const id of consulted) {
				const agent = this.deps.registry.agents.get(id);
				if (!agent || agent.sopDefinitionId !== binding.sopDefinitionId) {
					fail("invalid_input", `consulted agent ${id} is not bound to SOP ${binding.sopDefinitionId}`);
				}
			}
		} else if (gateId === "design_gate") {
			consulted = this.latestDiscussionParticipants(ctx.threadId).filter((id) => id !== ctx.callerAgentId);
		} else {
			consulted = [];
		}

		const identity = resolveAgentModelIdentity(caller, pool.accounts);
		const record: SopGateRecord = {
			gateId,
			signerAgentId: caller.id,
			signerRole: caller.roleId,
			provider: identity?.provider ?? null,
			model: identity?.model ?? null,
			decision,
			evidenceRefs,
			exactRevision,
			consulted,
			recordedAt: now,
		};
		const intentHash = createHash("sha256")
			.update(
				JSON.stringify({
					tool: "record_sop_gate",
					threadId: ctx.threadId,
					gateId,
					decision,
					evidenceRefs,
					exactRevision,
					consulted,
					bodyMd: bodyMd ?? null,
				}),
			)
			.digest("hex");
		const existingClaim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) fail("pi_ext_tool_call_conflict");
			const existingMessage = this.deps.messages.get(existingClaim.messageId, { includeDeleted: true });
			if (!existingMessage?.extra?.sopGate) fail("pi_ext_tool_call_replay_missing");
			return { gate: existingMessage.extra.sopGate, message: existingMessage, replayed: true };
		}
		const deliveredBoundary = this.deliveredContextBoundary(ctx.callerTurnExecutionId);

		class GateReplayRace extends Error {}
		const messageId = `msg:${ctx.threadId}:${now}:${randomUUID().slice(0, 8)}`;
		const content =
			bodyMd ??
			`[${gateId}] ${decision} (signer: ${caller.id}; consulted: ${consulted.length > 0 ? consulted.join(", ") : "none"})`;
		// F130: a review result always returns to the review requester (usually
		// the coder) — approved, changes_requested, or blocked. The successor
		// waits for T2 so the reviewer's full response is durable first.
		const reviewReturnTarget = gateId === "review_gate" ? this.resolveReviewReturnTarget(ctx, binding) : null;
		const reviewReturnDepth = Math.max(0, ctx.a2aDepth ?? 0) + 1;
		const reviewReturnSuccessor =
			reviewReturnTarget && reviewReturnDepth <= MAX_A2A_DEPTH
				? {
						threadId: ctx.threadId,
						targets: [{ kind: "agent" as const, id: reviewReturnTarget }],
						owner: { kind: "system" as const, service: "review_gate" },
						from: { kind: "agent" as const, agentId: ctx.callerAgentId },
						content: `[${gateId}] ${decision} → review result returns to ${reviewReturnTarget}`,
						execution: {
							a2aParentTurnExecutionId: ctx.callerTurnExecutionId,
							a2aTriggerMessageId: messageId,
							a2aDepth: reviewReturnDepth,
							multiMentionRequestId: null,
							multiMentionCallbackDepth: ctx.multiMentionCallbackDepth ?? null,
						},
						piExtToolCallId: ctx.piExtToolCallId,
					}
				: undefined;
		let message: StoredMessage | null = null;
		try {
			runInTransaction(this.deps.db, () => {
				if (deliveredBoundary !== null) {
					const newerOperatorMessage = this.deps.messages.latestOperatorMessageAfter(
						ctx.threadId,
						deliveredBoundary,
					);
					if (newerOperatorMessage) {
						fail(
							"sop_gate_stale_operator_message",
							`operator message ${newerOperatorMessage.id} (seq ${newerOperatorMessage.seq}) arrived after this turn's context boundary ${deliveredBoundary}`,
						);
					}
				}
				message = this.deps.messages.append({
					id: messageId,
					threadId: ctx.threadId,
					from: { kind: "agent", agentId: ctx.callerAgentId },
					content,
					lifecycle: { kind: "input", dispatchRefs: [] },
					extra: { sopGate: record, producerTurnExecutionId: ctx.callerTurnExecutionId },
					now,
				});
				const reserved = this.deps.credentials.reserveToolCallClaim(
					ctx.callerTurnExecutionId,
					{
						piExtToolCallId: ctx.piExtToolCallId,
						intentHash,
						messageId,
						queueEntryId: null,
						...(reviewReturnSuccessor ? { pendingSuccessor: reviewReturnSuccessor } : {}),
					},
					now,
				);
				if (reserved.outcome === "conflict") fail("pi_ext_tool_call_conflict");
				if (reserved.outcome === "replayed") throw new GateReplayRace();
			});
		} catch (error) {
			if (error instanceof GateReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
				const existingMessage = claim ? this.deps.messages.get(claim.messageId, { includeDeleted: true }) : null;
				if (!existingMessage?.extra?.sopGate) fail("pi_ext_tool_call_replay_missing");
				return { gate: existingMessage.extra.sopGate, message: existingMessage, replayed: true };
			}
			throw error;
		}
		if (!message) fail("invalid_input", "gate record was not created");
		this.deps.changeBus?.publish(ctx.threadId, ["messages", "thread"]);
		return { gate: record, message, replayed: false };
	}

	/**
	 * F134: the delivered history boundary for the caller's turn. Prompt delivery writes
	 * `invocation_attempts.delivery_boundary_seq`; gates are recorded after that point.
	 * Missing boundary (legacy or directly constructed test turns) keeps legacy behavior.
	 */
	private deliveredContextBoundary(turnExecutionId: string): number | null {
		const row = this.deps.db
			.prepare(
				"SELECT delivery_boundary_seq FROM invocation_attempts WHERE turn_execution_id = ? ORDER BY attempt DESC LIMIT 1",
			)
			.get(turnExecutionId) as { delivery_boundary_seq: number | null } | undefined;
		return row?.delivery_boundary_seq ?? null;
	}

	private latestDiscussionParticipants(threadId: string): string[] {
		const recent = this.deps.messages.getByThread(threadId, 50);
		for (let index = recent.length - 1; index >= 0; index -= 1) {
			const discussion = recent[index]?.extra?.sopDiscussion;
			if (discussion) return [...discussion.participants];
		}
		return [];
	}

	/**
	 * F130: resolve who asked for the review. Prefer the latest F108
	 * verdict/request record; fall back to the thread's coder role pin.
	 * Missing/disabled/self targets keep the legacy no-auto-route behavior.
	 */
	private resolveReviewReturnTarget(ctx: A2AToolContext, binding: ThreadSopBinding): string | null {
		const recent = this.deps.messages.getByThread(ctx.threadId, 200);
		let candidate: string | null = null;
		for (let index = recent.length - 1; index >= 0 && candidate === null; index -= 1) {
			const extra = recent[index]?.extra;
			candidate = extra?.reviewVerdict?.requesterAgentId ?? extra?.reviewRequest?.requesterAgentId ?? null;
		}
		candidate ??= binding.roleAssignments.coder ?? null;
		if (!candidate || candidate === ctx.callerAgentId) return null;
		const agent = this.deps.registry.agents.get(candidate);
		if (!agent || agent.enabled === false) return null;
		return candidate;
	}

	requestApproval(ctx: A2AToolContext, input: Record<string, unknown>): Record<string, unknown> {
		const result = this.deps.approvals.request(input as unknown as ApprovalRequestInput, {
			userId: ctx.userId,
			agentId: ctx.callerAgentId,
			threadId: ctx.threadId,
			turnExecutionId: ctx.callerTurnExecutionId,
			toolCallId: ctx.piExtToolCallId,
			triggerMessageId: ctx.triggerMessageId ?? null,
		});
		return {
			status: "open",
			approvalId: result.approval.approval_id,
			revision: result.approval.revision,
			cardMessageId: result.approval.card_message_id,
			expiresAt: result.approval.expires_at,
			deduped: result.deduped,
			replayed: result.replayed,
		};
	}

	getApproval(ctx: A2AToolContext, input: Record<string, unknown>): unknown {
		const approvalId = typeof input.approvalId === "string" ? input.approvalId.trim() : "";
		const subjectRef = typeof input.subjectRef === "string" ? input.subjectRef.trim() : "";
		if (approvalId !== "" && subjectRef !== "") {
			fail("invalid_input", "approvalId and subjectRef are mutually exclusive");
		}
		if (approvalId === "" && subjectRef === "") {
			fail("invalid_input", "approvalId or subjectRef is required");
		}
		return approvalId !== ""
			? this.deps.approvals.getForAgent(ctx.userId, ctx.threadId, approvalId)
			: this.deps.approvals.getForAgentBySubject(ctx.userId, ctx.threadId, ctx.callerAgentId, subjectRef);
	}

	withdrawApproval(ctx: A2AToolContext, input: Record<string, unknown>): unknown {
		const approvalId = typeof input.approvalId === "string" ? input.approvalId.trim() : "";
		const expectedRevision = input.expectedRevision;
		if (approvalId === "") fail("invalid_input", "approvalId is required");
		if (typeof expectedRevision !== "number" || !Number.isInteger(expectedRevision) || expectedRevision < 1) {
			fail("invalid_input", "expectedRevision must be a positive integer");
		}
		return this.deps.approvals.withdraw(ctx.userId, ctx.threadId, ctx.callerAgentId, {
			approvalId,
			expectedRevision,
		});
	}

	proposeSchedule(ctx: A2AToolContext, input: Record<string, unknown>): Record<string, unknown> {
		const schedulerStore = this.deps.schedulerStore;
		if (!schedulerStore) {
			fail("invalid_input", "scheduler proposal surface is unavailable");
		}
		let draft: ReturnType<typeof buildSchedulerProposalApproval>;
		try {
			draft = buildSchedulerProposalApproval(
				input,
				{ threadId: ctx.threadId, userId: ctx.userId, callerAgentId: ctx.callerAgentId },
				{
					store: schedulerStore,
					threads: this.deps.threads,
					registry: this.deps.registry,
				},
				ctx.now ?? this.clock(),
			);
		} catch (error) {
			if (error instanceof SchedulerProposalError) fail("invalid_input", error.message);
			throw error;
		}
		const result = this.deps.approvals.request(draft.input, {
			userId: ctx.userId,
			agentId: ctx.callerAgentId,
			threadId: ctx.threadId,
			turnExecutionId: ctx.callerTurnExecutionId,
			toolCallId: ctx.piExtToolCallId,
			triggerMessageId: ctx.triggerMessageId ?? null,
		});
		return {
			status: "open",
			approvalId: result.approval.approval_id,
			revision: result.approval.revision,
			cardMessageId: result.approval.card_message_id,
			expiresAt: result.approval.expires_at,
			proposal: draft.proposal,
			deduped: result.deduped,
			replayed: result.replayed,
		};
	}

	startVote(ctx: A2AToolContext, input: Record<string, unknown>): VoteStartResult {
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "start_vote");
		if (!this.deps.votes) fail("vote_unavailable", "vote service is unavailable");
		try {
			return this.deps.votes.start(ctx, input);
		} catch (error) {
			if (error instanceof VoteError) fail(error.code, error.message);
			throw error;
		}
	}

	castVote(ctx: A2AToolContext, input: Record<string, unknown>): VoteCastResult {
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		assertCredentialAllowsTool(this.deps.credentials, ctx.callerTurnExecutionId, "cast_vote");
		if (!this.deps.votes) fail("vote_unavailable", "vote service is unavailable");
		try {
			return this.deps.votes.cast(ctx, input);
		} catch (error) {
			if (error instanceof VoteError) fail(error.code, error.message);
			throw error;
		}
	}

	proposeSessionHandoff(ctx: A2AToolContext, input: Record<string, unknown>): Record<string, unknown> {
		const thread = this.deps.threads.get(ctx.threadId);
		if (!thread) fail("thread_not_found");
		if (thread.createdBy !== ctx.userId) fail("thread_access_denied");
		if (!this.deps.sessions) fail("session_unavailable", "session store is unavailable");
		let draft: ReturnType<typeof buildSessionHandoffApproval>;
		try {
			draft = buildSessionHandoffApproval(
				input,
				{ threadId: ctx.threadId, userId: ctx.userId, callerAgentId: ctx.callerAgentId },
				{ sessions: this.deps.sessions },
			);
		} catch (error) {
			if (error instanceof SessionHandoffError) fail("invalid_input", error.message);
			throw error;
		}
		const result = this.deps.approvals.request(draft.input, {
			userId: ctx.userId,
			agentId: ctx.callerAgentId,
			threadId: ctx.threadId,
			turnExecutionId: ctx.callerTurnExecutionId,
			toolCallId: ctx.piExtToolCallId,
			triggerMessageId: ctx.triggerMessageId ?? null,
		});
		return {
			status: "open",
			approvalId: result.approval.approval_id,
			revision: result.approval.revision,
			cardMessageId: result.approval.card_message_id,
			expiresAt: result.approval.expires_at,
			proposal: draft.proposal,
			deduped: result.deduped,
			replayed: result.replayed,
		};
	}

	proposeThread(ctx: A2AToolContext, input: Record<string, unknown>): Record<string, unknown> {
		let inherited: ThreadProposal | undefined;
		const supersedesId = typeof input.supersedesApprovalId === "string" ? input.supersedesApprovalId.trim() : "";
		if (supersedesId !== "") {
			try {
				const previous = this.deps.approvals.getForAgent(ctx.userId, ctx.threadId, supersedesId);
				if (previous.proposal?.kind === "thread") {
					const choices = previous.revisionRequest?.choices;
					inherited = {
						...previous.proposal,
						...(choices?.projectPath ? { projectPath: choices.projectPath } : {}),
						...(choices?.reportingMode ? { reportingMode: choices.reportingMode } : {}),
						...(choices?.declaredWorkMode ? { declaredWorkMode: choices.declaredWorkMode } : {}),
						...(choices?.pinned !== undefined ? { suggestedPinned: choices.pinned } : {}),
					};
				}
			} catch {
				// ApprovalService reports not-found/forbidden for the superseded approval.
			}
		}
		let draft: ReturnType<typeof buildThreadProposalApproval>;
		try {
			draft = buildThreadProposalApproval(
				input,
				{ threadId: ctx.threadId, userId: ctx.userId, callerAgentId: ctx.callerAgentId },
				{ threads: this.deps.threads, registry: this.deps.registry, ...(inherited ? { inherited } : {}) },
			);
		} catch (error) {
			if (error instanceof ThreadProposalError) fail("invalid_input", error.message);
			throw error;
		}
		const result = this.deps.approvals.request(draft.input, {
			userId: ctx.userId,
			agentId: ctx.callerAgentId,
			threadId: ctx.threadId,
			turnExecutionId: ctx.callerTurnExecutionId,
			toolCallId: ctx.piExtToolCallId,
			triggerMessageId: ctx.triggerMessageId ?? null,
		});
		return {
			status: "open",
			approvalId: result.approval.approval_id,
			revision: result.approval.revision,
			cardMessageId: result.approval.card_message_id,
			expiresAt: result.approval.expires_at,
			proposal: draft.proposal,
			deduped: result.deduped,
			replayed: result.replayed,
		};
	}

	private resolveSopRoleTargets(
		ctx: A2AToolContext,
		binding: ThreadSopBinding,
		targets: readonly A2ATarget[],
	): { targets: A2ATarget[]; selections: SopSelectionRecord[] } {
		const pool = { agents: this.deps.registry.agents, accounts: this.deps.registry.accounts };
		const resolved: A2ATarget[] = [];
		const selections: SopSelectionRecord[] = [];
		for (const target of targets) {
			if (target.kind === "agent") {
				resolved.push(target);
				continue;
			}
			const roleId = target.id;
			if (roleId === "architect") {
				const selected = selectLeadArchitect(binding, pool);
				if (!selected.ok) fail(selected.code, selected.message);
				resolved.push({ kind: "agent", id: selected.agent.id });
				selections.push(selected.selection);
				continue;
			}
			if (roleId === "coder") {
				const candidates = resolveRoleCandidates(binding, "coder", pool);
				if (!candidates.ok) fail(candidates.code, candidates.message);
				const selected = selectCoderCandidate(candidates.agents, {
					requiredCapability: target.requiredCapability,
					excludeAgentIds: [...new Set([...(target.excludeAgentIds ?? []), ctx.callerAgentId])],
					accounts: pool.accounts,
				});
				if (!selected.ok) fail(selected.code, selected.message);
				resolved.push({ kind: "agent", id: selected.agent.id });
				selections.push(selected.selection);
				continue;
			}
			if (roleId === "reviewer") {
				const candidates = resolveRoleCandidates(binding, "reviewer", pool);
				if (!candidates.ok) fail(candidates.code, candidates.message);
				const selected = selectReviewerCandidate(candidates.agents, {
					authorAgentId: ctx.callerAgentId,
					...(target.excludeAgentIds ? { excludeAgentIds: target.excludeAgentIds } : {}),
					pool,
				});
				if (!selected.ok) fail(selected.code, selected.message);
				resolved.push({ kind: "agent", id: selected.agent.id });
				selections.push(selected.selection);
				continue;
			}
			if (roleId === "acceptor") {
				const candidates = resolveRoleCandidates(binding, "acceptor", pool);
				if (!candidates.ok) fail(candidates.code, candidates.message);
				const reviewerAgentId = this.latestReviewerSelection(ctx.threadId);
				const selected = selectAcceptorCandidate(candidates.agents, {
					coderAgentId: ctx.callerAgentId,
					...(reviewerAgentId ? { reviewerAgentId } : {}),
					...(target.excludeAgentIds ? { excludeAgentIds: target.excludeAgentIds } : {}),
					pool,
				});
				if (!selected.ok) fail(selected.code, selected.message);
				resolved.push({ kind: "agent", id: selected.agent.id });
				selections.push(selected.selection);
				continue;
			}
			fail("sop_role_unknown", `role ${roleId} is not supported for SOP role dispatch`);
		}
		return { targets: resolved, selections };
	}

	/** Latest reviewer chosen in this thread (from prior role-target dispatches). */
	private latestReviewerSelection(threadId: string): string | undefined {
		const recent = this.deps.messages.getByThread(threadId, 50);
		for (let index = recent.length - 1; index >= 0; index -= 1) {
			const selections = recent[index]?.extra?.sopSelection;
			if (!selections) continue;
			const reviewer = selections.find((selection) => selection.roleId === "reviewer");
			if (reviewer) return reviewer.selectedAgentId;
		}
		return undefined;
	}

	private admit(
		ctx: A2AToolContext,
		input: PostMessageInput,
		targetThreadId: string,
		crossPost: boolean,
	): AdmittedMessage | AdmittedLeaseConflict {
		const now = ctx.now ?? this.clock();
		if (typeof ctx.piExtToolCallId !== "string" || !ctx.piExtToolCallId.trim()) {
			fail("invalid_input", "piExtToolCallId is required");
		}
		if (typeof input.bodyMd !== "string" || !input.bodyMd.trim()) fail("body_empty");
		if (Buffer.byteLength(input.bodyMd, "utf8") > MAX_BODY_BYTES) fail("body_too_large");
		assertCredentialAllowsTool(
			this.deps.credentials,
			ctx.callerTurnExecutionId,
			crossPost ? "cross_post_message" : "post_message",
		);
		const dispatchInput = readTaskDispatchInput(input.dispatch);
		const requestedTargets = normalizeTargets(input.targets, { allowRole: !crossPost });
		if (requestedTargets.length > 1) {
			if (!crossPost) fail("use_multi_mention", "same-thread messages with multiple targets must use multi_mention");
			fail("invalid_input", "cross_post_message supports at most 1 agent target");
		}
		if (!crossPost && ctx.multiMentionRequestId && requestedTargets.length === 1) {
			const request = this.deps.db
				.prepare(
					"SELECT callback_to_agent_id, target_agent_ids_json FROM multi_mention_requests WHERE request_id = ?",
				)
				.get(ctx.multiMentionRequestId) as
				| { callback_to_agent_id: string; target_agent_ids_json: string }
				| undefined;
			if (request) {
				let requestTargets: string[] = [];
				try {
					requestTargets = JSON.parse(request.target_agent_ids_json) as string[];
				} catch {
					requestTargets = [];
				}
				if (
					requestTargets.includes(ctx.callerAgentId) &&
					requestedTargets[0]!.kind === "agent" &&
					requestedTargets[0]!.id === request.callback_to_agent_id
				) {
					fail(
						"multi_mention_auto_delivery",
						"multi-mention 的回答会自动汇总并投递给发起者；不要再用 post_message 发送同一回答。",
					);
				}
			}
		}

		const sourceThread = this.deps.threads.get(ctx.threadId);
		if (!sourceThread) fail("thread_not_found", `thread ${ctx.threadId} not found`);
		if (sourceThread.deletedAt !== null && sourceThread.deletedAt !== undefined) {
			fail("thread_deleted", `thread ${ctx.threadId} is deleted`);
		}
		if (sourceThread.createdBy !== ctx.userId) fail("thread_access_denied", "caller does not own the source thread");
		if (crossPost && targetThreadId === ctx.threadId) fail("use_post_message");

		const targetThread = this.deps.threads.get(targetThreadId);
		if (!targetThread) fail("thread_not_found", `thread ${targetThreadId} not found`);
		if (targetThread.deletedAt !== null && targetThread.deletedAt !== undefined) {
			fail("thread_deleted", `thread ${targetThreadId} is deleted`);
		}
		if (targetThread.createdBy !== ctx.userId) fail("thread_access_denied", "target thread belongs to another user");
		if (requestedTargets.length > 0 && !targetThread.projectPath.trim()) {
			fail("thread_project_path_required");
		}
		const intentHash = computeA2AToolIntentHash({
			tool: crossPost ? "cross_post_message" : "post_message",
			sourceThreadId: ctx.threadId,
			targetThreadId,
			targets: requestedTargets,
			bodyMd: input.bodyMd,
			replyTo: input.replyTo,
			dispatch: dispatchInput ?? undefined,
		});
		const existingClaim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) fail("pi_ext_tool_call_conflict");
			const message = this.deps.messages.get(existingClaim.messageId, { includeDeleted: true });
			if (!message) fail("pi_ext_tool_call_replay_missing");
			return {
				message,
				queueEntryId: existingClaim.queueEntryId ?? null,
				replayed: true,
				sourceThreadId: ctx.threadId,
				targetThreadId,
				...(message.extra?.sopSelection ? { sopSelection: message.extra.sopSelection } : {}),
				...(() => {
					const taskDispatch = taskDispatchFromMessage(
						message,
						existingClaim.queueEntryId ?? null,
						ctx.threadId,
						targetThreadId,
					);
					return taskDispatch ? { taskDispatch } : {};
				})(),
			};
		}

		let targets = requestedTargets;
		let sopSelection: SopSelectionRecord[] | undefined;
		if (requestedTargets.some((target) => target.kind === "role")) {
			const binding = targetThread.sopBinding;
			if (!binding || binding.status !== "active") {
				fail("sop_binding_not_active", `thread ${targetThreadId} has no active SOP binding`);
			}
			const resolved = this.resolveSopRoleTargets(ctx, binding, requestedTargets);
			targets = resolved.targets;
			sopSelection = resolved.selections;
		}

		for (const target of targets) {
			const agent = this.deps.registry.agents.get(target.id);
			if (!agent) fail("agent_not_found", `agent ${target.id} not found`);
			if (!agent.enabled) fail("agent_disabled", `agent ${target.id} is disabled`);
			if (!this.deps.registry.accounts.get(agent.accountRef)) {
				fail("account_not_found", `account ${agent.accountRef} not found`);
			}
		}

		let dispatchTask: TaskItem | null = null;
		if (dispatchInput) {
			if (targets.length !== 1) fail("invalid_input", "dispatch requires exactly one target agent");
			dispatchTask = this.requireTasks().validateTaskDispatch(
				dispatchInput.taskId,
				ctx.threadId,
				this.taskActor(ctx),
			);
		}

		if (input.replyTo) {
			// v1 thread access is single-user; per-message visibility is deferred.
			const reply = this.deps.messages.get(input.replyTo, { includeDeleted: true });
			if (
				!reply ||
				reply.threadId !== targetThreadId ||
				(reply.deletedAt !== null && reply.deletedAt !== undefined)
			) {
				fail("invalid_reply_to");
			}
		}

		const depth = Math.max(0, ctx.a2aDepth ?? 0) + 1;
		if (depth > MAX_A2A_DEPTH) fail("a2a_depth_exceeded");

		let warnPingPong = false;
		if (targets.length > 0) {
			const verdict = this.deps.loopGuard.checkPush({
				callerTurnExecutionId: ctx.callerTurnExecutionId,
				callerAgentId: ctx.callerAgentId,
				targetAgentId: targets[0]!.id,
			});
			if (verdict?.block) fail("loop_guard");
			warnPingPong = verdict?.warn ?? false;
		}

		const messageId = `msg:${targetThreadId}:${now}:${randomUUID().slice(0, 8)}`;
		const content =
			dispatchTask && dispatchInput
				? composeDispatchBody(dispatchTask, dispatchInput, ctx.threadId, ctx.callerAgentId, input.bodyMd)
				: input.bodyMd;
		if (Buffer.byteLength(content, "utf8") > MAX_BODY_BYTES) fail("body_too_large");
		let message: StoredMessage | null = null;
		let queueEntryId: string | null = null;
		let dispatchGate: DispatchGateState | undefined;
		let lease: ActionLease | undefined;
		try {
			runInTransaction(this.deps.db, () => {
				let taskDispatchRecord: TaskDispatchRecord | undefined;
				if (dispatchTask && dispatchInput) {
					if (dispatchInput.action === "implement") {
						const leaseAttempt = this.requireTasks().acquireDispatchLease({
							task: dispatchTask,
							holderAgentId: targets[0]!.id,
							holderThreadId: targetThreadId,
							dispatchMessageId: messageId,
							predecessorAgentId: ctx.callerAgentId,
							predecessorThreadId: ctx.threadId,
							replace: dispatchInput.replace,
							actor: this.taskActor(ctx),
							now,
						});
						if (leaseAttempt.outcome === "safe_wait" || leaseAttempt.outcome === "stale_generation") {
							throw new LeaseConflictSignal(leaseAttempt);
						}
						lease = leaseAttempt.lease;
					}
					taskDispatchRecord = {
						v: 1,
						taskId: dispatchTask.id,
						action: dispatchInput.action,
						sourceThreadId: ctx.threadId,
						requestedByAgentId: ctx.callerAgentId,
						messageRef: `message:${messageId}`,
						at: now,
						...(lease ? { leaseId: lease.leaseId, generation: lease.generation } : {}),
					};
				}
				message = this.deps.messages.append({
					id: messageId,
					threadId: targetThreadId,
					from: { kind: "agent", agentId: ctx.callerAgentId },
					content,
					lifecycle: { kind: "input", dispatchRefs: [] },
					mentionsUser: hasLineStartOperatorMention(content),
					replyTo: input.replyTo,
					extra: crossPost
						? {
								crossPost: {
									sourceThreadId: ctx.threadId,
									...(ctx.triggerMessageId ? { sourceTriggerMessageId: ctx.triggerMessageId } : {}),
								},
								producerTurnExecutionId: ctx.callerTurnExecutionId,
								...(taskDispatchRecord
									? { taskRef: { taskId: taskDispatchRecord.taskId }, taskDispatch: taskDispatchRecord }
									: {}),
							}
						: targets.length > 0
							? {
									targetAgentIds: targets.map((target) => target.id),
									producerTurnExecutionId: ctx.callerTurnExecutionId,
									...(sopSelection ? { sopSelection } : {}),
									...(taskDispatchRecord
										? { taskRef: { taskId: taskDispatchRecord.taskId }, taskDispatch: taskDispatchRecord }
										: {}),
								}
							: undefined,
					now,
				});
				// F075: explicit post/cross tool successors are admitted at tool
				// time (Clowder parity), so the target can start while the caller
				// turn is still running. Route-level successors (final-response
				// mentions/route outcome) still commit at T2. Legacy F046b
				// `pendingSuccessor` claims (from pre-F075 credentials) are still
				// flushed by T2/T4.
				if (targets.length > 0) {
					const queueTargets: QueueTarget[] = targets.map((target) => ({ kind: "agent", id: target.id }));
					let enqueued: ReturnType<QueueLedgerStore["enqueue"]>;
					try {
						enqueued = this.deps.queue.enqueue(
							{
								threadId: targetThreadId,
								sourceRecordId: messageId,
								messageId,
								attempt: 1,
								owner: { kind: "system", service: crossPost ? "cross_post" : "a2a" },
								kind: "message_wake",
								from: { kind: "agent", agentId: ctx.callerAgentId },
								content,
								targets: queueTargets,
								priority: "normal",
								execution: {
									a2aParentTurnExecutionId: ctx.callerTurnExecutionId,
									a2aTriggerMessageId: messageId,
									a2aDepth: depth,
									multiMentionRequestId: null,
									multiMentionCallbackDepth: ctx.multiMentionCallbackDepth ?? null,
								},
								piExtToolCallId: ctx.piExtToolCallId,
							},
							now,
						);
					} catch (error) {
						if (error instanceof Error && error.message === "queue_full") fail("queue_full");
						throw error;
					}
					if (enqueued.outcome !== "enqueued") fail("queue_admission_conflict");
					queueEntryId = enqueued.entry!.queueEntryId;
				}
				if (crossPost && dispatchTask && taskDispatchRecord) {
					const updated = this.requireTasks().recordCrossThreadDispatch(
						dispatchTask,
						targetThreadId,
						messageId,
						this.taskActor(ctx),
						now,
					);
					dispatchGate = updated.dispatchGate;
				}
				const reserved = this.deps.credentials.reserveToolCallClaim(
					ctx.callerTurnExecutionId,
					{
						piExtToolCallId: ctx.piExtToolCallId,
						intentHash,
						messageId,
						queueEntryId,
					},
					now,
				);
				if (reserved.outcome === "conflict") fail("pi_ext_tool_call_conflict");
				if (reserved.outcome === "replayed") throw new ReplayRace();
			});
		} catch (error) {
			if (error instanceof LeaseConflictSignal) {
				return {
					outcome: error.result.outcome,
					lease: error.result.lease,
					replayed: false,
					sourceThreadId: ctx.threadId,
					targetThreadId,
				};
			}
			if (error instanceof ReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(ctx.callerTurnExecutionId, ctx.piExtToolCallId);
				if (!claim) fail("pi_ext_tool_call_replay_missing");
				const existing = this.deps.messages.get(claim.messageId, { includeDeleted: true });
				if (!existing) fail("pi_ext_tool_call_replay_missing");
				return {
					message: existing,
					queueEntryId: claim.queueEntryId ?? null,
					replayed: true,
					sourceThreadId: ctx.threadId,
					targetThreadId,
					...(warnPingPong ? { warnPingPong } : {}),
					...(existing.extra?.sopSelection ? { sopSelection: existing.extra.sopSelection } : {}),
					...(() => {
						const taskDispatch = taskDispatchFromMessage(
							existing,
							claim.queueEntryId ?? null,
							ctx.threadId,
							targetThreadId,
						);
						return taskDispatch ? { taskDispatch } : {};
					})(),
				};
			}
			if (error instanceof Error && error.message === "credential_not_found") fail("credential_not_found");
			throw error;
		}
		if (!message) fail("invalid_input", "message was not created");
		const taskDispatch: TaskDispatchResult | undefined =
			dispatchTask && dispatchInput
				? {
						taskId: dispatchTask.id,
						action: dispatchInput.action,
						messageId,
						queueEntryId,
						sourceThreadId: ctx.threadId,
						targetThreadId,
						...(dispatchGate ? { dispatchGate } : {}),
						...(lease ? { lease } : {}),
					}
				: undefined;
		return {
			message,
			queueEntryId,
			replayed: false,
			sourceThreadId: ctx.threadId,
			targetThreadId,
			...(warnPingPong ? { warnPingPong } : {}),
			...(sopSelection ? { sopSelection } : {}),
			...(taskDispatch ? { taskDispatch } : {}),
			...(lease ? { lease } : {}),
		};
	}
}
