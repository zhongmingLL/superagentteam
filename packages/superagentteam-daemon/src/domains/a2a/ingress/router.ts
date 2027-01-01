import type { DatabaseSync } from "node:sqlite";
import type { QueueEntry, SopLeadRoleDefinition, StoredMessage, Thread } from "@superagentteam/shared/types";
import { resolveSopLeadRole } from "@superagentteam/shared/types";
import { canonicalJson } from "../../../infrastructure/canonical-json.ts";
import { runInTransaction } from "../../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../../infrastructure/events/bus.ts";
import { parseOperatorMentions } from "../../agents/mentions.ts";
import type { AgentRegistry, ResolvedTarget } from "../../agents/registry.ts";
import { resolveExplicitTarget } from "../../agents/registry.ts";
import type { MessageStore } from "../../messages/store.ts";
import type { QueueLedgerStore } from "../../queue/ledger/store.ts";
import type { ThreadStore } from "../../threads/store.ts";

// F018 R2-a OperatorMessageIngress (0007 §3.0): operator-side A2A admission.
// Explicit @ anywhere in the body resolves via the registry mention index;
// no explicit mention falls back to the implicit 5-step chain. Message append
// and queue admission commit in ONE transaction (§3.0 step 4).

export type RoutingReason =
	| "current_message_mentions"
	| "explicit_targets"
	| "thread_preferred"
	| "previous_user_mentions"
	| "recent_replier"
	| "sop_lead"
	| "thread_participant"
	| "default_agent";

export type ResolveTargetsResult =
	| { kind: "ok"; targetAgentIds: string[]; reason: RoutingReason }
	| { kind: "no_target" }
	| { kind: "agent_disabled" | "agent_not_found" | "account_not_found"; pattern: string };

export interface OperatorMessageIngressDeps {
	db: DatabaseSync;
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	changeBus?: ChangeBus;
	/** F087: retire timer/event holds targeted by a new operator message. */
	holds?: HoldRetirer;
	/** F138: compiled SOP definitions for lead-role resolution (defaults to the generated catalog). */
	sopDefinitions?: Readonly<Record<string, SopLeadRoleDefinition>>;
}

export interface HoldRetirer {
	retireForTargetsTx(threadId: string, agentIds: readonly string[], reason: string, now: number): unknown;
}

export interface SubmitOperatorMessageInput {
	threadId: string;
	userId: string;
	body: string;
	messageId?: string;
	/** CLI `--to` / caller-supplied agent ids; bypasses body/implicit routing. */
	targetAgentIds?: string[];
	replyTo?: string;
	extra?: StoredMessage["extra"];
	now: number;
}

export interface SubmitOperatorMessageResult {
	message: StoredMessage;
	queueEntry: QueueEntry;
	targetAgentIds: string[];
	reason: RoutingReason;
}

export class OperatorMessageIngress {
	private readonly db: DatabaseSync;
	private readonly registry: AgentRegistry;
	private readonly threads: ThreadStore;
	private readonly messages: MessageStore;
	private readonly queue: QueueLedgerStore;
	private readonly changeBus?: ChangeBus;
	private readonly holds?: HoldRetirer;
	private readonly sopDefinitions?: Readonly<Record<string, SopLeadRoleDefinition>>;

	constructor(deps: OperatorMessageIngressDeps) {
		this.db = deps.db;
		this.registry = deps.registry;
		this.threads = deps.threads;
		this.messages = deps.messages;
		this.queue = deps.queue;
		this.changeBus = deps.changeBus;
		this.holds = deps.holds;
		this.sopDefinitions = deps.sopDefinitions;
	}

	/** 0010 §6.1.3 ingress gate: an implicit candidate must be routable now. */
	private routable(agentId: string): boolean {
		const config = this.registry.agents.get(agentId);
		if (!config || !config.enabled) return false;
		return this.registry.accounts.has(config.accountRef);
	}

