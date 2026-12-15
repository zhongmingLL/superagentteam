import type { AgentConfig, ProviderFailureDiagnostics, SopTurnTrace } from "@superagentteam/shared/types";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../../../observability/runtime-telemetry.ts";
import type { A2ALog } from "../../../shared/a2a-log.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { AttachmentStore } from "../../attachments/store.ts";
import type { HistoryWindow } from "../../context/assembler.ts";
import { buildThreadPrompt, type HistoryAssembler } from "../../context/assembler.ts";
import type { PreparedDispatch } from "../../execution/invoke-single-agent.ts";
import type { MessageStore } from "../../messages/store.ts";
import type { SopTurnPlanner } from "../../sop-platform/sop-turn-plan.ts";
import type { SystemPromptBuildResult, SystemPromptOptions } from "../../system-prompt/builder.ts";
import { buildSystemPrompt } from "../../system-prompt/builder.ts";
import type { ThreadStore } from "../../threads/store.ts";

// F044 route layer (0007 §3.5): QueueProcessor hands the Phase-A prepared
// targets to AgentRouter. routeParallel MUST assemble every child context at
// the batch boundary before any provider invocation starts, so siblings never
// observe each other's answers. routeSerial is the single-target operator/A2A
// hop (and the explicit serial mode for worklist tests); it keeps the same
// assemble → run → T2 commit → cleanup shape instead of bypassing the route.
// Phase B lives inside the runner (invoke-single-agent); the route owns T2.

export interface TurnContext {
	/** History snapshot captured by the route, not by the turn itself. */
	window: HistoryWindow;
	/** Prompt built from that same snapshot. */
	prompt: string;
	/** F079: images from the triggering message, passed to the pi RPC prompt. */
	images?: Array<{ data: string; mimeType: string }>;
	/** F089.3: explicit curated skill dirs for this turn (base first, SOP role after). */
	skillPaths?: string[];
	/** F089.3: resolved SOP / prompt / skill plan audit for the turn. */
	sopTrace?: SopTurnTrace;
	/** F091: SAT-level system prompt appended to pi's default prompt. */
	systemPrompt?: string;
	/** F091: revision built for this turn; the actually injected revision lands on SopTurnTrace after worker acquisition. */
	systemPromptRevision?: string;
}

export interface PriorResponse {
	agentId: string;
	content: string;
}

export interface AgentTurnResult {
	agentId: string;
	turnExecutionId: string;
	responseMessageId: string;
	status: "completed" | "failed" | "interrupted" | "canceled";
	/** Fallback body; the durable draft is canonical when present. */
	responseText: string;
	/** F078: provider failure diagnostics persisted on the failed response lifecycle. */
	diagnostics?: ProviderFailureDiagnostics;
}

export interface AgentTurnInput {
	prepared: PreparedDispatch;
	context: TurnContext;
}

/**
 * T1 result plus the carrier release the route must call AFTER its T2 commit
 * (0007 §3.5 step 11 before step 14). The turn keeps ownership of worker
 * acquisition/release mechanics; the route owns when the release happens.
 */
export interface AgentTurnCompletion {
	result: AgentTurnResult;
	release(): Promise<void>;
}

export interface TurnRunner {
	run(input: AgentTurnInput): Promise<AgentTurnCompletion>;
}

export interface RouteCommitter {
	commit(result: AgentTurnResult): unknown;
}

export type AssembleContext = (prepared: PreparedDispatch, priorResponses: readonly PriorResponse[]) => TurnContext;

export interface RouteError {
	agentId: string;
	error: unknown;
	/** `assemble` never entered Phase B; `run` committed or attempted Phase B. */
	stage: "assemble" | "run";
}

export interface RouteResult {
	mode: "parallel" | "serial";
	results: AgentTurnResult[];
	errors: RouteError[];
}

export interface AgentRouterDeps {
	assemble: AssembleContext;
	runner: TurnRunner;
	committer: RouteCommitter;
	/** Structured lifecycle/error log; T2 failures must never be silent (P3-c). */
	log?: A2ALog;
	/** F055: thread-first telemetry (best-effort). */
	telemetry?: RuntimeTelemetry;
}

export class AgentRouter {
	private readonly deps: AgentRouterDeps;
	private readonly telemetry: RuntimeTelemetry;

	constructor(deps: AgentRouterDeps) {
		this.deps = deps;
		this.telemetry = deps.telemetry ?? disabledRuntimeTelemetry("agent_router");
	}

