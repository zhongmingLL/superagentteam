// F018 R5-a: the four model-facing A2A tools (0005 §3.3, 0007 §3.8).
// This module is intentionally dependency-free so the pi worker extension can
// import the same names/schemas without pulling the daemon control plane into
// the worker process.

export const A2A_V1_TOOL_NAMES = [
	"superagentteam_post_message",
	"superagentteam_cross_post_message",
	"superagentteam_multi_mention",
	"superagentteam_thread_context",
	"superagentteam_list_agents",
	"superagentteam_feat_index",
	"superagentteam_workspace_navigate",
	"superagentteam_preview_open",
	"superagentteam_publish_image",
	"superagentteam_start_vote",
	"superagentteam_cast_vote",
	"superagentteam_create_task",
	"superagentteam_update_task",
	"superagentteam_list_tasks",
	"superagentteam_handoff_task",
	"superagentteam_return_task",
	"superagentteam_release_task",
	"superagentteam_list_custody",
	"superagentteam_track_pr",
	"superagentteam_track_issue",
	"superagentteam_close_contract_task",
	"superagentteam_update_workflow_stage",
	"superagentteam_get_workflow_sop",
	"superagentteam_search_evidence",
	"superagentteam_memory_read",
	"superagentteam_list_recent",
	"superagentteam_hold_ball",
	"superagentteam_get_hold_status",
	"superagentteam_request_approval",
	"superagentteam_get_approval",
	"superagentteam_withdraw_approval",
	"superagentteam_propose_schedule",
	"superagentteam_propose_thread",
	"superagentteam_propose_session_handoff",
	"superagentteam_record_sop_gate",
	"superagentteam_request_review",
	"superagentteam_ack_review_request",
	"superagentteam_record_review_verdict",
] as const;

export type A2A_V1ToolName = (typeof A2A_V1_TOOL_NAMES)[number];

/** F128: loadout layer for one SAT A2A tool. */
export type A2AToolLayer = "base" | "sop";

export interface A2AToolPolicy {
	/** base = every worker; sop = only when the thread is bound to one of `sops`. */
	readonly layer: A2AToolLayer;
	readonly sops: readonly string[];
	/** Tool-local usage guidance rendered into pi's <rules> only while this tool is active. */
	readonly guidelines: readonly string[];
}

const BASE_TOOL_POLICY: Pick<A2AToolPolicy, "layer" | "sops"> = { layer: "base", sops: [] };
const DEVELOPMENT_SOP_TOOL_POLICY: Pick<A2AToolPolicy, "layer" | "sops"> = {
	layer: "sop",
	sops: ["development"],
};

/**
 * F128: single source of truth for tool layering and per-tool guidance. The pi worker
 * receives only base (plus active-SOP) tools; each tool's guidelines render into <rules>
 * only while that tool is in the turn loadout.
 */
export const A2A_TOOL_POLICY: Readonly<Record<A2A_V1ToolName, A2AToolPolicy>> = {
	superagentteam_post_message: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"F104 action lease: dispatch:{taskId, action:'implement'} acquires an exclusive lease for the task (one active holder per task). If another active lease exists the tool returns {outcome:'safe_wait', lease} without sending a message or waking anyone; use dispatch.replace:{expectedGeneration} (owner/operator) to reassign with generation+1. The active lease holder may update the leased task and close it with status=done; a replaced/completed old holder gets lease_stale. review/investigate dispatches remain message-only (no lease).",
		],
	},
	superagentteam_cross_post_message: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"F103 dispatch gate: work tasks auto-detect F-IDs from title + why. Pass currentFeatureId to exclude your current feature; if external F-IDs remain and dispatchGate is omitted, the task persists dispatchGate.status='missing' with a dispatchGateWarning. Resolve it by cross-posting with superagentteam_cross_post_message + dispatch:{taskId} (resolves the gate in the same transaction), or call superagentteam_update_task with dispatchGate {status:'dispatched', dispatchedThreadId, dispatchedMessageId} (server-verified against a real cross-post from this thread) or {status:'not_dispatched', reason}.",
		],
	},
	superagentteam_multi_mention: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_thread_context: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_list_agents: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_feat_index: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_feat_index to look up F-numbered features from the thread project's BACKLOG.md, docs/features, and docs/plans (read-only; filter by featureId, query, or status; returns title, short status, owner, doc path, related features, topics, plans, and notes).",
		],
	},
	superagentteam_workspace_navigate: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_workspace_navigate to open or reveal a file/directory in the current thread's Hub Workspace panel (action=open for a file at an optional line; action=reveal expands the tree to a file or directory without opening a tab). It returns deliveryStatus applied/blocked/queued/unconfirmed from the Hub client ack; only claim the operator saw it when deliveryStatus=applied.",
		],
	},
	superagentteam_preview_open: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_preview_open to show a running localhost dev server in the current thread's Hub preview panel (port 1024-65535, host localhost or 127.0.0.1, optional absolute path; loopback only and SuperAgentTeam/Clowder service ports are blocked). It returns deliveryStatus applied/blocked/queued/unconfirmed from the Hub client ack; only claim the operator saw the page when deliveryStatus=applied.",
		],
	},
	superagentteam_publish_image: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_publish_image to publish an existing PNG/JPEG/WebP/GIF inside the thread workspace as a media_gallery rich block attached to the CURRENT response (same bubble as the final answer; AttachmentStore + media_gallery; max 8MB). It returns messageId (the current response), attachment metadata, and attachment URL; replaying the same tool call is idempotent.",
		],
	},
	superagentteam_start_vote: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_start_vote to run a bounded multi-agent poll in this thread (question, 2-20 unique options, 1-20 enabled agent voters, optional anonymous, timeoutSec 10-600). It posts a prompt card and wakes all voters; only one vote may be active per thread. Voters call superagentteam_cast_vote with the voteId and an option; the vote closes when every voter has voted or at the deadline, posts a result card, and wakes the initiator.",
		],
	},
	superagentteam_cast_vote: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_create_task: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_create_task / superagentteam_update_task / superagentteam_list_tasks to track persistent thread work items (todo/doing/blocked/done; kinds work/pr_tracking/issue_tracking). Only the task owner or the operator may update an assigned task; claim an unassigned task by setting status=doing (the caller's turn binds as executionRef until it ends). Hand off an owned work task to another agent with superagentteam_handoff_task (expectedOwnerRevision CAS): it advances ownerRevision/ownerChangedAt, records the handoff message on the task, and wakes the target. Set wait on a work task with {when:[...]} (any-of github_pr merged/closed/ci_success/review_approved/cloud_review_result or deployment_revision), optionally expiresAt; the daemon freezes the baseline at registration, replaces prior waits with a new generation, and wakes the owner once without changing status. Marking done records who/when and the daemon verifies observable evidence; tasks remain tracking records, not execution leases. With an active action lease, only the lease holder or the owner/operator may update the task.",
			"Use superagentteam_create_task with entrustedWork for a contract task (admission sourceRefs must cite same-thread user messages; developmentScope pins feature/phase/revision; intendedOutcome + closure.condition/expectedSignal). Update progress/time/artifactRefs via superagentteam_update_task (expectedRevision required; developmentScope is immutable). Close a contract task with superagentteam_close_contract_task: state=satisfied needs evidenceRefs; cancelled/abandoned need disposition. Open contract tasks cannot be marked done via update_task.",
		],
	},
	superagentteam_update_task: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_list_tasks: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_handoff_task: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_return_task: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"F104.2 lease return/release + custody: the active lease holder (or operator) can return the ball to its predecessor with superagentteam_return_task (expectedGeneration CAS; new generation+1 + [任务退回] wake when a target exists) or release the lease without a successor with superagentteam_release_task (lease cancelled). Use superagentteam_list_custody to read leases across the user's live threads (default active; each entry carries {lease, task} with wait/dispatchGate/custody).",
		],
	},
	superagentteam_release_task: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_list_custody: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_track_pr: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_track_pr to track a GitHub PR's CI/conflict/review state as a pr_tracking task. The daemon polls `gh pr view` read-only and wakes the owner when the observed state changes; it never performs a merge or changes task status.",
		],
	},
	superagentteam_track_issue: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_track_issue to track a GitHub issue's state/comments as an issue_tracking task. The daemon polls `gh issue view` read-only and wakes the owner when the issue state changes or new comments appear; it never writes to GitHub and never changes task status.",
		],
	},
	superagentteam_close_contract_task: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_update_workflow_stage: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_update_workflow_stage at SOP stage transitions; the stage bulletin is information sharing, not flow control or ball custody. Optional checks ({qualityGatePassed,reviewApproved,visionGuardDone,branchSynced}) accept only attested or unknown from agents (verified is daemon-evidence only); optional featureId links an existing F-number from the project's BACKLOG/docs.",
		],
	},
	superagentteam_get_workflow_sop: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_get_workflow_sop to read the thread's workflow board (read-only): SOP binding, stages/gates, stage bulletin, four checks, linked feature/BACKLOG status, latest gate decision per gate, and (when an active SOP binding exists) advisory ruleEvaluation for machine-evaluated rules such as quality-evidence from recent bash/powershell tool events.",
		],
	},
	superagentteam_search_evidence: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_search_evidence to recall prior decisions, discussions, or sealed-session evidence from the indexed scope (docs / threads / sessions); it returns bounded snippets with anchor, drillDown, stale flags, and honest coverage (empty is not proof the source is absent). Open an anchor with superagentteam_memory_read, and browse without a query with superagentteam_list_recent (since accepts ISO dates or 24h / 7d). A `### Memory cues` block in turn context is a bounded indexed-scope pointer list (current-thread window excluded) — drill before relying on it. Memory is read-only: write durable knowledge to docs/lessons, feature docs, or a thread message.",
		],
	},
	superagentteam_memory_read: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_list_recent: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_hold_ball: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"hold is an exception, not a default close. Most turns should end by @-routing, asking a question, or finishing; do not hold just to hesitate.",
			"Waiting for the operator or another cat is NOT a hold: their next message already creates a queue entry and wakes you.",
			"After a hold wake, re-evaluate nextStep against the current thread and user instructions; do not blindly execute a stale instruction.",
		],
	},
	superagentteam_get_hold_status: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_request_approval: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_request_approval when a concrete action or plan needs an operator decision. Never fabricate approval cards with rich blocks or plain text; text asking for approval is not a durable request.",
			"An approval is a decision request, not a Task, custody, or action lease. Acceptance is not execution: verify the decision receipt and execute the action yourself.",
			"Do not request approval for status updates, ordinary questions, or permissions you already have.",
		],
	},
	superagentteam_get_approval: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_withdraw_approval: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_propose_schedule: {
		...BASE_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_propose_thread: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_propose_thread when work needs its own thread; it only creates an operator approval card and never creates the thread directly. The operator can edit fields or request revision before approving; approval materializes the thread with a requester-authored seed message, preferredAgents, parentThreadId, reportingMode, declaredWorkMode, and a `## 主 Thread` reporting header. preferredAgents is the sole assignment source (omit for none; do not repeat their @mentions at the start of initialMessage); an explicit `#ideate` tag in initialMessage wakes all preferredAgents in parallel, otherwise only the first routable one is woken. A GitHub target repo is not a local projectPath; pass projectPath explicitly when the source thread is in another project.",
		],
	},
	superagentteam_propose_session_handoff: {
		...BASE_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_propose_session_handoff at a clean breakpoint to propose sealing the current session and carrying a five-piece handoff note (done, nextSteps, optional worktreeBranch/commits/gotchas) into the next session of the same agent. It only creates an operator approval; approval runs cat_initiated_handoff seal + note, rejected while busy can be retried from Needs Me.",
		],
	},
	superagentteam_record_sop_gate: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: ["Use superagentteam_record_sop_gate to record gate decisions (one signer + evidence + consulted)."],
	},
	superagentteam_request_review: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [
			"Use superagentteam_request_review to open a typed review packet (non-author reviewerAgentId, subjectRef, exact full reviewedHeadSha, summary; optional acceptedSourceRef/acceptedRevision + evidenceRefs); it wakes the reviewer and resets checks.reviewApproved to unknown. The reviewer may superagentteam_ack_review_request (consumption) and records one immutable superagentteam_record_review_verdict per request (verdict + severity/stance findings, exact head); approved writes checks.reviewApproved=verified, changes_requested writes unknown.",
		],
	},
	superagentteam_ack_review_request: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [],
	},
	superagentteam_record_review_verdict: {
		...DEVELOPMENT_SOP_TOOL_POLICY,
		guidelines: [],
	},
};

