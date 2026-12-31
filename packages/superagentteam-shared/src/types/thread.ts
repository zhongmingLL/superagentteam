// F018 v1 shared contract types — Thread model (0009).
// Dual-generation rule: defined fresh from the F018 architecture docs; must
// not import/extend/alias legacy task-first types (see types/index.ts header).

export type ThreadTitleSource = "user" | "agent" | "system";

/** F112 Phase 2 (Clowder F128): sub-thread report-back contract; immutable after creation. */
export type ReportingMode = "none" | "final-only" | "state-transitions" | "blocking-ack";
export const REPORTING_MODES = ["none", "final-only", "state-transitions", "blocking-ack"] as const;
export const DEFAULT_REPORTING_MODE: ReportingMode = "final-only";

/** F112 Phase 2 (Clowder F277): declared placement role at birth; immutable after creation. */
export type DeclaredWorkMode = "subtask" | "parallel" | "investigation" | "standalone";
export const DECLARED_WORK_MODES = ["subtask", "parallel", "investigation", "standalone"] as const;

/** Zero-config reporting suggestion: parallel/standalone default to none, others to final-only. */
export function suggestedReportingModeForWorkMode(mode: DeclaredWorkMode | undefined): ReportingMode {
	return mode === "parallel" || mode === "standalone" ? "none" : "final-only";
}

export function isReportingMode(value: unknown): value is ReportingMode {
	return typeof value === "string" && (REPORTING_MODES as readonly string[]).includes(value);
}

export function isDeclaredWorkMode(value: unknown): value is DeclaredWorkMode {
	return typeof value === "string" && (DECLARED_WORK_MODES as readonly string[]).includes(value);
}

/** 0009 §1: user-owned conversation aggregate; v1 has no archive state. */
export interface Thread {
	id: string;
	/** Required; worker cwd root. Empty is a typed reject at ingress, not here. */
	projectPath: string;
	title: string | null;
	titleSource?: ThreadTitleSource;
	/** Ownership root; the only userId anchor for thread scope (0011 §11). */
	createdBy: string;
	/** Resolved from thread_participants; routing/context, not ACL. */
	participants: string[];
	lastActiveAt: number;
	createdAt: number;
	updatedAt: number;
	/** Soft delete only (0009 §2.1); null = active. */
	deletedAt?: number | null;
	/** F072: pin timestamp; null/undefined = not pinned. */
	pinnedAt?: number | null;
	/** F072: favorite timestamp; null/undefined = not favorited. */
	favoritedAt?: number | null;
	/** F072: assigned label ids. */
	labels?: string[];
	/** F073: preferred agents for implicit routing (no explicit @ mention). */
	preferredAgents?: string[];
	/** F112 Phase 2: parent thread for a proposal-created child; null/absent on legacy threads. */
	parentThreadId?: string | null;
	/** F112 Phase 2: create-time reporting contract; absent on legacy threads. */
	reportingMode?: ReportingMode;
	/** F112 Phase 2: create-time placement role; absent on legacy threads. */
	declaredWorkMode?: DeclaredWorkMode;
	/** F073: local-only thread goal injected into agent context. */
	goal?: ThreadGoal;
	/** F136: persistent thread↔feature links (normalized F-numbers); one thread may span multiple features. */
	featureIds?: string[];
	/** F089.3: explicit SOP binding; absent/null = base-only thread. */
	sopBinding?: ThreadSopBinding;
}

export type ThreadGoalStatus = "active" | "paused" | "blocked" | "complete";

/** F073: local-only thread goal (no Codex native sync). */
export interface ThreadGoal {
	objective: string;
	status: ThreadGoalStatus;
	tokenBudget?: number | null;
	revision: number;
	updatedAt: number;
}

/** F089.3: roleId -> agent id, or "human:operator" for a human-only authority. */
export type SopRoleAssignments = Record<string, string>;

/** F107: check state on the workflow stage bulletin. `verified` is daemon-evidence only. */
export type SopCheckStatus = "unknown" | "attested" | "verified";

/** F107: four signboard checks adapted from Clowder WorkflowSop.checks to SAT gates. */
export interface SopWorkflowChecks {
	qualityGatePassed: SopCheckStatus;
	reviewApproved: SopCheckStatus;
	visionGuardDone: SopCheckStatus;
	branchSynced: SopCheckStatus;
}

/** F089.4: lightweight thread-level SOP stage bulletin; a signboard, not a controller. */
export interface ThreadSopStageBulletin {
	stage: string;
	version: number;
	updatedAt: number;
	updatedBy: string;
	batonHolder?: string;
	nextSkill?: string | null;
	resumeCapsule?: {
		goal?: string;
		done?: string[];
		currentFocus?: string;
	};
	/** F107: four workflow checks; absent on pre-F107 bulletins (read as unknown). */
	checks?: SopWorkflowChecks;
	/** F107: linked project feature id (e.g. F107) for feature/BACKLOG status join. */
	featureId?: string | null;
}

/** F089.3: explicit thread SOP binding pinned to the compiled definition revision. */
export interface ThreadSopBinding {
	sopDefinitionId: string;
	sopVersion: string;
	sopRevision: string;
	roleAssignments: SopRoleAssignments;
	boundAt: number;
	boundBy: string;
	status: "active" | "detached";
	rebindReason?: string;
	/** F089.4: optional stage bulletin; absent on pre-bulletin bindings. */
	bulletin?: ThreadSopStageBulletin;
}

/** F072: user-owned thread label (name + color). */
export interface ThreadLabel {
	id: string;
	name: string;
	color: string;
	createdAt: number;
}

/** Row shape for the thread_participants table (join order preserved). */
export interface ThreadParticipant {
	threadId: string;
	agentId: string;
	joinedAt: number;
}

/** 0007 §4.5: per (thread, agent) delivery cursor. */
export interface AgentReadState {
	threadId: string;
	agentId: string;
	/** Thread-global messages.seq the agent has consumed up to. */
	deliveryCursor: number;
	updatedAt: number;
}
