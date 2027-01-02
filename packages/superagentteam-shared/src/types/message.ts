// F018 v1 shared contract types — StoredMessage (0007 §3.1) and AgentConfig
// family (0008). Dual-generation rule applies (see types/index.ts header).

import type { ApprovalCardExtra, ApprovalDecisionExtra, ApprovalMaterializationExtra } from "./approval.ts";
import type { MessageAttachment } from "./attachment.ts";
import type { HoldMessageExtra } from "./hold.ts";
import type { ProviderFailureDiagnostics } from "./provider-diagnostics.ts";
import type { ReviewAckRecord, ReviewRequestRecord, ReviewVerdictRecord } from "./review.ts";
import type { SessionStrategyConfig } from "./session-policy.ts";
import type { SopDiscussionRecord, SopGateRecord } from "./sop-gate.ts";
import type { SopSelectionRecord } from "./sop-selection.ts";
import type {
	IssueAutomationState,
	PrAutomationState,
	TaskAwaitPredicate,
	TaskDispatchRecord,
	TaskHandoffRecord,
	TaskReturnRecord,
	TaskWaitSource,
} from "./task.ts";
import type { VoteMessageExtra } from "./vote.ts";

// ---------------------------------------------------------------- 0007 §3.1

export type MessageSender =
	| { kind: "user"; userId: string }
	| { kind: "agent"; agentId: string }
	| { kind: "system"; service: string };

/** Queue/storage alias of MessageSender. */
export type MessageFrom = MessageSender;

export type TextContent = { type: "text"; text: string };

export type ToolCallContent = {
	type: "tool_call";
	toolName: string;
	toolId: string;
	input: Record<string, unknown>;
};

export type ToolResultContent = {
	type: "tool_result";
	toolId: string;
	result: unknown;
	isError?: boolean;
};

/** v1 keeps exactly these three; image/file/etc. extend later per Clowder. */
export type MessageContent = TextContent | ToolCallContent | ToolResultContent;

export type RichBlockKind =
	| "card"
	| "diff"
	| "checklist"
	| "media_gallery"
	| "audio"
	| "interactive"
	| "html_widget"
	| "file";

/** F031: one producer-created block; kind-specific fields stay open by design. */
export type RichBlock = { id: string; kind: RichBlockKind; v: 1; [key: string]: unknown };

/** F056: interactive block selection contract (Clowder F096 shape, adapted). */
export type InteractiveType = "select" | "multi-select" | "card-grid" | "confirm";

export interface InteractiveOption {
	id: string;
	label: string;
	emoji?: string;
	description?: string;
	group?: string;
	/** When true, selecting this option reveals a text input for custom input. */
	customInput?: boolean;
	customInputPlaceholder?: string;
}

/** Typed view of an interactive block; stored block keeps the open RichBlock shape. */
export interface RichInteractiveBlock extends RichBlock {
	kind: "interactive";
	interactiveType?: InteractiveType;
	title?: string;
	description?: string;
	options: InteractiveOption[];
	maxSelect?: number;
	/** `{selection}` is replaced with the selected labels. */
	messageTemplate?: string;
	/**
	 * F150: interactive blocks sharing a groupId form one decision set. The UI
	 * hides per-block submit buttons and submits the whole group once (one
	 * user message, one wake).
	 */
	groupId?: string;
	disabled?: boolean;
	selectedIds?: string[];
}

/** Hub presentation container; block shapes follow the 0001 RichBlock contract. */
export interface RichMessageExtra {
	v: 1;
	blocks: RichBlock[];
}

/** F115: provenance for an agent-published workspace image message. */
export interface PublishedImageExtra {
	v: 1;
	attachment: MessageAttachment;
	path: string;
	alt?: string;
	title?: string;
}

/** F031 limits are shared by the tool, store, and renderer. */
export const MAX_RICH_BLOCKS = 20;
export const MAX_RICH_BLOCK_BYTES = 64 * 1024;
/** F056 interactive response bounds, shared by API validation and Hub renderer. */
export const MAX_INTERACTIVE_OPTIONS = 12;
export const MAX_INTERACTIVE_CUSTOM_INPUT = 500;

/**
 * Execution replay; content-level, distinct from contentBlocks.
 *
 * F028 canonical shape: the daemon's response sink merges provider
 * tool_execution_start/end events by provider toolCallId. The earlier
 * flat tool_use/tool_result declaration (and the equivalent Clowder shape)
 * is intentionally not used by v1; see F028 feature doc.
 */
