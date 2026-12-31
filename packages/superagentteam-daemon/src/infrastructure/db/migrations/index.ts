import { coreMigration } from "./001-core.ts";
import { messagesMigration } from "./002-messages.ts";
import { invocationQueueMigration } from "./003-invocation-queue.ts";
import { authSessionWorkerMigration } from "./004-auth-session-worker.ts";
import { multiMentionMigration } from "./005-multi-mention.ts";
import { threadReadStateMigration } from "./006-thread-read-state.ts";
import { richBlockMigration } from "./007-rich-blocks.ts";
import { sessionArtifactsMigration } from "./008-session-artifacts.ts";
import { threadSettingsMigration } from "./009-thread-settings.ts";
import { threadRoutingGoalMigration } from "./010-thread-routing-goal.ts";
import { preferredAgentsNamingMigration } from "./011-preferred-agents-naming.ts";
import { agentThinkingLevelMigration } from "./012-agent-thinking-level.ts";
import { scheduledTriggerMigration } from "./013-scheduled-triggers.ts";
import { holdMigration } from "./014-holds.ts";
import { holdCommandMigration } from "./015-hold-commands.ts";
import { responseReplyToBackfillMigration } from "./016-response-reply-to-backfill.ts";
import { approvalsMigration } from "./017-approvals.ts";
import { approvalMaterializationMigration } from "./018-approval-materialization.ts";
import { sopBindingMigration } from "./019-sop-binding.ts";
import { taskBoardMigration } from "./020-tasks.ts";
import { prTrackingMigration } from "./021-pr-tracking.ts";
import { taskHarnessMigration } from "./022-task-harness.ts";
import { taskWaitMigration } from "./023-task-wait.ts";
import { taskHistoryArchiveMigration } from "./024-task-history-archive.ts";
import { taskItemV2Migration } from "./025-taskitem-v2.ts";
import { taskExecutionHandoffMigration } from "./026-task-execution-handoff.ts";
import { taskDispatchGateMigration } from "./027-task-dispatch-gate.ts";
import { taskActionLeaseMigration } from "./028-task-action-lease.ts";
import { taskActionLeaseReturnMigration } from "./029-task-action-lease-return.ts";
import { threadProposalParityMigration } from "./030-thread-proposal-parity.ts";
import { sessionHandoffNotesMigration } from "./031-session-handoff-notes.ts";
import { votesMigration } from "./032-votes.ts";
import { sessionSignalsMigration } from "./033-session-signals.ts";
import { threadFeatureLinksMigration } from "./034-thread-feature-links.ts";

/**
 * F018 migration unit. 0005 §4.2 defines the v1 table set; migrations are
 * additive and registered in order. Greenfield baseline: only F018 tables.
 */
export interface ControlMigration {
	version: number;
	name: string;
	up: readonly string[];
	down: readonly string[];
	/**
	 * F097: run the transaction with `PRAGMA foreign_keys=OFF` (outside the transaction),
	 * verify `PRAGMA foreign_key_check` is empty before COMMIT, and always restore ON.
	 * Used by table rebuilds that must not cascade-delete referencing rows (migration 025).
	 */
	foreignKeysOff?: boolean;
}

export const F018_MIGRATIONS: readonly ControlMigration[] = [
	coreMigration,
	messagesMigration,
	invocationQueueMigration,
	authSessionWorkerMigration,
	multiMentionMigration,
	threadReadStateMigration,
	richBlockMigration,
	sessionArtifactsMigration,
	threadSettingsMigration,
	threadRoutingGoalMigration,
	preferredAgentsNamingMigration,
	agentThinkingLevelMigration,
	scheduledTriggerMigration,
	holdMigration,
	holdCommandMigration,
	responseReplyToBackfillMigration,
	approvalsMigration,
	approvalMaterializationMigration,
	sopBindingMigration,
	taskBoardMigration,
	prTrackingMigration,
	taskHarnessMigration,
	taskWaitMigration,
	taskHistoryArchiveMigration,
	taskItemV2Migration,
	taskExecutionHandoffMigration,
	taskDispatchGateMigration,
	taskActionLeaseMigration,
	taskActionLeaseReturnMigration,
	threadProposalParityMigration,
	sessionHandoffNotesMigration,
	votesMigration,
	sessionSignalsMigration,
	threadFeatureLinksMigration,
];

export function assertF018MigrationSet(migrations: readonly ControlMigration[]): void {
	if (migrations.length === 0) throw new Error("f018_migrations_empty");
	for (const [index, migration] of migrations.entries()) {
		if (migration.version !== index + 1) {
			throw new Error(
				`f018_migration_version_gap: expected ${index + 1}, got ${migration.version} (${migration.name})`,
			);
		}
		if (migration.up.length === 0) throw new Error(`f018_migration_empty_up: ${migration.name}`);
		if (migration.down.length === 0) throw new Error(`f018_migration_empty_down: ${migration.name}`);
		if (new Set(migration.down).size !== migration.down.length) {
			throw new Error(`f018_migration_down_duplicate: ${migration.name}`);
		}
	}
}