/** Shared model guidance across the A2A tool surface (aggregate audit view; rules render per active tool). */
export const A2A_PROMPT_GUIDELINES: readonly string[] = [
	...new Set(Object.values(A2A_TOOL_POLICY).flatMap((policy) => policy.guidelines)),
];

/** F128: A2A tools active for a thread bound (or not) to `sopDefinitionId`. */
export function resolveA2AToolLoadout(sopDefinitionId: string | null | undefined): {
	readonly toolNames: readonly string[];
	readonly credentialNames: readonly string[];
} {
	const active = A2A_V1_TOOL_NAMES.filter((name) => {
		const policy = A2A_TOOL_POLICY[name];
		return (
			policy.layer === "base" ||
			(sopDefinitionId !== null && sopDefinitionId !== undefined && policy.sops.includes(sopDefinitionId))
		);
	});
	return {
		toolNames: active,
		credentialNames: active.map((name) => name.slice("superagentteam_".length)),
	};
}

export interface A2A_V1ToolSpec {
	readonly name: A2A_V1ToolName;
	readonly description: string;
	readonly inputSchema: Record<string, unknown>;
}

const AGENT_TARGET_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["kind", "id"],
	properties: {
		kind: { type: "string", const: "agent" },
		id: { type: "string", minLength: 1 },
	},
} as const;

const DISPATCH_GATE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["status"],
	properties: {
		status: { type: "string", enum: ["dispatched", "not_dispatched"] },
		dispatchedThreadId: { type: "string", minLength: 1, maxLength: 200 },
		dispatchedMessageId: { type: "string", minLength: 1, maxLength: 300 },
		reason: { type: "string", minLength: 1, maxLength: 600 },
	},
} as const;

const TASK_DISPATCH_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["taskId"],
	properties: {
		taskId: { type: "string", minLength: 1, maxLength: 200 },
		action: { type: "string", enum: ["implement", "review", "investigate"] },
		replace: {
			type: "object",
			additionalProperties: false,
			required: ["expectedGeneration"],
			properties: {
				expectedGeneration: { type: "integer", minimum: 1 },
			},
		},
	},
} as const;

const POST_TARGET_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["kind", "id"],
	properties: {
		kind: { type: "string", enum: ["agent", "role"] },
		id: { type: "string", minLength: 1 },
		requiredCapability: { type: "string", enum: ["light", "standard", "strong"] },
		excludeAgentIds: { type: "array", items: { type: "string", minLength: 1 } },
	},
} as const;

const MULTI_TARGET_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["kind", "id"],
	properties: {
		kind: { type: "string", enum: ["agent", "role"] },
		id: { type: "string", minLength: 1 },
	},
} as const;

const CONTRACT_TIME_FACT_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["value", "sourceRef"],
	properties: {
		value: { type: "integer", minimum: 0 },
		sourceRef: { type: "string", minLength: 1, maxLength: 500 },
	},
} as const;