export interface StoredToolEvent {
	toolCallId: string;
	name: string;
	status: "running" | "completed";
	/** Start timestamp (ms). */
	at: number;
	/** Completion timestamp (ms); absent while running. */
	endedAt?: number;
	args?: unknown;
	result?: unknown;
	isError?: boolean;
}

export type QueueTarget = { kind: "agent"; id: string };

/** Durable delivery receipt on input messages (0007 §3.1). */
export interface DispatchRef {
	target: QueueTarget;
	queueEntryId: string;
	attempt: number;
	phase: "dispatched" | "settled";
	responseMessageId?: string;
	turnExecutionId?: string;
	at: number;
}

export type MessageLifecycle =
	| { kind: "input"; dispatchRefs: DispatchRef[] }
	| {
			kind: "response";
			parentInvocationId: string;
			turnExecutionId: string;
			target: QueueTarget;
			status: "processing" | "completed" | "failed" | "interrupted" | "canceled";
			startedAt: number;
			endedAt?: number;
			/** F078: provider failure classification + safe excerpt, set on terminal failure. */
			diagnostics?: ProviderFailureDiagnostics;
			/** F078: intermediate automatic-retry attempt; hidden from the chat list. */
			retryFragment?: boolean;
	  }
	| {
			kind: "delivery_failure";
			status: "failed";
			sourceEntryId: string;
			inputMessageId: string;
			requestedTargets: QueueTarget[];
			reason:
				| "turn_create_failed"
				| "response_create_failed"
				| "credential_mint_failed"
				| "draft_create_failed"
				| "retire_targets_failed"
				| "target_invalid"
				| "phase_b_failed";
			createdAt: number;
	  };

/** multi_mention aggregate projection (0007 §3.8). */
export interface MultiMentionExtra {
	requestId: string;
	status: "pending" | "running" | "partial" | "done" | "timeout" | "failed";
	callbackTo: string;
	targetAgentIds: string[];
	responses?: unknown[];
	allFailed?: boolean;
}

/** F092.5: retry-exhausted hard-failure notice (wake previous hop or report operator). */
export interface HardFailureExtra {
	failedAgentId: string;
	roleId: string | null;
	previousAgentId: string | null;
	attempts: number;
	maxAutoRetries: number;
	terminalReason: string;
	requiredCapability?: AgentCapabilityTier;
	alternatives: string[];
	action: "wake_previous" | "report_operator";
	failedTurnExecutionId: string;
	failedResponseMessageId: string;
}

/** v1 single-layer message record; no domain Message (0005 D9). */
export interface StoredMessage {
	id: string;
	threadId: string;
	from: MessageFrom;
	/** Plain text body (DB body_md). */
	content: string;
	/** Semantic blocks (DB content_json). */
	contentBlocks?: MessageContent[];
	/** Execution replay (DB tool_events_json). */
	toolEvents?: StoredToolEvent[];
	lifecycle?: MessageLifecycle;
	replyTo?: string;
	/** operator notification flag; set by line-start @operator only. */
	mentionsUser?: boolean;
	/** Thread-global visibility order. */
	seq: number;
	timestamp: number;
	updatedAt: number;
	thinking?: string;
	deletedAt?: number;
	deletedBy?: string;
	extra?: {
		targetAgentIds?: string[];
		/** F138: explicit targets only (current-message @mention or caller targetAgentIds); implicit resolutions write []. */
		explicitTargetAgentIds?: string[];
		/** F088: the agent response turn that produced this A2A input message. */
		producerTurnExecutionId?: string;
		rich?: RichMessageExtra;
		crossPost?: { sourceThreadId: string; sourceTriggerMessageId?: string };
		/** F086: scheduler-originated wake provenance. */
		scheduler?: { triggerId: string; runId: string; slotKey: string };
		/** F095: scheduler wake linked to a thread task. */
		taskRef?: { taskId: string };
		/** F102: task handoff record carried on the handoff message. */
		taskHandoff?: TaskHandoffRecord;
		/** F104.2: lease-return record carried on the return message. */
		taskReturn?: TaskReturnRecord;
		/** F103: task-linked cross-thread/same-thread dispatch record carried on the dispatch message. */
		taskDispatch?: TaskDispatchRecord;
		/** F095.11: stale work-task nudge/escalation provenance. */
		taskNudge?: { kind: "owner" | "escalation"; nudgeCount: number };
		/** F095.12/F100: task wait condition satisfied/expired notice. */
		taskWait?: {
			status: "satisfied" | "expired";
			source: TaskWaitSource;
			/** F100: the predicate that matched (satisfied outcomes). */
			matched?: TaskAwaitPredicate;
			generation?: number;
			outcomeId?: string;
			detail?: string;
		};
		/** F096/F097: PR/CI tracking change notice for a `kind=pr_tracking` task. Kept as a PR-specific wire key; payload is PrAutomationState (`kind:"pr"`). */
		prTracking?: PrAutomationState;
		/** F099: Issue tracking change notice for a `kind=issue_tracking` task. */
		issueTracking?: IssueAutomationState;
		/** F087: hold timeline provenance. */
		hold?: HoldMessageExtra;
		/** F090: explicit operator-approval request card. */
		approval?: ApprovalCardExtra;
		/** F090: terminal decision receipt for the request card. */
		approvalDecision?: ApprovalDecisionExtra;
		/** F090 v2: scheduler proposal materialization result. */
		approvalMaterialization?: ApprovalMaterializationExtra;
		/** F117: structured vote prompt/result marker. */
		vote?: VoteMessageExtra;
		multiMention?: MultiMentionExtra;
		/** F092.2: daemon-side SOP role selection provenance for role-targeted dispatches. */
		sopSelection?: SopSelectionRecord[];
		/** F092.3: single-point gate decision record (signer + consulted + evidence). */
		sopGate?: SopGateRecord;
		/** F108: review request packet. */
		reviewRequest?: ReviewRequestRecord;
		/** F108: reviewer consumption receipt for a review request. */
		reviewAck?: ReviewAckRecord;
		/** F108: exact-HEAD review verdict with findings. */
		reviewVerdict?: ReviewVerdictRecord;
		/** F092.3: multi-architect design discussion provenance (trigger + participants). */
		sopDiscussion?: SopDiscussionRecord;
		/** F092.5: hard-failure notice produced after provider retries are exhausted. */
		hardFailure?: HardFailureExtra;
		/** F079: operator-uploaded images for this message. */
		attachments?: MessageAttachment[];
		/** F115: agent-published workspace image provenance. */
		publishedImage?: PublishedImageExtra;
	};
}

