import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
	MAX_A2A_DEPTH,
	type QueueTarget,
	type StoredMessage,
	VOTE_DEFAULT_TIMEOUT_SEC,
	VOTE_MAX_OPTIONS,
	VOTE_MAX_TIMEOUT_SEC,
	VOTE_MAX_VOTERS,
	VOTE_MIN_OPTIONS,
	VOTE_MIN_TIMEOUT_SEC,
	VOTE_MIN_VOTERS,
	VOTE_OPTION_MAX,
	VOTE_QUESTION_MAX,
	type VoteCloseReason,
	type VoteView,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { InvocationCredentialStore } from "../credentials/store.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import { VoteError } from "./errors.ts";
import { buildVotePrompt, buildVoteResult, toVoteView } from "./format.ts";
import { type VoteRecord, VoteStore } from "./store.ts";

const VOTER_ID_MAX = 200;

export interface VoteCaller {
	threadId: string;
	userId: string;
	callerAgentId: string;
	callerTurnExecutionId: string;
	piExtToolCallId: string;
	a2aDepth?: number | null;
	multiMentionCallbackDepth?: number | null;
	now?: number;
}

export interface VoteServiceDeps {
	db: DatabaseSync;
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	credentials: InvocationCredentialStore;
	changeBus?: ChangeBus;
	onQueueAdmitted?: (threadId: string) => void;
	clock?: () => number;
}

export interface VoteStartResult {
	vote: VoteView;
	message: StoredMessage;
	queueEntryId: string | null;
	replayed: boolean;
}

export interface VoteCastResult {
	vote: VoteView;
	castOption: string;
	closed: boolean;
	closeReason?: VoteCloseReason;
	resultMessageId?: string;
	queueEntryId: string | null;
	replayed: boolean;
}

class VoteReplayRace extends Error {}
class VoteExpiredSignal extends Error {}

function isActiveVoteUniqueError(error: unknown): boolean {
	return error instanceof Error && /UNIQUE constraint failed: votes\.thread_id/iu.test(error.message);
}

function readObject(value: unknown, field: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new VoteError("invalid_input", `${field} must be an object`);
	}
	return value as Record<string, unknown>;
}

function readRequiredString(value: unknown, field: string, max: number): string {
	if (typeof value !== "string") throw new VoteError("invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") throw new VoteError("invalid_input", `${field} is required`);
	if (trimmed.length > max) throw new VoteError("invalid_input", `${field} must be at most ${max} chars`);
	return trimmed;
}

function readOptions(value: unknown): string[] {
	if (!Array.isArray(value)) throw new VoteError("invalid_input", "options must be an array");
	if (value.length < VOTE_MIN_OPTIONS || value.length > VOTE_MAX_OPTIONS) {
		throw new VoteError("invalid_input", `options must contain ${VOTE_MIN_OPTIONS}-${VOTE_MAX_OPTIONS} entries`);
	}
	const seen = new Set<string>();
	const options: string[] = [];
	for (const [index, raw] of value.entries()) {
		const option = readRequiredString(raw, `options[${index}]`, VOTE_OPTION_MAX);
		if (seen.has(option)) throw new VoteError("invalid_input", "options must be unique");
		seen.add(option);
		options.push(option);
	}
	return options;
}

function readVoters(value: unknown, registry: AgentRegistry): string[] {
	if (!Array.isArray(value)) throw new VoteError("invalid_input", "voters must be an array");
	if (value.length < VOTE_MIN_VOTERS || value.length > VOTE_MAX_VOTERS) {
		throw new VoteError("invalid_input", `voters must contain ${VOTE_MIN_VOTERS}-${VOTE_MAX_VOTERS} entries`);
	}
	const seen = new Set<string>();
	const voters: string[] = [];
	for (const [index, raw] of value.entries()) {
		const voter = readRequiredString(raw, `voters[${index}]`, VOTER_ID_MAX);
		if (seen.has(voter)) throw new VoteError("invalid_input", "voters must be unique");
		const agent = registry.agents.get(voter);
		if (!agent) throw new VoteError("invalid_input", `voter ${voter} not found`);
		if (!agent.enabled) throw new VoteError("invalid_input", `voter ${voter} is disabled`);
		if (!registry.accounts.get(agent.accountRef)) {
			throw new VoteError("invalid_input", `voter ${voter} account is missing`);
		}
		seen.add(voter);
		voters.push(voter);
	}
	return voters;
}