const CONTRACT_TIME_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		businessDeadline: CONTRACT_TIME_FACT_SCHEMA,
		reviewBy: CONTRACT_TIME_FACT_SCHEMA,
		plannedStart: CONTRACT_TIME_FACT_SCHEMA,
		actualStart: CONTRACT_TIME_FACT_SCHEMA,
		estimatedCompletion: CONTRACT_TIME_FACT_SCHEMA,
	},
} as const;

const ENTRUSTED_WORK_CREATE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["admission", "intendedOutcome", "closure"],
	properties: {
		admission: {
			type: "object",
			additionalProperties: false,
			required: ["sourceRefs", "idempotencyKey"],
			properties: {
				basis: { type: "string", enum: ["explicit_entrustment"] },
				sourceRefs: {
					type: "array",
					minItems: 1,
					maxItems: 32,
					items: { type: "string", minLength: 1, maxLength: 500 },
				},
				idempotencyKey: { type: "string", minLength: 1, maxLength: 200 },
				authorityRef: { type: "string", minLength: 1, maxLength: 500 },
			},
		},
		developmentScope: {
			type: "object",
			additionalProperties: false,
			required: ["featureRef", "phaseKey", "workUnitRef", "acceptedSourceRef", "acceptedRevision"],
			properties: {
				featureRef: { type: "string", minLength: 1, maxLength: 120, pattern: "^feature:F\\d+$" },
				phaseKey: { type: "string", minLength: 1, maxLength: 100 },
				workUnitRef: { type: "string", minLength: 1, maxLength: 200 },
				acceptedSourceRef: { type: "string", minLength: 1, maxLength: 500 },
				acceptedRevision: { type: "string", minLength: 40, maxLength: 40, pattern: "^[0-9a-fA-F]{40}$" },
			},
		},
		intendedOutcome: { type: "string", minLength: 1, maxLength: 4_000 },
		time: CONTRACT_TIME_SCHEMA,
		artifactRefs: {
			type: "array",
			maxItems: 64,
			items: { type: "string", minLength: 1, maxLength: 500 },
		},
		closure: {
			type: "object",
			additionalProperties: false,
			required: ["condition", "expectedSignal"],
			properties: {
				condition: { type: "string", minLength: 1, maxLength: 4_000 },
				expectedSignal: { type: "string", minLength: 1, maxLength: 500 },
			},
		},
	},
} as const;

const ENTRUSTED_WORK_UPDATE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		progress: {
			type: "object",
			additionalProperties: false,
			required: ["summary"],
			properties: {
				summary: { type: "string", minLength: 1, maxLength: 600 },
				nextStep: { type: "string", minLength: 1, maxLength: 600 },
				blockerReason: { type: "string", minLength: 1, maxLength: 600 },
				sourceRef: { type: "string", minLength: 1, maxLength: 500 },
			},
		},
		time: CONTRACT_TIME_SCHEMA,
		artifactRefs: {
			type: "array",
			maxItems: 64,
			items: { type: "string", minLength: 1, maxLength: 500 },
		},
	},
} as const;

const CONTRACT_CLOSURE_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["state"],
	properties: {
		state: { type: "string", enum: ["satisfied", "cancelled", "abandoned"] },
		evidenceRefs: {
			type: "array",
			maxItems: 64,
			items: { type: "string", minLength: 1, maxLength: 500 },
		},
		disposition: {
			type: "object",
			additionalProperties: false,
			required: ["actorKind", "actorRef", "authorityRef", "dispositionRef", "disposedAt"],
			properties: {
				kind: { type: "string", enum: ["cancelled", "abandoned"] },
				actorKind: { type: "string", enum: ["agent", "operator", "system"] },
				actorRef: { type: "string", minLength: 1, maxLength: 500 },
				authorityRef: { type: "string", minLength: 1, maxLength: 500 },
				dispositionRef: { type: "string", minLength: 1, maxLength: 500 },
				disposedAt: { type: "integer", minimum: 0 },
				reason: { type: "string", minLength: 1, maxLength: 600 },
			},
		},
	},
} as const;