// ---------------------------------------------------------------- 0008 §1

export interface AgentConfig {
	/** A2A target id; stable identity. */
	id: string;
	/** operator @mention routing patterns; leading @, globally unique. */
	readonly mentionPatterns: readonly string[];
	displayName: string;
	avatar?: string;
	color?: { primary: string; secondary: string };
	contextWindow: number;
	/**
	 * F089.3: when sopDefinitionId is set this is the SOP role id; otherwise it
	 * remains a generic workflow trigger-group hint (never an execution grant).
	 */
	roleId: string;
	/** F089.3: bound SOP definition id; absent/null = generic agent. */
	sopDefinitionId?: string;
	/** F092: SOP task capability tier; operator-set, not inferred from the model. */
	capabilityTier?: AgentCapabilityTier;
	roleDescription: string;
	restrictions: string[];
	strengths: string[];
	accountRef: string;
	/** Must be a member of the referenced AccountConfig.models. */
	defaultModel: string;
	/** F074: pi thinking level forwarded as `--thinking`; absent = provider default. */
	thinkingLevel?: AgentThinkingLevel;
	sessionChain: boolean;
	/** F118: optional Clowder-style session lifecycle strategy; defaults to handoff. */
	sessionStrategy?: SessionStrategyConfig;
	enabled: boolean;
}

export type AgentThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/** F092: capability tier used for task-difficulty dispatch (default: standard). */
export type AgentCapabilityTier = "light" | "standard" | "strong";

/** Wire protocol used by an account endpoint. Mirrors pi's model `api` ids. */
export type AccountProtocol = "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";

export interface AccountConfig {
	ref: string;
	/** Human-readable account label shown in Hub. */
	displayName?: string;
	provider: string;
	/** Explicit wire protocol; omitted means the provider's catalog default. */
	protocol?: AccountProtocol;
	apiUrl?: string;
	/** env/secret ref; never a raw key. */
	apiKeyRef: string;
	models: string[];
}

export interface AgentCatalog {
	version: 1;
	agents: AgentConfig[];
}

/** Runtime projection (0008 §1); not persisted in the catalog. */
export interface AgentState {
	agentId: string;
	status: "idle" | "thinking" | "working" | "error" | "offline";
	currentInvocationId?: string;
	sessionId?: string;
	lastActiveAt: number;
}

export interface ThreadAgentState {
	threadId: string;
	agentId: string;
	status: "idle" | "thinking" | "working" | "error" | "offline";
	currentTurnExecutionId?: string;
	currentInvocationId?: string;
	lastActiveAt: number;
}