	/**
	 * 0007 §3.0 step 3 + F138 (Clowder-aligned): implicit target chain —
	 * (1) most recent user message with EXPLICIT targets, (2) most recent
	 * successfully-responding agent, (3) thread preferredAgents (F073),
	 * (4) active SOP binding lead role (F138; per-definition lead_role),
	 * (5) first thread participant, (6) registry defaultAgentId, (7) no_target.
	 * Each candidate is checked for CURRENT routability (enabled + account);
	 * an invalid candidate falls through to the next step instead of being
	 * admitted to fail at dispatch (round-2).
	 */
	resolveImplicitTargets(threadId: string): { agentId: string; reason: RoutingReason } | null {
		const thread = this.threads.get(threadId);
		// (1) F138: latest operator message that carried EXPLICIT targets
		// (`explicitTargetAgentIds`); implicit resolutions persist [] and are
		// skipped. Legacy messages without the field fall back to targetAgentIds.
		const operatorMessages = this.messages.listRecentUserMessages(threadId);
		for (let i = operatorMessages.length - 1; i >= 0; i -= 1) {
			const message = operatorMessages[i]!;
			const explicit = message.extra?.explicitTargetAgentIds ?? message.extra?.targetAgentIds;
			if (!explicit || explicit.length === 0) continue;
			const candidate = explicit.find((agentId) => this.routable(agentId));
			if (candidate) return { agentId: candidate, reason: "previous_user_mentions" };
			break; // latest explicit targets are all unroutable → continue chain
		}
		// (2) recent replier: last completed ordinary TurnExecution per agent,
		// newest first, first routable one wins.
		const repliers = this.db
			.prepare(
				"SELECT agent_id, MAX(ended_at) AS last FROM turn_executions WHERE thread_id = ? AND status = 'completed' AND execution_kind = 'ordinary' GROUP BY agent_id ORDER BY last DESC",
			)
			.all(threadId) as Array<{ agent_id: string }>;
		for (const replier of repliers) {
			if (this.routable(replier.agent_id)) return { agentId: replier.agent_id, reason: "recent_replier" };
		}
		// (3) F073 thread-level preferred agents: first routable one wins
		// (Clowder alignment: continuity above beats the thread default).
		for (const preferred of thread?.preferredAgents ?? []) {
			if (this.routable(preferred)) return { agentId: preferred, reason: "thread_preferred" };
		}
		// (4) F138: active SOP binding lead role (e.g. development → architect).
		const sopLead = this.resolveSopLead(thread);
		if (sopLead) return { agentId: sopLead, reason: "sop_lead" };
		// (5) participants by join order, first routable
		for (const participant of this.threads.listParticipants(threadId)) {
			if (this.routable(participant)) return { agentId: participant, reason: "thread_participant" };
		}
		// (6) registry default
		if (this.registry.defaultAgentId && this.routable(this.registry.defaultAgentId)) {
			return { agentId: this.registry.defaultAgentId, reason: "default_agent" };
		}
		return null;
	}

	/** F138: active SOP binding → declared lead_role → assigned routable agent. */
	private resolveSopLead(thread: Thread | null | undefined): string | null {
		const binding = thread?.sopBinding;
		if (!binding || binding.status !== "active") return null;
		const leadRole = resolveSopLeadRole(binding.sopDefinitionId, this.sopDefinitions);
		if (!leadRole) return null;
		const assigned = binding.roleAssignments[leadRole];
		return assigned && this.routable(assigned) ? assigned : null;
	}

	/** 0007 §3.0 steps 1-3: explicit mentions first, implicit chain fallback. */
	resolveTargets(threadId: string, body: string): ResolveTargetsResult {
		const patterns = parseOperatorMentions(body, [...this.registry.mentionIndex.keys()]);
		if (patterns.length > 0) {
			const agentIds: string[] = [];
			for (const pattern of patterns) {
				const resolved: ResolvedTarget = resolveExplicitTarget(this.registry, pattern);
				if (resolved.kind !== "ok") return { kind: resolved.kind, pattern: resolved.pattern };
				// 0020 R2: an explicitly-mentioned agent whose account is missing
				// is an ingress-time typed reject, not a dispatch-time failure.
				const config = this.registry.agents.get(resolved.agentId)!;
				if (!this.registry.accounts.get(config.accountRef)) {
					return { kind: "account_not_found", pattern };
				}
				if (!agentIds.includes(resolved.agentId)) agentIds.push(resolved.agentId);
			}
			return { kind: "ok", targetAgentIds: agentIds, reason: "current_message_mentions" };
		}
		const implicit = this.resolveImplicitTargets(threadId);
		return implicit
			? { kind: "ok", targetAgentIds: [implicit.agentId], reason: implicit.reason }
			: { kind: "no_target" };
	}

	/** Explicit `--to` targets: validate each agent config/account, no mention parsing. */
	resolveExplicitAgentIds(agentIds: readonly string[]): ResolveTargetsResult {
		const unique: string[] = [];
		for (const agentId of agentIds) {
			if (!agentId.trim()) return { kind: "agent_not_found", pattern: agentId };
			if (!unique.includes(agentId)) unique.push(agentId);
		}
		for (const agentId of unique) {
			const config = this.registry.agents.get(agentId);
			if (!config) return { kind: "agent_not_found", pattern: agentId };
			if (!config.enabled) return { kind: "agent_disabled", pattern: agentId };
			if (!this.registry.accounts.get(config.accountRef)) {
				return { kind: "account_not_found", pattern: agentId };
			}
		}
		return { kind: "ok", targetAgentIds: unique, reason: "explicit_targets" };
	}