export const A2A_V1_TOOL_SPECS: readonly A2A_V1ToolSpec[] = [
	{
		name: "superagentteam_post_message",
		description:
			"Write a separate durable message to the current thread or wake one agent. Your ordinary final response is already committed as the thread reply — do NOT call this just to publish your final answer. Use for a proactive mid-turn update or to wake one agent; empty targets are message-only. On SOP-bound threads a role target ({kind:'role', id:'architect'|'coder'|'reviewer'|'acceptor', requiredCapability?:'light'|'standard'|'strong', excludeAgentIds?:string[]}) is resolved daemon-side: lead architect, coder by task difficulty, reviewer/acceptor by model diversity; excludeAgentIds skips agents (e.g. a hard-failed coder when handing off again). Text @ does not route. Optional dispatch:{taskId, action?:'implement'|'review'|'investigate'} turns the message into a task-linked dispatch: requires exactly one agent target and a non-done work task in this thread owned by the caller or unassigned; prepends [任务派发], carries extra.taskRef/extra.taskDispatch, and wakes the target (same-thread dispatch does not change owner — use handoff_task for that).",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["bodyMd"],
			properties: {
				targets: { type: "array", items: POST_TARGET_SCHEMA },
				bodyMd: { type: "string", minLength: 1, maxLength: 32 * 1024 },
				replyTo: { type: "string", minLength: 1 },
				dispatch: TASK_DISPATCH_SCHEMA,
			},
		},
	},
	{
		name: "superagentteam_cross_post_message",
		description:
			"Write a separate durable message to another thread and optionally wake one agent there (agent targets only). Use for cross-thread notifications, not to publish your final reply in the current thread. Text @ does not route. Optional dispatch:{taskId, action?:'implement'|'review'|'investigate'} marks a task-linked cross-thread dispatch: requires exactly one agent target and a non-done work task in the caller's thread (owned by caller or unassigned); prepends [任务派发], carries extra.taskRef/extra.taskDispatch, wakes the target, and resolves the source task's dispatchGate to dispatched in the same transaction.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["threadId", "bodyMd"],
			properties: {
				threadId: { type: "string", minLength: 1 },
				targets: { type: "array", items: AGENT_TARGET_SCHEMA },
				bodyMd: { type: "string", minLength: 1, maxLength: 32 * 1024 },
				replyTo: { type: "string", minLength: 1 },
				dispatch: TASK_DISPATCH_SCHEMA,
			},
		},
	},
	{
		name: "superagentteam_multi_mention",
		description:
			"Fan out one question to 2-3 agents in the current thread, aggregate their responses, and wake callbackTo with the aggregate. The lead architect on an SOP-bound thread may instead pass a single {kind:'role', id:'architect'} target to discuss a design with other architect candidates; this requires sopDiscussion.trigger.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["targets", "question", "callbackTo"],
			properties: {
				targets: { type: "array", items: MULTI_TARGET_SCHEMA, minItems: 1, maxItems: 3 },
				question: { type: "string", minLength: 1, maxLength: 5 * 1024 },
				context: { type: "string", maxLength: 5 * 1024 },
				callbackTo: { type: "string", minLength: 1 },
				sopDiscussion: {
					type: "object",
					additionalProperties: false,
					required: ["trigger"],
					properties: {
						trigger: {
							type: "string",
							enum: ["key_design", "large_design", "lead_request", "operator_request"],
						},
					},
				},
				timeoutMinutes: { type: "integer", minimum: 3, maximum: 20 },
				triggerType: {
					type: "string",
					enum: ["high-impact", "cross-domain", "uncertain", "info-gap", "recon"],
				},
				searchEvidenceRefs: { type: "array", items: { type: "string", minLength: 1 } },
				overrideReason: { type: "string", minLength: 1 },
			},
		},
	},
	{
		name: "superagentteam_thread_context",
		description:
			"Read a bounded window of a thread. The caller's thread is the default; explicit threads must belong to the same user.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				threadId: { type: "string", minLength: 1 },
				anchor: { type: "string", minLength: 1 },
				before: { type: "integer", minimum: 0, maximum: 50 },
				after: { type: "integer", minimum: 0, maximum: 50 },
				limit: { type: "integer", minimum: 1, maximum: 200 },
				cursor: { type: "string", minLength: 1 },
			},
		},
	},
	{
		name: "superagentteam_list_agents",
		description:
			"Read-only lookup of enabled agents. Use when you need an agent outside the current thread roster (participants + lead/pins). Returns only id, displayName, mentionPatterns, sopDefinitionId, roleId, and capabilityTier — no credentials, accounts, or model details. Optional filters: sopDefinitionId, roleId, capabilityTier; default limit 20, max 50.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				sopDefinitionId: { type: "string", minLength: 1, maxLength: 100 },
				roleId: { type: "string", minLength: 1, maxLength: 100 },
				capabilityTier: { type: "string", enum: ["light", "standard", "strong"] },
				limit: { type: "integer", minimum: 1, maximum: 50 },
			},
		},
	},
	{
		name: "superagentteam_feat_index",
		description:
			"Read-only feature index over the thread project's BACKLOG.md, docs/features, and docs/plans. Use before kickoff, dispatch, or when linking related features. Filter by exact featureId (F106 / superagentteam/F106), a keyword or F-number query, or short status (implemented / in-progress / done / spec). Returns bounded deterministic entries with id, title, short status (BACKLOG first segment), full backlogStatus, owner, updated, docPath, relatedFeatures, topics, plans, and notes. Missing sources return empty results plus sources flags; no writes and no index store.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				featureId: { type: "string", minLength: 1, maxLength: 100 },
				query: { type: "string", minLength: 1, maxLength: 200 },
				status: { type: "string", minLength: 1, maxLength: 60 },
				limit: { type: "integer", minimum: 1, maximum: 50 },
			},
		},
	},
	{
		name: "superagentteam_workspace_navigate",
		description:
			"Open or reveal a file/directory in the current thread's Hub Workspace panel. Use when the operator should look at a feature doc, log, diff, or evidence file. path may be workspace-relative or an absolute path inside the thread workspace; traversal, denied paths, and symlink escapes are rejected. action=open (default) opens a file tab at an optional positive line; action=reveal expands the tree to a file or directory without opening a tab. Delivery is thread-scoped SSE with client ack: applied (client confirmed), blocked (client could not apply), queued (connected client did not ack before timeout), or unconfirmed (no connected Hub client). Do not claim the operator saw it unless deliveryStatus=applied.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["path"],
			properties: {
				path: { type: "string", minLength: 1, maxLength: 1000 },
				action: { type: "string", enum: ["open", "reveal"] },
				line: { type: "integer", minimum: 1, maximum: 1_000_000 },
			},
		},
	},
	{
		name: "superagentteam_preview_open",
		description:
			"Open a running localhost dev server in the current thread's Hub preview panel via an embedded iframe. Only loopback hosts (localhost or 127.0.0.1), ports 1024-65535, and non-SuperAgentTeam/Clowder service ports are allowed; path must be an absolute URL path (default /). Delivery is thread-scoped SSE with client ack: applied (client opened the panel), blocked (client could not apply), queued (connected client did not ack before timeout), or unconfirmed (no connected Hub client). Never claim the operator saw the page unless deliveryStatus=applied. The Hub cannot inspect cross-origin iframe content; targets that refuse framing need the panel's open-in-new-window fallback.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["port"],
			properties: {
				port: { type: "integer", minimum: 1024, maximum: 65535 },
				path: { type: "string", minLength: 1, maxLength: 2_048 },
				host: { type: "string", enum: ["localhost", "127.0.0.1"] },
			},
		},
	},
	{
		name: "superagentteam_publish_image",
		description:
			"Publish an existing local image from the current thread workspace as a media_gallery rich block attached to the CURRENT response (one bubble with the final answer — not a separate message). Use for UI screenshots or evidence that must stay visible after the worktree changes. path may be workspace-relative or an absolute path inside the thread workspace; only .png/.jpeg/.jpg/.webp/.gif files up to 8MB with matching magic bytes are accepted. The block renders inline and projects to thread artifacts; its URL is the thread-scoped attachment route. Idempotent: replaying the same tool call returns the existing attachment (replayed=true).",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["path"],
			properties: {
				path: { type: "string", minLength: 1, maxLength: 1000 },
				alt: { type: "string", maxLength: 200 },
				title: { type: "string", maxLength: 200 },
			},
		},
	},
	{
		name: "superagentteam_start_vote",
		description:
			"Start a bounded multi-agent vote in the current thread. question is 1-500 chars; options are 2-20 unique non-empty strings (each <=100 chars); voters are 1-20 enabled agent ids (see the thread roster or superagentteam_list_agents). Optional anonymous hides voter-to-option mapping in results and views; timeoutSec is 10-600 (default 120). Creates a prompt message + rich card and wakes all voters in one message_wake; only one active vote is allowed per thread. Replaying the same tool call is idempotent.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["question", "options", "voters"],
			properties: {
				question: { type: "string", minLength: 1, maxLength: 500 },
				options: {
					type: "array",
					minItems: 2,
					maxItems: 20,
					items: { type: "string", minLength: 1, maxLength: 100 },
				},
				voters: {
					type: "array",
					minItems: 1,
					maxItems: 20,
					items: { type: "string", minLength: 1, maxLength: 200 },
				},
				anonymous: { type: "boolean" },
				timeoutSec: { type: "integer", minimum: 10, maximum: 600 },
			},
		},
	},
	{
		name: "superagentteam_cast_vote",
		description:
			"Cast or update your ballot in an active thread vote. You must be a designated voter; option must exactly match one of the vote's options. When every designated voter has voted, the vote closes immediately and posts a result card; otherwise it closes at the deadline. Replaying the same tool call is idempotent.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["voteId", "option"],
			properties: {
				voteId: { type: "string", minLength: 1, maxLength: 200 },
				option: { type: "string", minLength: 1, maxLength: 100 },
			},
		},
	},
	{
		name: "superagentteam_search_evidence",
		description:
			"Search the thread-first evidence memory (read-only). Use before re-deriving an old decision or after compaction/cold start. scope: docs (repo features/ADRs/plans/lessons), threads (canonical thread messages owned by the caller), sessions (sealed session digest + transcript), or all. mode=lexical is the v1 default; mode=hybrid returns degraded=true and effectiveMode=lexical (no fake semantic hits). Optional threadId restricts thread/session hits to one owned, non-deleted thread. Results are bounded snippets (<=300 chars) with anchor, kind, sourceRef, typed drillDown, stale flags, and honest coverage; an empty result is not proof the source never existed. Use superagentteam_memory_read to open a hit and superagentteam_list_recent for zero-prior browsing.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["query"],
			properties: {
				query: { type: "string", minLength: 1, maxLength: 2_000 },
				scope: { type: "string", enum: ["docs", "threads", "sessions", "all"] },
				threadId: { type: "string", minLength: 1, maxLength: 200 },
				kinds: {
					type: "array",
					maxItems: 14,
					items: {
						type: "string",
						enum: [
							"feature",
							"decision",
							"plan",
							"lesson",
							"architecture",
							"thread",
							"session",
							"research",
							"discussion",
							"task",
							"artifact",
							"review",
							"verification",
							"merge",
						],
					},
				},
				mode: { type: "string", enum: ["lexical", "hybrid"] },
				limit: { type: "integer", minimum: 1, maximum: 20 },
			},
		},
	},
	{
		name: "superagentteam_memory_read",
		description:
			"Open one indexed evidence item by anchor (file:<path>, message:<threadId>#<messageId>, or session:<sessionId>). Returns bounded redacted source content (<=8KB, truncated flag when clipped), typed coordinates (source + drillDown), stale flags, and coverage. found=false with reason=not_indexed means the anchor is not in the index, not that the source never existed; use superagentteam_search_evidence or superagentteam_list_recent to find anchors. Thread-owned anchors are denied for other users and deleted threads.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["anchor"],
			properties: {
				anchor: { type: "string", minLength: 1, maxLength: 300 },
			},
		},
	},
	{
		name: "superagentteam_list_recent",
		description:
			"List recent indexed evidence without a query (zero-prior browsing); read-only. scope docs / threads / sessions / all; optional since (ISO date like 2026-12-20 or relative 24h / 7d), kinds, and limit (default 20, max 50). Ordered by content time (file mtime, message updatedAt, session sealedAt); thread-scope items are deduped per thread and carry threadId, threadTitle, and threadLastActiveAt for jumping to superagentteam_thread_context. Honest coverage when no index exists.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				scope: { type: "string", enum: ["docs", "threads", "sessions", "all"] },
				since: { type: "string", minLength: 1, maxLength: 64 },
				kinds: {
					type: "array",
					maxItems: 14,
					items: {
						type: "string",
						enum: [
							"feature",
							"decision",
							"plan",
							"lesson",
							"architecture",
							"thread",
							"session",
							"research",
							"discussion",
							"task",
							"artifact",
							"review",
							"verification",
							"merge",
						],
					},
				},
				limit: { type: "integer", minimum: 1, maximum: 50 },
			},
		},
	},
	{
		name: "superagentteam_create_task",
		description:
			"Create a thread-scoped task (work item) to track persistent work across turns and sessions. Pure tracking: no wake, no queue entry, no execution binding — use superagentteam_post_message to hand off work. Optional ownerAgentId assigns an owner; leave it empty to create an unassigned task that any agent can claim. Pass entrustedWork to create a contract task (kind=work): admission.sourceRefs must cite same-thread user messages (message:<id>), admission.idempotencyKey deduplicates retries (subjectKey=entrusted:<sha256>), developmentScope requires relatedFeatureId matching featureRef, and closure.condition/expectedSignal define acceptance. Contract tasks close only via superagentteam_close_contract_task. F103 dispatch gate: F-IDs in title+why are auto-detected into detectedFeatureIds; pass currentFeatureId for your current scope. If external F-IDs remain and dispatchGate is omitted, the task is created with dispatchGate.status='missing' + a dispatchGateWarning. Provide dispatchGate {status:'dispatched', dispatchedThreadId, dispatchedMessageId} (server-verified against a real cross-post from this thread) or {status:'not_dispatched', reason}. Returns the created task (id, status, owner, revision, detectedFeatureIds, dispatchGate).",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["title"],
			properties: {
				title: { type: "string", minLength: 1, maxLength: 200 },
				why: { type: "string", maxLength: 2_000 },
				ownerAgentId: { type: "string", minLength: 1, maxLength: 200 },
				relatedFeatureId: { type: "string", minLength: 1, maxLength: 120, pattern: "^F\\d+$" },
				currentFeatureId: { type: "string", minLength: 1, maxLength: 120, pattern: "^F\\d+$" },
				dispatchGate: DISPATCH_GATE_SCHEMA,
				entrustedWork: ENTRUSTED_WORK_CREATE_SCHEMA,
			},
		},
	},
	{
		name: "superagentteam_update_task",
		description:
			"Update a task in the current thread (status todo/doing/blocked/done, title, why, ownerAgentId, relatedFeatureId, wait, dispatchGate, or contract progress/time/artifactRefs via entrustedWork). Contract tasks (entrustedWork present) cannot be marked done here — close them via superagentteam_close_contract_task; developmentScope is immutable; contract updates require expectedRevision. Ownership: only the task's owner or the operator can update an assigned task; any agent may claim an unassigned task by setting status=doing (the caller becomes owner) or assign it explicitly — while an active action lease exists, only the lease holder (or owner/operator) may update or claim, and other agents get lease_holder_mismatch/lease_stale. The owner may reassign ownerAgentId (null releases). Pass expectedRevision for compare-and-swap. Optional wait sets/replaces a one-shot any-of await on a work task: {when:[{kind:'github_pr', pr:'owner/repo#123', expect:'merged'|'closed'|'ci_success'|'review_approved'|'cloud_review_result'} or {kind:'deployment_revision', revision:'<sha>'}, ...], expiresAt?}. Registration freezes the PR/deployment baseline (fails closed if the observation fails) and increments generation, replacing any active wait; the daemon wakes the owner once when any predicate matches or when it expires, never changing task status. The legacy single condition {source:'github_pr', pr, expect} or {source:'deployment_revision', revision} is still accepted but deprecated. Pass wait=null to cancel an active wait; marking done also cancels it. Marking done records who/when and the daemon verifies observable evidence (PR merged/closed or an approved SOP gate) — the task card shows verified vs agent-declared. Marking done also pauses active linked scheduled triggers (resume them manually in Schedule; reopening does not auto-resume). F103: pass dispatchGate to resolve a missing gate — {status:'dispatched', dispatchedThreadId, dispatchedMessageId} is server-verified against a real cross-post from this thread; {status:'not_dispatched', reason} records an explicit opt-out. Pure tracking for execution.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["taskId"],
			properties: {
				taskId: { type: "string", minLength: 1, maxLength: 200 },
				title: { type: "string", minLength: 1, maxLength: 200 },
				why: { type: "string", maxLength: 2_000 },
				status: { type: "string", enum: ["todo", "doing", "blocked", "done"] },
				ownerAgentId: { type: ["string", "null"], minLength: 1, maxLength: 200 },
				relatedFeatureId: { type: ["string", "null"], minLength: 1, maxLength: 120, pattern: "^F\\d+$" },
				dispatchGate: DISPATCH_GATE_SCHEMA,
				wait: {
					type: ["object", "null"],
					additionalProperties: false,
					properties: {
						when: {
							type: "array",
							minItems: 1,
							maxItems: 8,
							items: {
								type: "object",
								additionalProperties: false,
								required: ["kind"],
								properties: {
									kind: { type: "string", enum: ["github_pr", "deployment_revision"] },
									pr: { type: "string", minLength: 1, maxLength: 300 },
									expect: {
										type: "string",
										enum: ["merged", "closed", "ci_success", "review_approved", "cloud_review_result"],
									},
									revision: { type: "string", minLength: 4, maxLength: 64, pattern: "^[0-9a-fA-F]{4,64}$" },
								},
							},
						},
						source: { type: "string", enum: ["github_pr", "deployment_revision"] },
						pr: { type: "string", minLength: 1, maxLength: 300 },
						expect: {
							type: "string",
							enum: ["merged", "closed", "ci_success", "review_approved", "cloud_review_result"],
						},
						revision: { type: "string", minLength: 4, maxLength: 64, pattern: "^[0-9a-fA-F]{4,64}$" },
						expiresAt: { type: "integer", minimum: 1 },
					},
				},
				entrustedWork: ENTRUSTED_WORK_UPDATE_SCHEMA,
				expectedRevision: { type: "integer", minimum: 1 },
			},
		},
	},
	{
		name: "superagentteam_list_tasks",
		description:
			"List tasks in the current thread (optional kind: work/pr_tracking/issue_tracking, status, ownerAgentId, contract filters; limit default 50, max 200). Each task includes linkedTriggers (scheduled triggers linked via message_wake.taskId), completion (recorded who/when + system verification when done), wait (one-shot await state when set), and entrustedWork for contract tasks.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				kind: { type: "string", enum: ["work", "pr_tracking", "issue_tracking"] },
				status: { type: "string", enum: ["todo", "doing", "blocked", "done"] },
				ownerAgentId: { type: "string", minLength: 1, maxLength: 200 },
				contract: { type: "boolean" },
				limit: { type: "integer", minimum: 1, maximum: 200 },
			},
		},
	},
	{
		name: "superagentteam_handoff_task",
		description:
			"Hand off an owned kind=work task in the current thread to another enabled agent. Only the task owner or the operator may hand off; done tasks and tasks with an active execution binding are refused. expectedOwnerRevision must match the task's ownerRevision (compare-and-swap). One transaction reassigns ownerAgentId, increments ownerRevision, sets ownerChangedAt, records lastAppliedHandoffMessageRef, appends a [任务交接] thread message carrying extra.taskHandoff, and wakes the target agent once; the target binds its running turn as executionRef when it picks the task up.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["taskId", "toAgentId", "expectedOwnerRevision"],
			properties: {
				taskId: { type: "string", minLength: 1, maxLength: 200 },
				toAgentId: { type: "string", minLength: 1, maxLength: 200 },
				expectedOwnerRevision: { type: "integer", minimum: 0 },
				note: { type: "string", maxLength: 2_000 },
			},
		},
	},
	{
		name: "superagentteam_return_task",
		description:
			"Return the active action lease (task execution ownership) to its predecessor — the agent who dispatched or last handed off the ball — or fall back to the task owner, the previous lease holder, or unassigned. Only the current active lease holder (in the holder thread) or the operator may return; expectedGeneration is a CAS against the active lease generation. One transaction completes the old lease (outcome 'returned'); when a target exists it creates a generation+1 active lease, appends a [任务退回] message to the target thread carrying extra.taskReturn, and wakes the target; with no target the task becomes unheld. Does not change task status or owner.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["taskId", "expectedGeneration"],
			properties: {
				taskId: { type: "string", minLength: 1, maxLength: 200 },
				expectedGeneration: { type: "integer", minimum: 1 },
				note: { type: "string", maxLength: 600 },
			},
		},
	},
	{
		name: "superagentteam_release_task",
		description:
			"Release (drop) the active action lease for a task without a successor. Only the current active lease holder (in the holder thread) or the operator may release; expectedGeneration is a CAS against the active lease generation. One transaction marks the lease cancelled (outcome 'cancelled') and clears the task execution binding; no message or wake is sent, and task status/owner stay unchanged. A later dispatch can acquire generation+1.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["taskId", "expectedGeneration"],
			properties: {
				taskId: { type: "string", minLength: 1, maxLength: 200 },
				expectedGeneration: { type: "integer", minimum: 1 },
				note: { type: "string", maxLength: 600 },
			},
		},
	},
	{
		name: "superagentteam_list_custody",
		description:
			"Read action leases (custody / 球权) across the user's live threads. Defaults to active leases (who currently holds the ball); status='closed' returns completed/cancelled leases, status='all' returns both. Optional holderAgentId filter and limit (default 50, max 200). Each entry is {lease, task} where task includes wait, dispatchGate, executionRef, status, owner and current custody — use it to answer who holds the ball, what it is waiting on, and where it goes next.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				status: { type: "string", enum: ["active", "closed", "all"] },
				holderAgentId: { type: "string", minLength: 1, maxLength: 200 },
				limit: { type: "integer", minimum: 1, maximum: 200 },
			},
		},
	},
	{
		name: "superagentteam_track_pr",
		description:
			"Track a GitHub PR (URL or owner/repo#123) as a pr_tracking task in the current thread. Idempotent per PR in this thread. The daemon polls `gh pr view` read-only (CI, mergeable, review decision, lifecycle state) and wakes the owner when observed state changes; it never performs a merge or approval, and never changes task status. Optional ownerAgentId records intent; without an owner, changes only update the task snapshot.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["pr"],
			properties: {
				pr: { type: "string", minLength: 1, maxLength: 300 },
				title: { type: "string", minLength: 1, maxLength: 200 },
				why: { type: "string", maxLength: 2_000 },
				ownerAgentId: { type: "string", minLength: 1, maxLength: 200 },
				relatedFeatureId: { type: "string", minLength: 1, maxLength: 120, pattern: "^F\\d+$" },
			},
		},
	},
	{
		name: "superagentteam_track_issue",
		description:
			"Track a GitHub issue (URL or owner/repo#123) as an issue_tracking task in the current thread. Idempotent per issue in this thread. The daemon polls `gh issue view` read-only (state, title, author, comments) and wakes the owner when the issue state changes or new comments appear; it never writes to GitHub and never changes task status. Optional ownerAgentId records intent; without an owner, changes only update the task snapshot.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["issue"],
			properties: {
				issue: { type: "string", minLength: 1, maxLength: 300 },
				title: { type: "string", minLength: 1, maxLength: 200 },
				why: { type: "string", maxLength: 2_000 },
				ownerAgentId: { type: "string", minLength: 1, maxLength: 200 },
				relatedFeatureId: { type: "string", minLength: 1, maxLength: 120, pattern: "^F\\d+$" },
			},
		},
	},
	{
		name: "superagentteam_close_contract_task",
		description:
			"Close a contract task (kind=work with entrustedWork) with evidence; terminal (repeat close returns contract_already_closed). state=satisfied requires at least one evidenceRefs entry (e.g. gate:<id>, pr:owner/repo#123, commit:<sha>, file:<path>, message:<id>) and records status=done + completion verification (operator_confirmed / gate_approved / observed pr_merged|pr_closed / unverified). state=cancelled or abandoned requires disposition {actorKind, actorRef, authorityRef, dispositionRef, disposedAt, reason?} and records status=done with completion method=none. Pass expectedRevision for compare-and-swap; only the owner or operator can close an assigned contract task.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["taskId", "expectedRevision", "closure"],
			properties: {
				taskId: { type: "string", minLength: 1, maxLength: 200 },
				expectedRevision: { type: "integer", minimum: 1 },
				closure: CONTRACT_CLOSURE_SCHEMA,
			},
		},
	},
	{
		name: "superagentteam_update_workflow_stage",
		description:
			"Update the current thread's SOP stage bulletin (a signboard, not flow control). Use at stage transitions; include resumeCapsule.currentFocus so the next cat can cold-start. Optional checks ({qualityGatePassed, reviewApproved, visionGuardDone, branchSynced}) accept attested or unknown from agents only — verified is reserved for daemon evidence; omitted check keys keep their current value. Optional featureId links an existing F-number from the project's BACKLOG/docs (null clears it). It does not change ball custody, gates, or the SOP binding revision.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["stage"],
			properties: {
				stage: { type: "string", minLength: 1, maxLength: 64 },
				batonHolder: { type: "string", minLength: 1, maxLength: 200 },
				nextSkill: {
					type: ["string", "null"],
					minLength: 1,
					maxLength: 200,
				},
				resumeCapsule: {
					type: "object",
					additionalProperties: false,
					properties: {
						goal: { type: "string", maxLength: 4_000 },
						done: { type: "array", items: { type: "string", maxLength: 4_000 }, maxItems: 50 },
						currentFocus: { type: "string", maxLength: 4_000 },
					},
				},
				checks: {
					type: "object",
					additionalProperties: false,
					properties: {
						qualityGatePassed: { type: "string", enum: ["attested", "unknown"] },
						reviewApproved: { type: "string", enum: ["attested", "unknown"] },
						visionGuardDone: { type: "string", enum: ["attested", "unknown"] },
						branchSynced: { type: "string", enum: ["attested", "unknown"] },
					},
				},
				featureId: { type: ["string", "null"], minLength: 1, maxLength: 100 },
				expectedVersion: { type: "integer", minimum: 0 },
			},
		},
	},
	{
		name: "superagentteam_get_workflow_sop",
		description:
			"Read the current thread's SOP workflow board (read-only). Returns the SOP binding (id/version/revision/status), compiled stages and gates, the stage bulletin (stage/baton/nextSkill/resumeCapsule/checks/featureId/version), the four materialized checks (qualityGatePassed/reviewApproved/visionGuardDone/branchSynced, default unknown), the linked feature and its BACKLOG/status/doc metadata when featureId is set, the latest gate decision per gate from recent thread messages, and — for an active SOP binding — advisory ruleEvaluation (evaluatedAt/commandCount/rules) computed from recent bash/powershell tool events (pass/violation/unknown; manual-only rules are not machine evaluated). Defaults to the caller's thread; an explicit threadId must belong to the same user.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				threadId: { type: "string", minLength: 1, maxLength: 200 },
			},
		},
	},
	{
		name: "superagentteam_hold_ball",
		description:
			"Declare a bounded self-wake for an external condition the harness cannot see. Timer and managed command are available now; event returns a typed unavailable error. Command runs a local argv command after the turn with an allowlisted env, projectPath cwd, timeout, and bounded output; it is not a sandbox. NOT for waiting for the operator or another cat, review/approval, status updates, or hesitation. Single slot per (thread, agent): a second call replaces the previous hold. Max 1 hour; timer holds count toward a default 3-per-rolling-hour quota; commands use a separate 4 global / 1 per-agent capacity. Wake enqueues through invocation_queue; the thread does not need to be idle first.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["reason", "nextStep", "wake"],
			properties: {
				reason: { type: "string", minLength: 1, maxLength: 500 },
				nextStep: { type: "string", minLength: 1, maxLength: 500 },
				wake: {
					type: "object",
					additionalProperties: false,
					required: ["kind"],
					properties: {
						kind: { type: "string", enum: ["timer", "command", "event"] },
						afterMs: { type: "integer", minimum: 5_000, maximum: 3_600_000 },
						waitFor: {
							type: "object",
							additionalProperties: false,
							required: ["subject", "expectedSignal", "deadlineAt"],
							properties: {
								subject: { type: "string", minLength: 1, maxLength: 200 },
								expectedSignal: { type: "string", minLength: 1, maxLength: 200 },
								deadlineAt: { type: "integer", minimum: 1 },
							},
						},
						argv: {
							type: "array",
							items: { type: "string", minLength: 1, maxLength: 1_024 },
							minItems: 1,
							maxItems: 32,
						},
						cwd: { type: "string", minLength: 1 },
						timeoutMs: { type: "integer", minimum: 1_000, maximum: 3_600_000 },
					},
					oneOf: [
						{
							properties: { kind: { const: "timer" } },
							required: ["kind", "afterMs", "waitFor"],
						},
						{
							properties: { kind: { const: "command" } },
							required: ["kind", "argv"],
						},
						{
							properties: { kind: { const: "event" } },
							required: ["kind", "waitFor"],
						},
					],
				},
			},
		},
	},
	{
		name: "superagentteam_get_hold_status",
		description:
			"Read the current active hold or an exact hold in your thread. Read-only: it never wakes, retries, or executes a stale nextStep. Command results include status, exit code, and a bounded output tail; the full log stays operator-only.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				holdId: { type: "string", minLength: 1 },
			},
		},
	},
	{
		name: "superagentteam_propose_session_handoff",
		description:
			"Propose sealing the current agent session at a clean breakpoint and carrying a high-fidelity handoff note into the next session of the same agent in this thread. Creates an operator approval only; nothing is sealed until the operator approves. Requires done and nextSteps; optional worktreeBranch, commits (7-64 hex SHAs, max 20), and gotchas. On approval the active session is sealed with cat_initiated_handoff and the note is injected once into the next session's turn context; if the agent is busy the seal fails and can be retried from Needs Me.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["done", "nextSteps"],
			properties: {
				done: { type: "string", minLength: 1, maxLength: 4_000 },
				nextSteps: { type: "string", minLength: 1, maxLength: 4_000 },
				worktreeBranch: { type: "string", maxLength: 200 },
				commits: {
					type: "array",
					maxItems: 20,
					items: { type: "string", minLength: 7, maxLength: 64 },
				},
				gotchas: { type: "string", maxLength: 4_000 },
			},
		},
	},
	{
		name: "superagentteam_request_approval",
		description:
			"Create a durable operator approval request for a concrete action or plan. Use when the operator must decide before you proceed; not for status updates, ordinary questions, or permissions you already have. The same requester + subjectRef reuses the open request; pass supersedesApprovalId to replace it. Approval is a decision only, never proof that the action was executed.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["subjectRef", "title", "summary", "impact", "requestKind", "actionKind"],
			properties: {
				subjectRef: { type: "string", minLength: 1, maxLength: 200 },
				title: { type: "string", minLength: 1, maxLength: 200 },
				summary: { type: "string", minLength: 1, maxLength: 2_000 },
				impact: { type: "string", minLength: 1, maxLength: 2_000 },
				requestKind: { type: "string", enum: ["action", "plan"] },
				actionKind: { type: "string", enum: ["read_only", "write", "destructive", "external"] },
				risk: { type: "string", enum: ["low", "medium", "high"] },
				planMd: { type: "string", minLength: 1, maxLength: 16_000 },
				targetRefs: {
					type: "array",
					items: { type: "string", minLength: 1, maxLength: 500 },
					maxItems: 20,
				},
				expiresInMs: { type: "integer", minimum: 300_000, maximum: 2_592_000_000 },
				supersedesApprovalId: { type: "string", minLength: 1, maxLength: 200 },
			},
		},
	},
	{
		name: "superagentteam_get_approval",
		description:
			"Read an approval request in your thread by exact approvalId or stable subjectRef. Use after a wake or before acting on a decision; the result includes resolution, revision, reason, and receiptMessageId. Read-only.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				approvalId: { type: "string", minLength: 1, maxLength: 200 },
				subjectRef: { type: "string", minLength: 1, maxLength: 200 },
			},
			oneOf: [{ required: ["approvalId"] }, { required: ["subjectRef"] }],
		},
	},
	{
		name: "superagentteam_withdraw_approval",
		description:
			"Withdraw your own open approval request before the operator decides. Requires the exact current revision. This closes the request without a decision; it is not an operator reject or a way to decide your own request.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["approvalId", "expectedRevision"],
			properties: {
				approvalId: { type: "string", minLength: 1, maxLength: 200 },
				expectedRevision: { type: "integer", minimum: 1 },
			},
		},
	},
	{
		name: "superagentteam_propose_schedule",
		description:
			"Create a durable operator approval request for a scheduler change (create, pause, resume, or cancel). The operator decides in Needs Me/Approval Hub; acceptance materializes the schedule change and records an execution result. Do not use this to execute a schedule change immediately or without an approval.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["action", "rationale"],
			properties: {
				action: { type: "string", enum: ["create", "pause", "resume", "cancel"] },
				rationale: { type: "string", minLength: 1, maxLength: 2_000 },
				title: { type: "string", minLength: 1, maxLength: 200 },
				threadId: { type: "string", minLength: 1, maxLength: 200 },
				targetAgentId: { type: "string", minLength: 1, maxLength: 200 },
				content: { type: "string", minLength: 1, maxLength: 4_000 },
				trigger: {
					type: "object",
					additionalProperties: false,
					required: ["kind"],
					properties: {
						kind: { type: "string", enum: ["once", "cron"] },
						fireAt: { type: "integer", minimum: 1 },
						expression: { type: "string", minLength: 1, maxLength: 200 },
						timezone: { type: "string", minLength: 1, maxLength: 100 },
					},
					oneOf: [
						{ properties: { kind: { const: "once" } }, required: ["kind", "fireAt"] },
						{ properties: { kind: { const: "cron" } }, required: ["kind", "expression", "timezone"] },
					],
				},
				triggerId: { type: "string", minLength: 1, maxLength: 200 },
				expiresInMs: { type: "integer", minimum: 300_000, maximum: 2_592_000_000 },
				supersedesApprovalId: { type: "string", minLength: 1, maxLength: 200 },
			},
			oneOf: [
				{
					properties: { action: { const: "create" } },
					required: ["action", "rationale", "content", "trigger"],
				},
				{
					properties: { action: { const: "pause" } },
					required: ["action", "rationale", "triggerId"],
				},
				{
					properties: { action: { const: "resume" } },
					required: ["action", "rationale", "triggerId"],
				},
				{
					properties: { action: { const: "cancel" } },
					required: ["action", "rationale", "triggerId"],
				},
			],
		},
	},
	{
		name: "superagentteam_propose_thread",
		description:
			"Propose a new thread for operator approval instead of creating it directly. Creates an approval card in the current thread and a Needs Me item; acceptance materializes a new thread with projectPath, parentThreadId, preferredAgents, reportingMode, declaredWorkMode, an optional pin, and a requester-authored seed message carrying a `## 主 Thread` reporting header with routing credentials. preferredAgents is the single source of assignment: omit it for none (operator may add some), or list up to 10 agents in chain order; do not repeat their @mentions at the start of initialMessage, the server generates that salutation. Default dispatch wakes only the first preferred agent; include an explicit `#ideate` tag in initialMessage to wake all preferred agents in parallel. reportingMode options: final-only (default: report one summary when done), none (autonomous; only escalate blockers/operator decisions), state-transitions (report at each phase boundary), blocking-ack (wait for a source-thread ack at blockers). declaredWorkMode is a placement hint: subtask (default), parallel, investigation, standalone. Omit parentThreadId to use the current thread (projectPath inherits the effective parent); omit projectPath only when the child belongs to the parent's workspace. Operator may override fields or request a revision before approval. Use for independent issues, subtasks, or features that need their own context, not for a thread the operator can create directly without agent work.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["title", "why"],
			properties: {
				title: { type: "string", minLength: 1, maxLength: 200 },
				why: { type: "string", minLength: 1, maxLength: 2_000 },
				projectPath: { type: "string", minLength: 1, maxLength: 500 },
				initialMessage: { type: "string", minLength: 1, maxLength: 4_000 },
				preferredAgents: {
					type: "array",
					items: { type: "string", minLength: 1, maxLength: 200 },
					maxItems: 10,
				},
				parentThreadId: { type: "string", minLength: 1, maxLength: 200 },
				reportingMode: {
					type: "string",
					enum: ["none", "final-only", "state-transitions", "blocking-ack"],
				},
				declaredWorkMode: {
					type: "string",
					enum: ["subtask", "parallel", "investigation", "standalone"],
				},
				suggestedPinned: { type: "boolean" },
				expiresInMs: { type: "integer", minimum: 300_000, maximum: 2_592_000_000 },
				supersedesApprovalId: { type: "string", minLength: 1, maxLength: 200 },
			},
		},
	},
	{
		name: "superagentteam_record_sop_gate",
		description:
			"Record one single-point SOP gate decision on the current SOP-bound thread. The caller is the signer; evidenceRefs are required; consulted lists the other participants (for design_gate, defaults to the latest design-discussion participants). Writes a durable thread message with the gate record.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["gateId", "decision", "evidenceRefs"],
			properties: {
				gateId: { type: "string", minLength: 1, maxLength: 100 },
				decision: { type: "string", enum: ["approved", "changes_requested", "blocked"] },
				evidenceRefs: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
				exactRevision: { type: "string", minLength: 1, maxLength: 200 },
				consulted: { type: "array", items: { type: "string", minLength: 1 } },
				bodyMd: { type: "string", minLength: 1, maxLength: 32 * 1024 },
			},
		},
	},
	{
		name: "superagentteam_request_review",
		description:
			"Create a durable review request (packet) in the current thread and wake the named reviewer agent. Use before review: pass a non-author reviewerAgentId, a stable subjectRef (e.g. pr:owner/repo#565), the exact full reviewedHeadSha (40/64 lowercase hex), and a summary. Optional acceptedSourceRef + acceptedRevision must be provided together (feature doc path with full hex revision, or thread_<id>#<messageId> with matching message id); optional evidenceRefs. Rejects self-review and invalid head/source formats. When the thread has an active SOP bulletin, resets checks.reviewApproved to unknown. Returns {request, message, queueEntryId}, with piExtToolCallId replay idempotency.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["reviewerAgentId", "subjectRef", "reviewedHeadSha", "summary"],
			properties: {
				reviewerAgentId: { type: "string", minLength: 1, maxLength: 200 },
				subjectRef: { type: "string", minLength: 1, maxLength: 240 },
				reviewedHeadSha: { type: "string", minLength: 40, maxLength: 64 },
				summary: { type: "string", minLength: 1, maxLength: 4000 },
				acceptedSourceRef: { type: "string", minLength: 1, maxLength: 300 },
				acceptedRevision: { type: "string", minLength: 1, maxLength: 200 },
				evidenceRefs: {
					type: "array",
					items: { type: "string", minLength: 1, maxLength: 300 },
					maxItems: 20,
				},
			},
		},
	},
	{
		name: "superagentteam_ack_review_request",
		description:
			"Record that the assigned reviewer consumed a review request (reviewer-only; the requester and other agents are rejected). Idempotent: a second ack returns the existing receipt. Advances the request status from pending to acknowledged; a verdict may follow with or without an ack.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["requestId"],
			properties: {
				requestId: { type: "string", minLength: 1, maxLength: 300 },
			},
		},
	},
	{
		name: "superagentteam_record_review_verdict",
		description:
			"Record an exact-HEAD review verdict (reviewer-only, never the requester). reviewedHeadSha must equal the request head (review_head_mismatch otherwise). verdict: approved | changes_requested | commented. findings[] each require severity (P1|P2|P3), stance (fix|accept), and summary (optional file/line); approved/commented cannot carry P1/P2 fix findings, changes_requested needs at least one. One immutable verdict per request (review already verdicted); re-review needs a new request. Approved writes checks.reviewApproved=verified on the thread bulletin, changes_requested writes unknown, commented leaves it. Returns {verdict, message, checkUpdated}.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["requestId", "reviewedHeadSha", "verdict"],
			properties: {
				requestId: { type: "string", minLength: 1, maxLength: 300 },
				reviewedHeadSha: { type: "string", minLength: 40, maxLength: 64 },
				verdict: { type: "string", enum: ["approved", "changes_requested", "commented"] },
				findings: {
					type: "array",
					maxItems: 50,
					items: {
						type: "object",
						additionalProperties: false,
						required: ["severity", "stance", "summary"],
						properties: {
							severity: { type: "string", enum: ["P1", "P2", "P3"] },
							stance: { type: "string", enum: ["fix", "accept"] },
							summary: { type: "string", minLength: 1, maxLength: 1000 },
							file: { type: "string", minLength: 1, maxLength: 300 },
							line: { type: "integer", minimum: 1 },
						},
					},
				},
				summary: { type: "string", minLength: 1, maxLength: 4000 },
			},
		},
	},
];

export function describeA2AV1Tools(): readonly A2A_V1ToolSpec[] {
	return A2A_V1_TOOL_SPECS;
}
