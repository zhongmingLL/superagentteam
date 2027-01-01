// F018 v1 shared contract types (R1-a).
//
// Dual-generation rule (plan 0021 §2.1): these types are defined fresh from
// the F018 architecture docs (0005/0007/0008/0009/0010/0011/0016/0017). They
// must not import, extend, or alias the legacy task-first types in
// superagentteam-daemon/src/legacy/task-first/control/stores/types.ts, and no
// file may depend on both generations. Enforced by
// scripts/superagentteam/check-legacy-boundary.mjs (shared package has zero tolerance).

export type SuperAgentTeamSharedVersion = "v1-r1-0";

export * from "./approval.ts";
export * from "./artifact.ts";
export * from "./attachment.ts";
export * from "./cloud-review.ts";
export * from "./feature-index.ts";
export * from "./hold.ts";
export * from "./invocation.ts";
export * from "./memory.ts";
export * from "./message.ts";
export * from "./mission-hub.ts";
export * from "./multi-mention.ts";
export * from "./provider-diagnostics.ts";
export * from "./review.ts";
export * from "./schedule.ts";
export * from "./session.ts";
export * from "./session-policy.ts";
export * from "./sop-definition.generated.ts";
export * from "./sop-gate.ts";
export * from "./sop-selection.ts";
export * from "./sop-stage.ts";
export * from "./task.ts";
export * from "./thread.ts";
export * from "./thread-context.ts";
export * from "./trajectory.ts";
export * from "./vote.ts";
export * from "./workflow-sop.ts";
