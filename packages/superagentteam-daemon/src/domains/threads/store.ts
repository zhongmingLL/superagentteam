import type { DatabaseSync } from "node:sqlite";

import type {
	DeclaredWorkMode,
	ReportingMode,
	SopWorkflowChecks,
	Thread,
	ThreadGoal,
	ThreadLabel,
	ThreadParticipant,
	ThreadSopBinding,
	ThreadSopStageBulletin,
} from "@superagentteam/shared/types";
import { isSopStageForDefinition, isSopStageId } from "@superagentteam/shared/types";
import { normalizeFeatureId } from "../feature-index/index.ts";
import {
	isSopCheckStatus,
	materializeWorkflowChecks,
	SOP_WORKFLOW_CHECK_KEYS,
} from "../sop-platform/workflow-checks.ts";

// F018 R1-a ThreadStore (0009). Written fresh against the v1 schema; legacy
// task-first thread code is frozen and was not used as a skeleton.
// F072: thread settings (pin/favorite/labels) extend this store.

export interface CreateThreadInput {
	id: string;
	projectPath: string;
	title?: string | null;
	titleSource?: "user" | "agent" | "system";
	createdBy: string;
	parentThreadId?: string | null;
	reportingMode?: ReportingMode;
	declaredWorkMode?: DeclaredWorkMode;
	now: number;
}

export interface ListThreadsFilter {
	/** Owner scope; v1 single-user still filters explicitly. */
	createdBy: string;
	includeDeleted?: boolean;
	deletedOnly?: boolean;
	limit?: number;
}

export interface ThreadListItem {
	thread: Thread;
	lastReadSeq: number;
	unreadCount: number;
}

export interface ThreadReadState {
	lastReadSeq: number;
	updatedAt: number;
}

export interface UpdateSopStageBulletinInput {
	stage: string;
	batonHolder?: string;
	nextSkill?: string | null;
	resumeCapsule?: {
		goal?: string;
		done?: string[];
		currentFocus?: string;
	};
	/** F107: partial checks; omitted keys keep their current value. */
	checks?: Partial<SopWorkflowChecks>;
	/** F107: linked feature id (normalized F-number) or null to clear. */
	featureId?: string | null;
	expectedVersion?: number;
}

export type UpdateSopStageBulletinResult =
	| { outcome: "updated"; thread: Thread; bulletin: ThreadSopStageBulletin }
	| { outcome: "not_found" }
	| { outcome: "no_active_binding" }
	| { outcome: "stage_unknown"; stage: string }
	| { outcome: "version_conflict"; current: ThreadSopStageBulletin | null };

interface ThreadRow {
	id: string;
	project_path: string;
	title: string | null;
	title_source: "user" | "agent" | "system" | null;
	created_by: string;
	last_active_at: number;
	created_at: number;
	updated_at: number;
	deleted_at: number | null;
	pinned_at: number | null;
	favorited_at: number | null;
	preferred_agents_json: string;
	feature_ids_json: string | null;
	parent_thread_id: string | null;
	reporting_mode: string | null;
	declared_work_mode: string | null;
	goal_json: string | null;
	sop_binding_json: string | null;
}

interface LabelRow {
	id: string;
	created_by: string;
	name: string;
	color: string;
	created_at: number;
}

function parsePreferredAgents(raw: string): string[] {
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
	} catch {
		return [];
	}
}

function parseGoal(raw: string | null): ThreadGoal | undefined {
	if (raw === null) return undefined;
	try {
		const value = JSON.parse(raw) as Partial<ThreadGoal>;
		if (
			typeof value.objective === "string" &&
			value.objective !== "" &&
			(value.status === "active" ||
				value.status === "paused" ||
				value.status === "blocked" ||
				value.status === "complete") &&
			typeof value.revision === "number" &&
			typeof value.updatedAt === "number"
		) {
			return {
				objective: value.objective,
				status: value.status,
				...(value.tokenBudget === null || typeof value.tokenBudget === "number"
					? { tokenBudget: value.tokenBudget }
					: {}),
				revision: value.revision,
				updatedAt: value.updatedAt,
			};
		}
	} catch {
		// Malformed legacy value: treat as no goal.
	}
	return undefined;
}