	/**
	 * 0007 §3.5 routeAgents(mode). Parallel setup is synchronous and completes
	 * for every target before the first runner starts; per-target failures are
	 * isolated and returned for QueueProcessor's convergence/T3 ownership.
	 */
	async routeAgents(targets: readonly PreparedDispatch[], mode: "parallel" | "serial"): Promise<RouteResult> {
		const first = targets[0];
		const span = this.telemetry.startSpan(
			"superagentteam.route",
			{
				"thread.id": first?.threadId ?? "unknown",
				"user.id": first?.userId ?? "unknown",
				"invocation.id": first?.parentInvocationId ?? "unknown",
				"queue.entry.id": first?.queueEntryId ?? "unknown",
				"target.count": targets.length,
				phase: mode,
			},
			first?.trace,
		);
		const tracedTargets = targets.map((target) => ({ ...target, ...(span ? { trace: span.context } : {}) }));
		try {
			const result =
				mode === "serial" ? await this.routeSerial(tracedTargets) : await this.routeParallel(tracedTargets);
			span?.setAttribute("status", result.errors.length > 0 ? "partial" : "ok");
			span?.setStatus(result.errors.length > 0 ? "error" : "ok");
			if (result.errors.length > 0) this.telemetry.recordError("route", "target_error");
			return result;
		} catch (error) {
			span?.setStatus("error", "route_failed");
			this.telemetry.recordError("route", "exception");
			throw error;
		} finally {
			span?.end();
		}
	}

	private async routeParallel(targets: readonly PreparedDispatch[]): Promise<RouteResult> {
		const errors: RouteError[] = [];
		const worklist: Array<{ prepared: PreparedDispatch; context: TurnContext }> = [];

		// Barrier: no runner may start until all contexts are assembled.
		for (const prepared of targets) {
			try {
				worklist.push({ prepared, context: this.deps.assemble(prepared, []) });
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "assemble" });
			}
		}

		const settled = await Promise.all(
			worklist.map(async (item) => {
				try {
					const completion = await this.deps.runner.run(item);
					if (!completion) throw new Error(`turn_runner_returned_null: ${item.prepared.agentId}`);
					this.commit(completion.result);
					await this.release(completion);
					return { result: completion.result };
				} catch (error) {
					return { error };
				}
			}),
		);

		const results: AgentTurnResult[] = [];
		for (let index = 0; index < settled.length; index += 1) {
			const item = settled[index]!;
			if ("error" in item) {
				errors.push({ agentId: worklist[index]!.prepared.agentId, error: item.error, stage: "run" });
			} else if (item.result) {
				results.push(item.result);
			}
		}
		return { mode: "parallel", results, errors };
	}

	private async routeSerial(targets: readonly PreparedDispatch[]): Promise<RouteResult> {
		const results: AgentTurnResult[] = [];
		const errors: RouteError[] = [];
		const priorResponses: PriorResponse[] = [];

		for (const prepared of targets) {
			let context: TurnContext;
			try {
				context = this.deps.assemble(prepared, priorResponses);
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "assemble" });
				continue;
			}
			try {
				const completion = await this.deps.runner.run({ prepared, context });
				if (!completion) throw new Error(`turn_runner_returned_null: ${prepared.agentId}`);
				this.commit(completion.result);
				await this.release(completion);
				results.push(completion.result);
				priorResponses.push({ agentId: completion.result.agentId, content: completion.result.responseText });
			} catch (error) {
				errors.push({ agentId: prepared.agentId, error, stage: "run" });
			}
		}
		return { mode: "serial", results, errors };
	}

	/**
	 * Carrier release is cleanup, not turn outcome: a failing release must not
	 * turn an already-terminal T1 into a provider-phase error (the worker lease
	 * reaper owns the fallout).
	 */
	private async release(completion: AgentTurnCompletion): Promise<void> {
		try {
			await completion.release();
		} catch (error) {
			this.deps.log?.("warn", "route_carrier_release_failed", {
				status: completion.result.status,
				phase: "cleanup",
			});
			void error;
		}
	}

	/** T2 failure leaves response_pending for T4; it never fails the turn. */
	private commit(result: AgentTurnResult): void {
		try {
			this.deps.committer.commit(result);
		} catch (error) {
			// ResponseRecoveryService owns the retry; the route only guarantees
			// the failure is observable instead of silently swallowed.
			this.deps.log?.("warn", "route_t2_commit_failed", {
				status: result.status,
				phase: "t2",
			});
			void error;
		}
	}
}

