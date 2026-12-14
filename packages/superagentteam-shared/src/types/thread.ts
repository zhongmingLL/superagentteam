// F018 v1 shared contract types — Thread model (0009).
// Dual-generation rule: defined fresh from the F018 architecture docs; must
// not import/extend/alias legacy task-first types (see types/index.ts header).

export type ThreadTitleSource = "user" | "agent" | "system";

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
	/** F073: local-only thread goal injected into agent context. */
	goal?: ThreadGoal;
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

/** F092: one SOP role slot — ordered candidate agents plus the single gate signer. */
export interface SopRoleSlot {
	/** Ordered candidate agents; the first is the default executor. */
	agents: string[];
	/** Single gate signer. Filled for every valid slot (auto for single-agent slots). */
	signer: string;
}

/** F092: human-only authority literal, e.g. "human:operator". */
export type HumanSopAuthority = `human:${string}`;

/** F092: canonical assignment value — SOP roles use slots, human authorities stay literal. */
export type SopRoleAssignment = SopRoleSlot | HumanSopAuthority;

/** F092: roleId -> slot (or human-only authority literal). */
export type SopRoleAssignments = Record<string, SopRoleAssignment>;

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