/** F136: parse persisted thread↔feature links; normalized, deduped, sorted. */
function parseFeatureIds(raw: string | null | undefined): string[] {
	if (raw === null || raw === undefined) return [];
	try {
		const value = JSON.parse(raw) as unknown;
		if (!Array.isArray(value)) return [];
		const ids = new Set<string>();
		for (const item of value) {
			if (typeof item !== "string") continue;
			const normalized = normalizeFeatureId(item);
			if (normalized) ids.add(normalized);
		}
		return [...ids].sort((left, right) => left.localeCompare(right));
	} catch {
		return [];
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseSopStageBulletin(value: unknown, sopDefinitionId?: string): ThreadSopStageBulletin | undefined {
	if (!isRecord(value)) return undefined;
	if (typeof value.stage !== "string") return undefined;
	const stage = value.stage.trim();
	if (!isSopStageId(stage)) return undefined;
	if (sopDefinitionId !== undefined && !isSopStageForDefinition(sopDefinitionId, stage)) return undefined;
	if (typeof value.version !== "number" || !Number.isSafeInteger(value.version) || value.version <= 0) {
		return undefined;
	}
	if (typeof value.updatedAt !== "number" || typeof value.updatedBy !== "string" || value.updatedBy === "") {
		return undefined;
	}
	if (value.batonHolder !== undefined && (typeof value.batonHolder !== "string" || value.batonHolder === "")) {
		return undefined;
	}
	if (
		value.nextSkill !== undefined &&
		value.nextSkill !== null &&
		(typeof value.nextSkill !== "string" || value.nextSkill === "")
	) {
		return undefined;
	}
	let checks: SopWorkflowChecks | undefined;
	if (value.checks !== undefined) {
		if (!isRecord(value.checks)) return undefined;
		for (const key of SOP_WORKFLOW_CHECK_KEYS) {
			const checkValue = (value.checks as Record<string, unknown>)[key];
			if (checkValue !== undefined && !isSopCheckStatus(checkValue)) return undefined;
		}
		checks = materializeWorkflowChecks(value.checks as Partial<SopWorkflowChecks>);
	}
	let featureId: string | null | undefined;
	if (value.featureId !== undefined) {
		if (value.featureId === null) {
			featureId = null;
		} else if (typeof value.featureId === "string") {
			const normalized = normalizeFeatureId(value.featureId);
			if (!normalized) return undefined;
			featureId = normalized;
		} else {
			return undefined;
		}
	}
	let resumeCapsule: ThreadSopStageBulletin["resumeCapsule"];
	if (value.resumeCapsule !== undefined) {
		if (!isRecord(value.resumeCapsule)) return undefined;
		const capsule = value.resumeCapsule;
		if (capsule.goal !== undefined && typeof capsule.goal !== "string") return undefined;
		if (capsule.currentFocus !== undefined && typeof capsule.currentFocus !== "string") return undefined;
		if (
			capsule.done !== undefined &&
			(!Array.isArray(capsule.done) || !capsule.done.every((item) => typeof item === "string"))
		) {
			return undefined;
		}
		resumeCapsule = {
			...(typeof capsule.goal === "string" ? { goal: capsule.goal } : {}),
			...(Array.isArray(capsule.done) ? { done: [...capsule.done] } : {}),
			...(typeof capsule.currentFocus === "string" ? { currentFocus: capsule.currentFocus } : {}),
		};
	}
	return {
		stage,
		version: value.version,
		updatedAt: value.updatedAt,
		updatedBy: value.updatedBy,
		...(typeof value.batonHolder === "string" ? { batonHolder: value.batonHolder } : {}),
		...(value.nextSkill !== undefined ? { nextSkill: value.nextSkill } : {}),
		...(resumeCapsule ? { resumeCapsule } : {}),
		...(checks !== undefined ? { checks } : {}),
		...(featureId !== undefined ? { featureId } : {}),
	};
}

function parseSopBinding(raw: string | null): ThreadSopBinding | undefined {
	if (raw === null) return undefined;
	try {
		const value = JSON.parse(raw) as Partial<ThreadSopBinding>;
		if (
			typeof value.sopDefinitionId !== "string" ||
			value.sopDefinitionId === "" ||
			typeof value.sopVersion !== "string" ||
			typeof value.sopRevision !== "string" ||
			typeof value.boundAt !== "number" ||
			typeof value.boundBy !== "string" ||
			(value.status !== "active" && value.status !== "detached") ||
			!isRecord(value.roleAssignments) ||
			!Object.values(value.roleAssignments).every((item) => typeof item === "string")
		) {
			return undefined;
		}
		const bulletin = parseSopStageBulletin((value as { bulletin?: unknown }).bulletin, value.sopDefinitionId);
		return {
			sopDefinitionId: value.sopDefinitionId,
			sopVersion: value.sopVersion,
			sopRevision: value.sopRevision,
			roleAssignments: value.roleAssignments as Record<string, string>,
			boundAt: value.boundAt,
			boundBy: value.boundBy,
			status: value.status,
			...(typeof value.rebindReason === "string" ? { rebindReason: value.rebindReason } : {}),
			...(bulletin ? { bulletin } : {}),
		};
	} catch {
		return undefined;
	}
}

function mapThread(row: ThreadRow, participants: string[], labels: string[] = []): Thread {
	const goal = parseGoal(row.goal_json);
	const sopBinding = parseSopBinding(row.sop_binding_json);
	const featureIds = parseFeatureIds(row.feature_ids_json);
	return {
		id: row.id,
		projectPath: row.project_path,
		title: row.title,
		titleSource: row.title_source ?? undefined,
		createdBy: row.created_by,
		participants,
		lastActiveAt: row.last_active_at,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		pinnedAt: row.pinned_at,
		favoritedAt: row.favorited_at,
		labels,
		preferredAgents: parsePreferredAgents(row.preferred_agents_json),
		...(row.parent_thread_id ? { parentThreadId: row.parent_thread_id } : {}),
		...(row.reporting_mode ? { reportingMode: row.reporting_mode as ReportingMode } : {}),
		...(row.declared_work_mode ? { declaredWorkMode: row.declared_work_mode as DeclaredWorkMode } : {}),
		...(goal ? { goal } : {}),
		...(featureIds.length > 0 ? { featureIds } : {}),
		...(sopBinding ? { sopBinding } : {}),
		deletedAt: row.deleted_at,
	};
}

function mapLabel(row: LabelRow): ThreadLabel {
	return {
		id: row.id,
		name: row.name,
		color: row.color,
		createdAt: row.created_at,
	};
}

export class ThreadStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	create(input: CreateThreadInput): Thread {
		if (!input.projectPath.trim()) throw new Error("thread_project_path_empty");
		if (!input.createdBy.trim()) throw new Error("thread_created_by_empty");
		this.db
			.prepare(
				"INSERT INTO threads (id, project_path, title, title_source, created_by, parent_thread_id, reporting_mode, declared_work_mode, last_active_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
			)
			.run(
				input.id,
				input.projectPath,
				input.title ?? null,
				input.titleSource ?? null,
				input.createdBy,
				input.parentThreadId ?? null,
				input.reportingMode ?? null,
				input.declaredWorkMode ?? null,
				input.now,
				input.now,
				input.now,
			);
		return this.get(input.id)!;
	}

	get(id: string): Thread | null {
		const row = this.db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | undefined;
		if (!row) return null;
		return mapThread(row, this.listParticipants(id), this.listThreadLabels(id));
	}

	list(filter: ListThreadsFilter): Thread[] {
		const limit = filter.limit ?? 50;
		const rows = (filter.includeDeleted
			? this.db
					.prepare("SELECT * FROM threads WHERE created_by = ? ORDER BY last_active_at DESC LIMIT ?")
					.all(filter.createdBy, limit)
			: this.db
					.prepare(
						"SELECT * FROM threads WHERE created_by = ? AND deleted_at IS NULL ORDER BY last_active_at DESC LIMIT ?",
					)
					.all(filter.createdBy, limit)) as unknown as ThreadRow[];
		return rows.map((row) => mapThread(row, this.listParticipants(row.id), this.listThreadLabels(row.id)));
	}

	/** Operator-facing list with derived unread counts in one query. */
	listWithReadState(filter: ListThreadsFilter): ThreadListItem[] {
		const limit = filter.limit ?? 50;
		const scope = filter.deletedOnly
			? "t.deleted_at IS NOT NULL"
			: filter.includeDeleted
				? "1 = 1"
				: "t.deleted_at IS NULL";
		const order = filter.deletedOnly
			? "t.deleted_at DESC"
			: "t.pinned_at IS NOT NULL DESC, t.pinned_at DESC, t.last_active_at DESC";
		const rows = this.db
			.prepare(
				`SELECT t.*, COALESCE(rs.last_read_seq, 0) AS last_read_seq,
					(SELECT COUNT(*) FROM messages m
					 WHERE m.thread_id = t.id AND m.seq > COALESCE(rs.last_read_seq, 0)
					   AND m.deleted_at IS NULL AND m.author_kind != 'user') AS unread_count
				 FROM threads t
				 LEFT JOIN thread_read_state rs ON rs.thread_id = t.id AND rs.user_id = ?
				 WHERE t.created_by = ? AND ${scope}
				 ORDER BY ${order} LIMIT ?`,
			)
			.all(filter.createdBy, filter.createdBy, limit) as unknown as Array<
			ThreadRow & { last_read_seq: number; unread_count: number }
		>;
		return rows.map((row) => ({
			thread: mapThread(row, this.listParticipants(row.id), this.listThreadLabels(row.id)),
			lastReadSeq: row.last_read_seq,
			unreadCount: row.unread_count,
		}));
	}

	getReadState(userId: string, threadId: string): ThreadReadState | null {
		const row = this.db
			.prepare("SELECT last_read_seq, updated_at FROM thread_read_state WHERE user_id = ? AND thread_id = ?")
			.get(userId, threadId) as { last_read_seq: number; updated_at: number } | undefined;
		return row ? { lastReadSeq: row.last_read_seq, updatedAt: row.updated_at } : null;
	}

	/** Monotonic read cursor; older marks are no-ops. */
	markRead(userId: string, threadId: string, seq: number, now: number): ThreadReadState {
		this.db
			.prepare(
				`INSERT INTO thread_read_state (user_id, thread_id, last_read_seq, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT(user_id, thread_id) DO UPDATE SET
				   last_read_seq = MAX(thread_read_state.last_read_seq, excluded.last_read_seq),
				   updated_at = excluded.updated_at`,
			)
			.run(userId, threadId, seq, now);
		return this.getReadState(userId, threadId)!;
	}

	unreadCount(userId: string, threadId: string): number {
		const lastReadSeq = this.getReadState(userId, threadId)?.lastReadSeq ?? 0;
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM messages
				 WHERE thread_id = ? AND seq > ? AND deleted_at IS NULL AND author_kind != 'user'`,
			)
			.get(threadId, lastReadSeq) as { count: number };
		return row.count;
	}

	/** Soft delete only (0009 §2.1); data preserved, operator can clear deleted_at. */
	softDelete(id: string, now: number): boolean {
		return (
			this.db
				.prepare("UPDATE threads SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(now, now, id).changes > 0
		);
	}

	/** Rename without touching last_active_at; updated_at tracks config changes. */
	updateTitle(id: string, title: string, titleSource: "user" | "agent" | "system", now: number): Thread | null {
		if (!title.trim()) throw new Error("thread_title_empty");
		const changed =
			this.db
				.prepare(
					"UPDATE threads SET title = ?, title_source = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
				)
				.run(title, titleSource, now, id).changes > 0;
		return changed ? this.get(id) : null;
	}

	restore(id: string, now: number): boolean {
		return (
			this.db.prepare("UPDATE threads SET deleted_at = NULL, updated_at = ? WHERE id = ?").run(now, id).changes > 0
		);
	}

	/** F072: pin/unpin; pinned threads sort before normal threads. */
	setPinned(id: string, pinned: boolean, now: number): boolean {
		return (
			this.db
				.prepare("UPDATE threads SET pinned_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(pinned ? now : null, now, id).changes > 0
		);
	}

	/** F072: favorite/unfavorite without affecting pin or ordering. */
	setFavorited(id: string, favorited: boolean, now: number): boolean {
		return (
			this.db
				.prepare("UPDATE threads SET favorited_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(favorited ? now : null, now, id).changes > 0
		);
	}

	/** F072: replace all labels assigned to a thread. */
	setThreadLabels(threadId: string, labelIds: readonly string[]): void {
		this.db.prepare("DELETE FROM thread_labels WHERE thread_id = ?").run(threadId);
		const insert = this.db.prepare("INSERT OR IGNORE INTO thread_labels (thread_id, label_id) VALUES (?, ?)");
		for (const labelId of labelIds) insert.run(threadId, labelId);
	}

	listThreadLabels(threadId: string): string[] {
		const rows = this.db
			.prepare("SELECT label_id FROM thread_labels WHERE thread_id = ? ORDER BY label_id")
			.all(threadId) as Array<{ label_id: string }>;
		return rows.map((row) => row.label_id);
	}

	createLabel(input: { id: string; createdBy: string; name: string; color: string; now: number }): ThreadLabel {
		this.db
			.prepare("INSERT INTO labels (id, created_by, name, color, created_at) VALUES (?, ?, ?, ?, ?)")
			.run(input.id, input.createdBy, input.name, input.color, input.now);
		return mapLabel(this.db.prepare("SELECT * FROM labels WHERE id = ?").get(input.id) as unknown as LabelRow);
	}

	listLabels(createdBy: string): ThreadLabel[] {
		const rows = this.db
			.prepare("SELECT * FROM labels WHERE created_by = ? ORDER BY created_at, name")
			.all(createdBy) as unknown as LabelRow[];
		return rows.map(mapLabel);
	}

	getLabel(id: string, createdBy: string): ThreadLabel | null {
		const row = this.db.prepare("SELECT * FROM labels WHERE id = ? AND created_by = ?").get(id, createdBy) as
			| LabelRow
			| undefined;
		return row ? mapLabel(row) : null;
	}

	deleteLabel(id: string, createdBy: string): boolean {
		return this.db.prepare("DELETE FROM labels WHERE id = ? AND created_by = ?").run(id, createdBy).changes > 0;
	}

	/** F073: replace preferred agents used by implicit routing. */
	setPreferredAgents(id: string, agentIds: readonly string[], now: number): boolean {
		return (
			this.db
				.prepare("UPDATE threads SET preferred_agents_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(JSON.stringify([...new Set(agentIds)]), now, id).changes > 0
		);
	}

	/**
	 * F136: replace the persistent thread↔feature links. Inputs accept
	 * `F123` / `superagentteam/F123`; invalid values are dropped; the stored
	 * set is normalized, deduped and sorted. Empty clears the links.
	 */
	setThreadFeatureIds(id: string, featureIds: readonly string[], now: number): Thread | null {
		const normalized = new Set<string>();
		for (const raw of featureIds) {
			const value = normalizeFeatureId(raw);
			if (value) normalized.add(value);
		}
		const stored = [...normalized].sort((left, right) => left.localeCompare(right));
		const changed =
			this.db
				.prepare("UPDATE threads SET feature_ids_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(stored.length > 0 ? JSON.stringify(stored) : null, now, id).changes > 0;
		return changed ? this.get(id) : null;
	}

	/** F073: set/replace the local-only goal; revision increments per write. */
	setGoal(
		id: string,
		input: { objective: string; status: ThreadGoal["status"]; tokenBudget?: number | null },
		now: number,
	): Thread | null {
		const current = this.get(id);
		if (!current || (current.deletedAt !== null && current.deletedAt !== undefined)) return null;
		const goal: ThreadGoal = {
			objective: input.objective,
			status: input.status,
			tokenBudget: input.tokenBudget ?? null,
			revision: (current.goal?.revision ?? 0) + 1,
			updatedAt: now,
		};
		const changed =
			this.db
				.prepare("UPDATE threads SET goal_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(JSON.stringify(goal), now, id).changes > 0;
		return changed ? this.get(id) : null;
	}

	/** F073: clear the local-only goal. */
	clearGoal(id: string, now: number): Thread | null {
		const changed =
			this.db
				.prepare("UPDATE threads SET goal_json = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(now, id).changes > 0;
		return changed ? this.get(id) : null;
	}

	/** F089.3: pin / rebind / detach the thread's explicit SOP binding. */
	setSopBinding(id: string, binding: ThreadSopBinding, now: number): Thread | null {
		const changed =
			this.db
				.prepare("UPDATE threads SET sop_binding_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(JSON.stringify(binding), now, id).changes > 0;
		return changed ? this.get(id) : null;
	}

	/**
	 * F089.4: update the lightweight thread SOP stage bulletin inside the existing
	 * binding JSON. This is a signboard, not a stage controller: no transition
	 * validation, no session seal, no SOP revision bump.
	 */
	updateSopBulletin(
		id: string,
		input: UpdateSopStageBulletinInput,
		updatedBy: string,
		now: number,
	): UpdateSopStageBulletinResult {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const row = this.db
				.prepare("SELECT sop_binding_json, feature_ids_json FROM threads WHERE id = ? AND deleted_at IS NULL")
				.get(id) as { sop_binding_json: string | null; feature_ids_json: string | null } | undefined;
			if (!row) {
				this.db.exec("ROLLBACK");
				return { outcome: "not_found" };
			}
			const binding = parseSopBinding(row.sop_binding_json);
			if (!binding || binding.status !== "active") {
				this.db.exec("ROLLBACK");
				return { outcome: "no_active_binding" };
			}
			const stage = input.stage.trim();
			if (!isSopStageForDefinition(binding.sopDefinitionId, stage)) {
				this.db.exec("ROLLBACK");
				return { outcome: "stage_unknown", stage };
			}
			const current = binding.bulletin ?? null;
			if (input.expectedVersion !== undefined && (current?.version ?? 0) !== input.expectedVersion) {
				this.db.exec("ROLLBACK");
				return { outcome: "version_conflict", current };
			}
			const nextCapsule =
				input.resumeCapsule !== undefined
					? {
							...(current?.resumeCapsule ?? {}),
							...input.resumeCapsule,
							...(input.resumeCapsule.done !== undefined ? { done: [...input.resumeCapsule.done] } : {}),
						}
					: current?.resumeCapsule;
			const nextChecks =
				current?.checks !== undefined || input.checks !== undefined
					? materializeWorkflowChecks({
							...(current?.checks ?? {}),
							...(input.checks ?? {}),
						})
					: undefined;
			let nextFeatureId: string | null | undefined;
			if (input.featureId === null) {
				nextFeatureId = null;
			} else if (typeof input.featureId === "string") {
				nextFeatureId = normalizeFeatureId(input.featureId) ?? current?.featureId;
			} else {
				nextFeatureId = current?.featureId;
			}
			// F136: the bulletin featureId moves with the stage, but every feature the
			// thread ever linked stays in the persistent `feature_ids_json` set.
			const currentFeatureIds = parseFeatureIds(row.feature_ids_json);
			const linkedFeatureId =
				typeof nextFeatureId === "string" ? (normalizeFeatureId(nextFeatureId) ?? nextFeatureId) : null;
			const nextFeatureIds =
				linkedFeatureId !== null && !currentFeatureIds.includes(linkedFeatureId)
					? [...currentFeatureIds, linkedFeatureId].sort((left, right) => left.localeCompare(right))
					: currentFeatureIds;
			const nextFeatureIdsJson = nextFeatureIds.length > 0 ? JSON.stringify(nextFeatureIds) : null;
			const bulletin: ThreadSopStageBulletin = {
				stage,
				version: (current?.version ?? 0) + 1,
				updatedAt: now,
				updatedBy,
				...(input.batonHolder !== undefined
					? { batonHolder: input.batonHolder }
					: current?.batonHolder !== undefined
						? { batonHolder: current.batonHolder }
						: {}),
				...(input.nextSkill !== undefined
					? { nextSkill: input.nextSkill }
					: current?.nextSkill !== undefined
						? { nextSkill: current.nextSkill }
						: {}),
				...(nextCapsule !== undefined ? { resumeCapsule: nextCapsule } : {}),
				...(nextChecks !== undefined ? { checks: nextChecks } : {}),
				...(nextFeatureId !== undefined ? { featureId: nextFeatureId } : {}),
			};
			const nextBinding: ThreadSopBinding = { ...binding, bulletin };
			const changed =
				this.db
					.prepare(
						"UPDATE threads SET sop_binding_json = ?, feature_ids_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
					)
					.run(JSON.stringify(nextBinding), nextFeatureIdsJson, now, id).changes > 0;
			if (!changed) {
				this.db.exec("ROLLBACK");
				return { outcome: "not_found" };
			}
			this.db.exec("COMMIT");
			const thread = this.get(id);
			if (!thread) return { outcome: "not_found" };
			return { outcome: "updated", thread, bulletin };
		} catch (error) {
			try {
				this.db.exec("ROLLBACK");
			} catch {
				// Preserve the original failure.
			}
			throw error;
		}
	}

	/** Updates last_active_at only; updated_at tracks config changes (0009 §2.3). */
	touchLastActive(id: string, now: number): void {
		this.db.prepare("UPDATE threads SET last_active_at = ? WHERE id = ?").run(now, id);
	}

	/** Participants: routing/context membership, not ACL (0009 §2.2). */
	addParticipant(threadId: string, agentId: string, now: number): void {
		this.db
			.prepare("INSERT OR IGNORE INTO thread_participants (thread_id, agent_id, joined_at) VALUES (?, ?, ?)")
			.run(threadId, agentId, now);
	}

	listParticipants(threadId: string): string[] {
		const rows = this.db
			.prepare("SELECT agent_id FROM thread_participants WHERE thread_id = ? ORDER BY joined_at, agent_id")
			.all(threadId) as Array<{ agent_id: string }>;
		return rows.map((row) => row.agent_id);
	}

	listParticipantRows(threadId: string): ThreadParticipant[] {
		return this.db
			.prepare(
				"SELECT thread_id, agent_id, joined_at FROM thread_participants WHERE thread_id = ? ORDER BY joined_at, agent_id",
			)
			.all(threadId) as unknown as ThreadParticipant[];
	}
}