	/**
	 * 0020 R2 gates + §3.0 step 4: deleted thread rejects post; targets must
	 * resolve non-empty (no_target typed reject); message + queue entry commit
	 * atomically — a queue_full rejection rolls the message back.
	 */
	submit(input: SubmitOperatorMessageInput): SubmitOperatorMessageResult {
		const thread = this.threads.get(input.threadId);
		if (!thread) throw new Error(`thread_not_found: ${input.threadId}`);
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) {
			throw new Error(`thread_deleted: ${input.threadId}`);
		}
		// Idempotent replay: same messageId + same STORED identity returns the
		// existing message/entry instead of hitting the UNIQUE constraint.
		// Replay compares only persisted facts — re-resolving against the
		// CURRENT registry would turn a legit replay into a conflict when an
		// agent was disabled/removed since admission (round-2).
		if (input.messageId) {
			const existing = this.messages.get(input.messageId, { includeDeleted: true });
			if (existing) {
				const storedTargets = existing.extra?.targetAgentIds ?? [];
				const requestedTargets =
					input.targetAgentIds && input.targetAgentIds.length > 0
						? [...new Set(input.targetAgentIds)].sort()
						: null;
				const sameTargets =
					requestedTargets === null ||
					(requestedTargets.length === storedTargets.length &&
						requestedTargets.join("\u0000") === [...storedTargets].sort().join("\u0000"));
				const sameIdentity =
					existing.threadId === input.threadId &&
					existing.from.kind === "user" &&
					existing.from.userId === input.userId &&
					existing.content === input.body &&
					existing.replyTo === input.replyTo &&
					canonicalJson(existing.extra?.rich ?? null) === canonicalJson(input.extra?.rich ?? null) &&
					storedTargets.length > 0 &&
					sameTargets;
				if (!sameIdentity) throw new Error("ingress_message_id_conflict");
				const liveEntry = this.queue.getBySource(input.threadId, existing.id, 1);
				if (!liveEntry) throw new Error("ingress_replay_entry_missing");
				this.changeBus?.publish(input.threadId, ["messages", "queue", "thread"]);
				return {
					message: existing,
					queueEntry: liveEntry,
					targetAgentIds: storedTargets,
					reason: "current_message_mentions",
				};
			}
		}
		const resolved =
			input.targetAgentIds && input.targetAgentIds.length > 0
				? this.resolveExplicitAgentIds(input.targetAgentIds)
				: this.resolveTargets(input.threadId, input.body);
		if (resolved.kind === "no_target") throw new Error("no_target");
		if (resolved.kind !== "ok") throw new Error(`${resolved.kind}: ${resolved.pattern}`);
		const targetAgentIds = resolved.targetAgentIds;
		const explicitTargets = resolved.reason === "current_message_mentions" || resolved.reason === "explicit_targets";
		if (targetAgentIds.length > 0 && !thread.projectPath.trim()) throw new Error("thread_project_path_required");
		const result = runInTransaction(this.db, () => {
			const message = this.messages.append({
				id: input.messageId ?? `msg:${input.threadId}:${input.now}:${Math.random().toString(36).slice(2, 8)}`,
				threadId: input.threadId,
				from: { kind: "user", userId: input.userId },
				content: input.body,
				lifecycle: { kind: "input", dispatchRefs: [] },
				replyTo: input.replyTo,
				extra: {
					...(input.extra ?? {}),
					targetAgentIds,
					explicitTargetAgentIds: explicitTargets ? targetAgentIds : [],
				},
				now: input.now,
			});
			const enqueued = this.queue.enqueue(
				{
					threadId: input.threadId,
					sourceRecordId: message.id,
					messageId: message.id,
					attempt: 1,
					owner: { kind: "user", userId: input.userId },
					kind: "conversation_input",
					from: { kind: "user", userId: input.userId },
					content: input.body,
					targets: targetAgentIds.map((agentId) => ({ kind: "agent", id: agentId })),
				},
				input.now,
			);
			if (enqueued.outcome === "conflict") throw new Error("queue_admission_conflict");
			if (enqueued.outcome === "replayed") throw new Error("queue_admission_replayed");
			this.holds?.retireForTargetsTx(input.threadId, targetAgentIds, "superseded_by_new_input", input.now);
			return {
				message,
				queueEntry: enqueued.entry!,
				targetAgentIds,
				reason: resolved.reason,
			};
		});
		this.changeBus?.publish(input.threadId, ["messages", "queue", "thread"]);
		return result;
	}
}