export interface ContextAssemblerDeps {
	assembler: HistoryAssembler;
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	/** F079: reader for images attached to the triggering message. */
	attachments?: AttachmentStore | null;
	/** F089.3: daemon-owned SOP turn-plan resolver. */
	sopTurnPlanner?: SopTurnPlanner;
	/** F091: system prompt builder (test seam). */
	systemPromptBuilder?: (agent: AgentConfig, options?: SystemPromptOptions) => SystemPromptBuildResult;
	log?: A2ALog;
}

/**
 * 0007 §3.5.1 context assembly for one child: queue-source snapshot first,
 * then the exact prompt. Serial prior responses are appended after the thread
 * snapshot so the next target can see earlier answers without mutating the
 * history window/ack boundary.
 */
export function createContextAssembler(deps: ContextAssemblerDeps): AssembleContext {
	return (prepared, priorResponses) => {
		const sourceMessage =
			prepared.sourceMessageId === null
				? null
				: deps.messages.get(prepared.sourceMessageId, { includeDeleted: true });
		const window = deps.assembler.loadHistory(prepared.threadId, prepared.agentId, undefined, {
			...(sourceMessage !== null ? { upToSeq: sourceMessage.seq } : {}),
			...(prepared.sourceMessageId !== null ? { includeSourceMessageId: prepared.sourceMessageId } : {}),
		});
		const thread = deps.threads.get(prepared.threadId);
		if (!thread) throw new Error(`route_thread_missing: ${prepared.threadId}`);
		const sopTurnPlan = deps.sopTurnPlanner?.({ thread, agent: prepared.agentConfig });
		const systemPromptPlan = (deps.systemPromptBuilder ?? buildSystemPrompt)(prepared.agentConfig, {
			sopStageHint: sopTurnPlan?.trace.stageHint ?? null,
			...(sopTurnPlan?.l0 ? { sop: sopTurnPlan.l0 } : {}),
		});
		if (sopTurnPlan && sopTurnPlan.warnings.length > 0) {
			deps.log?.("warn", "sop_plan_warning", {
				thread_id: prepared.threadId,
				agent_id: prepared.agentId,
				warnings: sopTurnPlan.warnings,
			});
		}
		const basePrompt = buildThreadPrompt({
			thread,
			participants: deps.threads.listParticipants(prepared.threadId),
			rows: window.rows,
			selfAgentId: prepared.agentId,
			knownAgents: [...deps.registry.agents.values()]
				.filter((agent) => agent.enabled)
				.map((agent) => ({
					id: agent.id,
					displayName: agent.displayName,
					mentionPatterns: agent.mentionPatterns,
				})),
		});
		const promptWithSop = sopTurnPlan?.sopPromptPrefix
			? `${sopTurnPlan.sopPromptPrefix}\n\n${basePrompt}`
			: basePrompt;
		const prompt =
			priorResponses.length === 0 ? promptWithSop : `${promptWithSop}\n${renderPriorResponses(priorResponses)}`;
		const images: NonNullable<TurnContext["images"]> = [];
		if (deps.attachments && sourceMessage?.extra?.attachments) {
			for (const attachment of sourceMessage.extra.attachments) {
				if (!attachment.mimeType.startsWith("image/")) continue;
				const stored = deps.attachments.read(prepared.threadId, attachment.id);
				if (!stored) continue;
				images.push({ data: stored.bytes.toString("base64"), mimeType: stored.meta.mimeType });
			}
		}
		deps.log?.("info", "route_context_assembled", {
			thread_id: prepared.threadId,
			invocation_id: prepared.parentInvocationId,
			agent_id: prepared.agentId,
			mode: window.mode,
			boundary_seq: window.boundarySeq,
			row_count: window.rows.length,
			system_prompt_revision: systemPromptPlan.revision,
			...(prepared.sourceMessageId !== null ? { source_record_id: prepared.sourceMessageId } : {}),
		});
		const sopTrace = sopTurnPlan ? sopTurnPlan.trace : undefined;
		return {
			window,
			prompt,
			systemPrompt: systemPromptPlan.text,
			systemPromptRevision: systemPromptPlan.revision,
			...(images.length > 0 ? { images } : {}),
			...(sopTurnPlan && sopTurnPlan.skillPaths.length > 0 ? { skillPaths: sopTurnPlan.skillPaths } : {}),
			...(sopTrace ? { sopTrace } : {}),
		};
	};
}

function renderPriorResponses(priorResponses: readonly PriorResponse[]): string {
	return [
		"## Responses from earlier agents in this route",
		...priorResponses.map((prior) => `- ${prior.agentId}: ${prior.content}`),
		"",
	].join("\n");
}