function readAnonymous(value: unknown): boolean {
	if (value === undefined || value === null) return false;
	if (typeof value !== "boolean") throw new VoteError("invalid_input", "anonymous must be a boolean");
	return value;
}

function readTimeoutSec(value: unknown): number {
	if (value === undefined || value === null) return VOTE_DEFAULT_TIMEOUT_SEC;
	if (typeof value !== "number" || !Number.isInteger(value)) {
		throw new VoteError("invalid_input", "timeoutSec must be an integer");
	}
	if (value < VOTE_MIN_TIMEOUT_SEC || value > VOTE_MAX_TIMEOUT_SEC) {
		throw new VoteError(
			"invalid_input",
			`timeoutSec must be between ${VOTE_MIN_TIMEOUT_SEC} and ${VOTE_MAX_TIMEOUT_SEC}`,
		);
	}
	return value;
}

function hashIntent(payload: Record<string, unknown>): string {
	return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function resultMessageIdFor(threadId: string, now: number): string {
	return `msg:${threadId}:${now}:${randomUUID().slice(0, 8)}`;
}

export class VoteService {
	private readonly deps: VoteServiceDeps;
	private readonly store: VoteStore;
	private readonly clock: () => number;

	constructor(deps: VoteServiceDeps) {
		this.deps = deps;
		this.store = new VoteStore(deps.db);
		this.clock = deps.clock ?? Date.now;
	}

	start(caller: VoteCaller, raw: unknown): VoteStartResult {
		this.assertThread(caller);
		this.assertToolCallId(caller);
		const input = readObject(raw, "vote input");
		const question = readRequiredString(input.question, "question", VOTE_QUESTION_MAX);
		const options = readOptions(input.options);
		const voters = readVoters(input.voters, this.deps.registry);
		const anonymous = readAnonymous(input.anonymous);
		const timeoutSec = readTimeoutSec(input.timeoutSec);
		const depth = Math.max(0, caller.a2aDepth ?? 0) + 1;
		if (depth > MAX_A2A_DEPTH) throw new VoteError("a2a_depth_exceeded", "A2A depth limit reached");
		const intentHash = hashIntent({
			tool: "start_vote",
			threadId: caller.threadId,
			question,
			options,
			voters,
			anonymous,
			timeoutSec,
		});

		const existingClaim = this.deps.credentials.getToolCallClaim(
			caller.callerTurnExecutionId,
			caller.piExtToolCallId,
		);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) {
				throw new VoteError("pi_ext_tool_call_conflict", "tool call already used for a different vote");
			}
			const vote = this.store.getByPromptMessageId(existingClaim.messageId);
			const message = this.deps.messages.get(existingClaim.messageId, { includeDeleted: true });
			if (!vote || !message) {
				throw new VoteError("pi_ext_tool_call_replay_missing", "replayed vote prompt is missing");
			}
			return { vote: toVoteView(vote), message, queueEntryId: existingClaim.queueEntryId, replayed: true };
		}

		const now = caller.now ?? this.clock();
		const voteId = `vote:${randomUUID()}`;
		const promptMessageId = `msg:${caller.threadId}:${now}:${randomUUID().slice(0, 8)}`;
		const deadlineAt = now + timeoutSec * 1000;
		const record: VoteRecord = {
			voteId,
			threadId: caller.threadId,
			question,
			options,
			voters,
			ballots: {},
			anonymous,
			status: "active",
			closeReason: null,
			initiatedByAgentId: caller.callerAgentId,
			initiatedByTurnExecutionId: caller.callerTurnExecutionId,
			promptMessageId,
			resultMessageId: null,
			deadlineAt,
			createdAt: now,
			updatedAt: now,
			closedAt: null,
		};
		const prompt = buildVotePrompt(record);
		let created: { message: StoredMessage; queueEntryId: string } | null = null;
		try {
			created = runInTransaction(this.deps.db, () => {
				const active = this.store.getActiveByThread(caller.threadId);
				if (active) {
					throw new VoteError("vote_already_active", `thread already has an active vote ${active.voteId}`);
				}
				this.store.create({
					voteId,
					threadId: caller.threadId,
					question,
					options,
					voters,
					anonymous,
					initiatedByAgentId: caller.callerAgentId,
					initiatedByTurnExecutionId: caller.callerTurnExecutionId,
					promptMessageId,
					deadlineAt,
					now,
				});
				const message = this.deps.messages.append({
					id: promptMessageId,
					threadId: caller.threadId,
					from: { kind: "agent", agentId: caller.callerAgentId },
					content: prompt.content,
					lifecycle: { kind: "input", dispatchRefs: [] },
					extra: {
						targetAgentIds: voters,
						producerTurnExecutionId: caller.callerTurnExecutionId,
						vote: { voteId, role: "prompt", status: "active" },
						rich: prompt.rich,
					},
					now,
				});
				let enqueued: ReturnType<QueueLedgerStore["enqueue"]>;
				const targets: QueueTarget[] = voters.map((id) => ({ kind: "agent", id }));
				try {
					enqueued = this.deps.queue.enqueue(
						{
							threadId: caller.threadId,
							sourceRecordId: promptMessageId,
							messageId: promptMessageId,
							attempt: 1,
							owner: { kind: "system", service: "vote" },
							kind: "message_wake",
							from: { kind: "agent", agentId: caller.callerAgentId },
							content: prompt.content,
							targets,
							priority: "normal",
							execution: {
								a2aParentTurnExecutionId: caller.callerTurnExecutionId,
								a2aTriggerMessageId: promptMessageId,
								a2aDepth: depth,
								multiMentionRequestId: null,
								multiMentionCallbackDepth: caller.multiMentionCallbackDepth ?? null,
							},
							piExtToolCallId: caller.piExtToolCallId,
						},
						now,
					);
				} catch (error) {
					if (error instanceof Error && error.message === "queue_full") {
						throw new VoteError("queue_full", "queue is full");
					}
					throw error;
				}
				if (enqueued.outcome !== "enqueued" || !enqueued.entry) {
					throw new VoteError("queue_admission_conflict", "vote wake could not be admitted");
				}
				const queueEntryId = enqueued.entry.queueEntryId;
				const reserved = this.deps.credentials.reserveToolCallClaim(
					caller.callerTurnExecutionId,
					{
						piExtToolCallId: caller.piExtToolCallId,
						intentHash,
						messageId: promptMessageId,
						queueEntryId,
					},
					now,
				);
				if (reserved.outcome === "conflict") {
					throw new VoteError("pi_ext_tool_call_conflict", "tool call already used for a different vote");
				}
				if (reserved.outcome === "replayed") throw new VoteReplayRace();
				return { message, queueEntryId };
			});
		} catch (error) {
			if (error instanceof VoteReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(caller.callerTurnExecutionId, caller.piExtToolCallId);
				const vote = claim ? this.store.getByPromptMessageId(claim.messageId) : null;
				const replayedMessage = claim ? this.deps.messages.get(claim.messageId, { includeDeleted: true }) : null;
				if (!claim || !vote || !replayedMessage) {
					throw new VoteError("pi_ext_tool_call_replay_missing", "replayed vote prompt is missing");
				}
				return {
					vote: toVoteView(vote),
					message: replayedMessage,
					queueEntryId: claim.queueEntryId,
					replayed: true,
				};
			}
			if (isActiveVoteUniqueError(error)) {
				throw new VoteError("vote_already_active", "thread already has an active vote");
			}
			throw error;
		}
		if (!created) throw new VoteError("invalid_input", "vote prompt message was not created");
		this.deps.changeBus?.publish(caller.threadId, ["messages", "queue", "thread"], now);
		this.deps.onQueueAdmitted?.(caller.threadId);
		return {
			vote: toVoteView(this.store.get(voteId)!),
			message: created.message,
			queueEntryId: created.queueEntryId,
			replayed: false,
		};
	}

	cast(caller: VoteCaller, raw: unknown): VoteCastResult {
		this.assertThread(caller);
		this.assertToolCallId(caller);
		const input = readObject(raw, "cast input");
		const voteId = readRequiredString(input.voteId, "voteId", 200);
		const option = readRequiredString(input.option, "option", VOTE_OPTION_MAX);
		const intentHash = hashIntent({ tool: "cast_vote", threadId: caller.threadId, voteId, option });

		const existingClaim = this.deps.credentials.getToolCallClaim(
			caller.callerTurnExecutionId,
			caller.piExtToolCallId,
		);
		if (existingClaim) {
			if (existingClaim.intentHash !== intentHash) {
				throw new VoteError("pi_ext_tool_call_conflict", "tool call already used for a different ballot");
			}
			const vote = this.store.get(voteId);
			if (!vote) throw new VoteError("pi_ext_tool_call_replay_missing", "replayed vote is missing");
			return this.castResultFor(vote, option, existingClaim.queueEntryId, true);
		}

		const now = caller.now ?? this.clock();
		try {
			runInTransaction(this.deps.db, () => {
				const vote = this.store.get(voteId);
				if (!vote || vote.threadId !== caller.threadId) {
					throw new VoteError("vote_not_found", `vote ${voteId} not found in this thread`);
				}
				if (vote.status !== "active") {
					throw new VoteError("vote_closed", `vote ${voteId} is already closed`);
				}
				if (now >= vote.deadlineAt) throw new VoteExpiredSignal();
				if (!vote.voters.includes(caller.callerAgentId)) {
					throw new VoteError("vote_not_voter", `agent ${caller.callerAgentId} is not a designated voter`);
				}
				if (!vote.options.includes(option)) {
					throw new VoteError("vote_invalid_option", `option ${option} is not one of the vote options`);
				}
				const nextBallots = { ...vote.ballots, [caller.callerAgentId]: option };
				const allVoted = vote.voters.every((voter) => Object.hasOwn(nextBallots, voter));
				let resultMessageId: string | null = null;
				if (allVoted) {
					resultMessageId = resultMessageIdFor(caller.threadId, now);
					const closedRecord: VoteRecord = {
						...vote,
						ballots: nextBallots,
						status: "closed",
						closeReason: "all_voted",
						resultMessageId,
						closedAt: now,
						updatedAt: now,
					};
					const result = buildVoteResult(closedRecord, "all_voted");
					const updated = this.store.updateBallots(voteId, nextBallots, now);
					if (!updated) throw new VoteError("vote_closed", `vote ${voteId} is already closed`);
					const closed = this.store.close(voteId, "all_voted", resultMessageId, now);
					if (!closed) throw new VoteError("vote_closed", `vote ${voteId} is already closed`);
					this.deps.messages.append({
						id: resultMessageId,
						threadId: caller.threadId,
						from: { kind: "system", service: "vote" },
						content: result.content,
						extra: {
							rich: result.rich,
							vote: { voteId, role: "result", status: "closed", closeReason: "all_voted" },
						},
						now,
					});
				} else {
					const updated = this.store.updateBallots(voteId, nextBallots, now);
					if (!updated) throw new VoteError("vote_closed", `vote ${voteId} is already closed`);
				}
				const reserved = this.deps.credentials.reserveToolCallClaim(
					caller.callerTurnExecutionId,
					{
						piExtToolCallId: caller.piExtToolCallId,
						intentHash,
						messageId: resultMessageId ?? vote.promptMessageId,
						queueEntryId: null,
					},
					now,
				);
				if (reserved.outcome === "conflict") {
					throw new VoteError("pi_ext_tool_call_conflict", "tool call already used for a different ballot");
				}
				if (reserved.outcome === "replayed") throw new VoteReplayRace();
			});
		} catch (error) {
			if (error instanceof VoteExpiredSignal) {
				try {
					this.closeExpiredVote(voteId, now);
				} catch {
					// The vote stays active and the next sweep will retry.
				}
				throw new VoteError("vote_expired", `vote ${voteId} passed its deadline and was closed`);
			}
			if (error instanceof VoteReplayRace) {
				const claim = this.deps.credentials.getToolCallClaim(caller.callerTurnExecutionId, caller.piExtToolCallId);
				const vote = this.store.get(voteId);
				if (!claim || !vote) {
					throw new VoteError("pi_ext_tool_call_replay_missing", "replayed vote is missing");
				}
				return this.castResultFor(vote, option, claim.queueEntryId, true);
			}
			throw error;
		}

		const updatedVote = this.store.get(voteId);
		if (!updatedVote) throw new VoteError("vote_not_found", `vote ${voteId} not found after cast`);
		let wakeQueueEntryId: string | null = null;
		const closed = updatedVote.status === "closed";
		if (closed && updatedVote.resultMessageId) {
			wakeQueueEntryId = this.tryWakeInitiator(updatedVote, updatedVote.resultMessageId, now);
		}
		this.deps.changeBus?.publish(caller.threadId, closed ? ["messages", "queue", "thread"] : ["thread"], now);
		return this.castResultFor(updatedVote, option, wakeQueueEntryId, false);
	}

	/** Closes active votes whose deadline has passed; returns the number closed by this sweep. */
	sweep(now = this.clock()): number {
		const due = this.store.listActiveDue(now);
		let closed = 0;
		for (const vote of due) {
			if (this.closeExpiredVote(vote.voteId, now)) closed += 1;
		}
		return closed;
	}

	private castResultFor(
		vote: VoteRecord,
		castOption: string,
		queueEntryId: string | null,
		replayed: boolean,
	): VoteCastResult {
		return {
			vote: toVoteView(vote),
			castOption,
			closed: vote.status === "closed",
			...(vote.closeReason ? { closeReason: vote.closeReason } : {}),
			...(vote.resultMessageId ? { resultMessageId: vote.resultMessageId } : {}),
			queueEntryId,
			replayed,
		};
	}

	private closeExpiredVote(voteId: string, now: number): boolean {
		const closed = runInTransaction(this.deps.db, () => {
			const vote = this.store.get(voteId);
			if (!vote || vote.status !== "active" || now < vote.deadlineAt) return null;
			const resultMessageId = resultMessageIdFor(vote.threadId, now);
			const closedRecord = this.store.close(voteId, "timeout", resultMessageId, now);
			if (!closedRecord) return null;
			const result = buildVoteResult(closedRecord, "timeout");
			this.deps.messages.append({
				id: resultMessageId,
				threadId: vote.threadId,
				from: { kind: "system", service: "vote" },
				content: result.content,
				extra: {
					rich: result.rich,
					vote: { voteId, role: "result", status: "closed", closeReason: "timeout" },
				},
				now,
			});
			return closedRecord;
		});
		if (!closed || !closed.resultMessageId) return false;
		this.tryWakeInitiator(closed, closed.resultMessageId, now);
		this.deps.changeBus?.publish(closed.threadId, ["messages", "queue", "thread"], now);
		return true;
	}

	private tryWakeInitiator(vote: VoteRecord, resultMessageId: string, now: number): string | null {
		const initiator = this.deps.registry.agents.get(vote.initiatedByAgentId);
		if (!initiator || !initiator.enabled || !this.deps.registry.accounts.get(initiator.accountRef)) return null;
		const resultMessage = this.deps.messages.get(resultMessageId, { includeDeleted: true });
		if (!resultMessage) return null;
		try {
			const enqueued = this.deps.queue.enqueue(
				{
					threadId: vote.threadId,
					sourceRecordId: resultMessageId,
					messageId: resultMessageId,
					attempt: 1,
					owner: { kind: "system", service: "vote" },
					kind: "message_wake",
					from: { kind: "system", service: "vote" },
					content: resultMessage.content,
					targets: [{ kind: "agent", id: vote.initiatedByAgentId }],
					priority: "normal",
					execution: {
						a2aParentTurnExecutionId: null,
						a2aTriggerMessageId: resultMessageId,
						a2aDepth: 0,
						multiMentionRequestId: null,
						multiMentionCallbackDepth: null,
					},
				},
				now,
			);
			if (enqueued.outcome !== "enqueued" || !enqueued.entry) return null;
			this.deps.onQueueAdmitted?.(vote.threadId);
			return enqueued.entry.queueEntryId;
		} catch {
			return null;
		}
	}

	private assertThread(caller: VoteCaller): void {
		const thread = this.deps.threads.get(caller.threadId);
		if (!thread) throw new VoteError("thread_not_found", `thread ${caller.threadId} not found`);
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) {
			throw new VoteError("thread_deleted", `thread ${caller.threadId} is deleted`);
		}
		if (thread.createdBy !== caller.userId) {
			throw new VoteError("thread_access_denied", `thread ${caller.threadId} belongs to another user`);
		}
	}

	private assertToolCallId(caller: VoteCaller): void {
		if (typeof caller.piExtToolCallId !== "string" || caller.piExtToolCallId.trim() === "") {
			throw new VoteError("invalid_input", "piExtToolCallId is required");
		}
	}
}
