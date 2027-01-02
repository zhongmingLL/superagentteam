import type { DatabaseSync } from "node:sqlite";
import type { AgentSession, AgentStreamEvent, SessionArtifactView } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { OperatorMessageIngress } from "../domains/a2a/ingress/router.ts";
import { LoopGuardService } from "../domains/a2a/loop-guard.ts";
import { MultiMentionOrchestrator } from "../domains/a2a/multi-mention/orchestrator.ts";
import { MultiMentionStore } from "../domains/a2a/multi-mention/store.ts";
import { AgentRouter, createContextAssembler } from "../domains/a2a/routing/route.ts";
import { A2AControlServer } from "../domains/a2a/tools/control.ts";
import { ThreadContextService } from "../domains/a2a/tools/thread-context.ts";
import { A2AToolService } from "../domains/a2a/tools/tool-service.ts";
import type { AgentRegistry } from "../domains/agents/registry.ts";
import { ApprovalService, ApprovalStore } from "../domains/approvals/index.ts";
import { AttachmentStore } from "../domains/attachments/store.ts";
import { HistoryAssembler } from "../domains/context/assembler.ts";
import { InvocationCredentialStore } from "../domains/credentials/store.ts";
import { InvokeSingleAgent } from "../domains/execution/invoke-single-agent.ts";
import { RunAgentTurn } from "../domains/execution/turn.ts";
import { HoldCommandRunner, HoldService, HoldStore, HoldWakeHandler } from "../domains/holds/index.ts";
import { InvocationAttemptStore, InvocationRecordStore, TurnExecutionStore } from "../domains/invocation/index.ts";
import {
	InvocationOwnerReaper,
	type RecoveryDeps,
	TurnExecutionStartupReconciler,
} from "../domains/invocation/recovery/index.ts";
import { ResponseRecoveryService, RouteResponseCommitter } from "../domains/invocation/settlement/index.ts";
import { GhIssueFetcher, type IssueFetcher, IssueTrackingService } from "../domains/issue-tracking/index.ts";
import { resolveSatMcpCatalogPath } from "../domains/mcp/index.ts";
import { MentionService, MentionStore } from "../domains/mentions/index.ts";
import { AgentReadStateStore, MessageStore } from "../domains/messages/store.ts";
import { GhPrFetcher, type PrFetcher, PrTrackingService } from "../domains/pr-tracking/index.ts";
import { QueueLedgerStore } from "../domains/queue/ledger/store.ts";
import { QueueProcessor } from "../domains/queue/processor/index.ts";
import { SteerRegistry } from "../domains/queue/steer/registry.ts";
import { SteerService } from "../domains/queue/steer/service.ts";
import { InvocationTracker } from "../domains/queue/tracker/index.ts";
import { RichBlockService } from "../domains/rich-blocks/service.ts";
import { MessageWakeHandler, SchedulerService, SchedulerStore } from "../domains/scheduler/index.ts";
import { SessionArtifactStore } from "../domains/sessions/artifacts.ts";
import { SessionHandoffStore } from "../domains/sessions/handoff.ts";
import { SessionSealService } from "../domains/sessions/seal-service.ts";
import { AgentSessionStore } from "../domains/sessions/store.ts";
import { ensureProjectGovernance } from "../domains/sop-platform/project-bootstrap.ts";
import {
	createSopTurnPlanner,
	resolveSkillsCatalogRoot,
	type SopTurnPlanner,
} from "../domains/sop-platform/sop-turn-plan.ts";
import { ResponseDraftStore } from "../domains/streaming/store.ts";
import {
	createRunningRevisionSource,
	type DeploymentRevisionSource,
	TaskEventStore,
	TaskNudgeService,
	TaskService,
	TaskStore,
	TaskWaitService,
	TaskWatcherService,
} from "../domains/tasks/index.ts";
import { ThreadStore } from "../domains/threads/store.ts";
import { VoteService } from "../domains/votes/service.ts";
import { WorkerPool, type WorkerSpawnPort } from "../domains/workers/pool.ts";
import { WorkerBindingStore, WorkerStore } from "../domains/workers/store.ts";
import type { ChangeBus } from "../infrastructure/events/bus.ts";
import { MemoryToolService } from "../memory/tools.ts";
import { MemoryCueService } from "../memory/turn-cues.ts";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../observability/runtime-telemetry.ts";
import type { A2ALog } from "../shared/a2a-log.ts";

// F018 R2-d composition root: one wiring point for the daemon (and the E2E
// suite) — ingress, processor, runAgentTurn, pool, reaper, startup
// reconciler, T4 recovery. Everything above the stores is constructed here.

export interface A2ARuntimeDeps {
	db: DatabaseSync;
	registry: AgentRegistry;
	spawn: WorkerSpawnPort;
	/** F079: root for message image attachment storage; absent disables attachments. */
	dataDir?: string;
	/** F123: installation root used to resolve project-scoped memory and governance. */
	installationRoot?: string;
	onStreamEvent?: (event: AgentStreamEvent, threadId: string) => void;
	/** F075: immediate queue kick after a targeted A2A tool admission. */
	onQueueAdmitted?: (threadId: string) => void;
	changeBus?: ChangeBus;
	/** Structured A2A lifecycle log; daemon wires this to the JSONL store. */
	log?: A2ALog;
	clock?: () => number;
	processStartedAt?: number;
	promptTimeoutMs?: number;
	/** F129: queue dispatch claim lease TTL (ms), renewed while a turn is in flight. */
	claimTtlMs?: number;
	/** F129: failed-parent retry anchor TTL (ms); default 30d. */
	retryAnchorTtlMs?: number;
	/** Enables the v1 worker A2A control channel when provided. */
	controlSocketPath?: string;
	/** F055: thread-first telemetry (best-effort). */
	telemetry?: RuntimeTelemetry;
	/** F109: notified after a full session seal so the daemon can schedule a memory refresh. */
	onSessionSealed?: (session: AgentSession, artifact: SessionArtifactView) => void;
	/** F123: notified after default project governance was created/updated. */
	onProjectGovernanceChanged?: (projectPath: string) => void;
	/** F089.3: test seam for the daemon-owned SOP turn-plan resolver. */
	sopTurnPlanner?: SopTurnPlanner;
	/** F096: test seam for the PR/CI poller fetcher and interval. */
	prFetcher?: PrFetcher;
	prTrackingIntervalMs?: number;
	/** F099: test seam for the GitHub issue poller fetcher. */
	issueFetcher?: IssueFetcher;
	/** F095.12: test seam for task waits and the unified watcher loop. */
	deploymentRevisionSource?: DeploymentRevisionSource;
	taskWatchIntervalMs?: number;
	/** F095.12: self revision used by the default deployment_revision wait source. */
	runningRevision?: string;
	/** F095.11: test seam for the task staleness nudger. */
	taskNudgeIntervalMs?: number;
	taskNudgeDoingStaleMs?: number;
	taskNudgeBlockedStaleMs?: number;
	taskNudgeCooldownMs?: number;
	taskNudgeMaxOwnerNudges?: number;
}

export interface A2ARuntime {
	registry: AgentRegistry;
	threads: ThreadStore;
	messages: MessageStore;
	/** F079: image attachment store; null in test runtimes without a data dir. */
	attachments: AttachmentStore | null;
	readState: AgentReadStateStore;
	sessions: AgentSessionStore;
	sessionArtifacts: SessionArtifactStore;
	sessionSeal: SessionSealService;
	sessionHandoffs: SessionHandoffStore;
	credentials: InvocationCredentialStore;
	drafts: ResponseDraftStore;
	multiMention: MultiMentionStore;
	approvalStore: ApprovalStore;
	approvals: ApprovalService;
	mentions: MentionService;
	a2aTools: A2AToolService;
	/** F109.2: read-only evidence memory tools. */
	memoryTools: MemoryToolService;
	/** F109.3: bounded turn-context memory cues. */
	memoryCues: MemoryCueService;
	threadContext: ThreadContextService;
	multiMentionOrchestrator: MultiMentionOrchestrator;
	loopGuard: LoopGuardService;
	control: A2AControlServer | null;
	records: InvocationRecordStore;
	turns: TurnExecutionStore;
	attempts: InvocationAttemptStore;
	queue: QueueLedgerStore;
	tracker: InvocationTracker;
	telemetry: RuntimeTelemetry;
	steer: SteerService;
	steerRegistry: SteerRegistry;
	workerStore: WorkerStore;
	bindings: WorkerBindingStore;
	pool: WorkerPool;
	ingress: OperatorMessageIngress;
	processor: QueueProcessor;
	startup: TurnExecutionStartupReconciler;
	reaper: InvocationOwnerReaper;
	recovery: ResponseRecoveryService;
	schedulerStore: SchedulerStore;
	scheduler: SchedulerService;
	/** F095: thread-scoped task board. */
	taskStore: TaskStore;
	taskEvents: TaskEventStore;
	tasks: TaskService;
	/** F096: PR/CI tracking poller. */
	prTracking: PrTrackingService;
	/** F099: GitHub issue tracking poller. */
	issueTracking: IssueTrackingService;
	/** F095.12: one-shot task-level waits. */
	taskWait: TaskWaitService;
	/** F095.12: unified watcher loop (PR tracking track + task wait await). */
	taskWatcher: TaskWatcherService;
	/** F095.11: stale work-task nudger (system harness). */
	taskNudge: TaskNudgeService;
	/** F117: thread-scoped multi-agent votes. */
	votes: VoteService;
	holdStore: HoldStore;
	holds: HoldService;
	holdCommands: HoldCommandRunner | null;
	/** F056: change invalidation bus (optional; tests may omit it). */
	changeBus?: ChangeBus;
}

export function buildA2ARuntime(deps: A2ARuntimeDeps): A2ARuntime {
	const clock = deps.clock ?? Date.now;
	const telemetry = deps.telemetry ?? disabledRuntimeTelemetry("a2a_runtime");
	const db = deps.db;
	const threads = new ThreadStore(db);
	const messages = new MessageStore(db);
	const attachments = deps.dataDir ? new AttachmentStore({ dataDir: deps.dataDir, clock }) : null;
	const readState = new AgentReadStateStore(db);
	const sessions = new AgentSessionStore(db);
	const sessionArtifacts = new SessionArtifactStore(db);
	const sessionHandoffs = new SessionHandoffStore(db);
	const credentials = new InvocationCredentialStore(db);
	const drafts = new ResponseDraftStore(db);
	const multiMention = new MultiMentionStore(db);
	const records = new InvocationRecordStore(db);
	const taskStore = new TaskStore(db);
	const turns = new TurnExecutionStore(db, {
		onTerminal: (turnExecutionId) => {
			taskStore.releaseExecutionByTurn(turnExecutionId);
		},
	});
	const attempts = new InvocationAttemptStore(db);
	const queue = new QueueLedgerStore(db);
	const tracker = new InvocationTracker(clock);
	const schedulerStore = new SchedulerStore(db);
	const taskEvents = new TaskEventStore(db);
	const tasks = new TaskService({
		store: taskStore,
		threads,
		registry: deps.registry,
		messages,
		queue,
		db,
		executionInfo: (turnExecutionId) => {
			const turn = turns.get(turnExecutionId);
			return turn ? { status: turn.status, startedAt: turn.startedAt } : null;
		},
		schedulerStore,
		events: taskEvents,
		changeBus: deps.changeBus,
		clock,
	});
	const prTracking = new PrTrackingService({
		db,
		tasks: taskStore,
		threads,
		messages,
		queue,
		registry: deps.registry,
		fetcher: deps.prFetcher ?? new GhPrFetcher(),
		changeBus: deps.changeBus,
		clock,
		...(deps.prTrackingIntervalMs !== undefined ? { intervalMs: deps.prTrackingIntervalMs } : {}),
	});
	const issueTracking = new IssueTrackingService({
		db,
		tasks: taskStore,
		threads,
		messages,
		queue,
		registry: deps.registry,
		fetcher: deps.issueFetcher ?? new GhIssueFetcher(),
		changeBus: deps.changeBus,
		clock,
	});
	const taskWait = new TaskWaitService({
		db,
		tasks: taskStore,
		threads,
		messages,
		queue,
		registry: deps.registry,
		events: taskEvents,
		prFetcher: deps.prFetcher ?? new GhPrFetcher(),
		deploymentSource:
			deps.deploymentRevisionSource ?? createRunningRevisionSource(() => deps.runningRevision ?? null),
		changeBus: deps.changeBus,
		clock,
	});
	const taskWatcher = new TaskWatcherService({
		prTracking,
		issueTracking,
		taskWait,
		clock,
		...(deps.taskWatchIntervalMs !== undefined
			? { intervalMs: deps.taskWatchIntervalMs }
			: deps.prTrackingIntervalMs !== undefined
				? { intervalMs: deps.prTrackingIntervalMs }
				: {}),
	});
	const taskNudge = new TaskNudgeService({
		store: taskStore,
		threads,
		messages,
		queue,
		registry: deps.registry,
		events: taskEvents,
		changeBus: deps.changeBus,
		clock,
		...(deps.taskNudgeIntervalMs !== undefined ? { intervalMs: deps.taskNudgeIntervalMs } : {}),
		...(deps.taskNudgeDoingStaleMs !== undefined ? { doingStaleMs: deps.taskNudgeDoingStaleMs } : {}),
		...(deps.taskNudgeBlockedStaleMs !== undefined ? { blockedStaleMs: deps.taskNudgeBlockedStaleMs } : {}),
		...(deps.taskNudgeCooldownMs !== undefined ? { cooldownMs: deps.taskNudgeCooldownMs } : {}),
		...(deps.taskNudgeMaxOwnerNudges !== undefined ? { maxOwnerNudges: deps.taskNudgeMaxOwnerNudges } : {}),
	});
	const holdStore = new HoldStore(db);
	const holds = new HoldService({
		db,
		store: holdStore,
		schedulerStore,
		messages,
		queue,
		threads,
		registry: deps.registry,
		clock,
	});
	const holdCommands = deps.dataDir
		? new HoldCommandRunner({ store: holdStore, holds, dataDir: deps.dataDir, clock })
		: null;
	const scheduler = new SchedulerService({
		store: schedulerStore,
		handlers: new Map([
			[
				"message_wake",
				new MessageWakeHandler({
					db,
					messages,
					queue,
					threads,
					registry: deps.registry,
					store: schedulerStore,
					tasks: taskStore,
				}),
			],
		]),
		clock,
		isThreadBusy: (threadId) => tracker.has(threadId),
		onTick: (now) => {
			holds.recover(now);
		},
	});
	scheduler.registerHandler("hold_wake", new HoldWakeHandler({ holds }));
	const steerRegistry = new SteerRegistry();
	const sessionSeal = new SessionSealService({
		db,
		threads,
		sessions,
		artifacts: sessionArtifacts,
		messages,
		readState,
		tracker,
		queue,
		telemetry,
		clock,
		...(deps.onSessionSealed
			? { onSealed: ({ session, artifact }) => deps.onSessionSealed?.(session, artifact) }
			: {}),
	});
	const workerStore = new WorkerStore(db);
	const bindingStore = new WorkerBindingStore(db);
	const pool = new WorkerPool({ workers: workerStore, bindings: bindingStore, spawn: deps.spawn, clock });
	const assembler = new HistoryAssembler({ messages, readState });
	const ingress = new OperatorMessageIngress({
		db,
		registry: deps.registry,
		threads,
		messages,
		queue,
		holds,
		changeBus: deps.changeBus,
	});
	const loopGuard = new LoopGuardService({ turns, messages, drafts });
	const approvalStore = new ApprovalStore(db);
	const mentionStore = new MentionStore(db);
	const mentions = new MentionService({
		store: mentionStore,
		threads,
		registry: deps.registry,
		clock,
	});
	const approvals = new ApprovalService({
		db,
		store: approvalStore,
		threads,
		messages,
		queue,
		registry: deps.registry,
		changeBus: deps.changeBus,
		onQueueAdmitted: deps.onQueueAdmitted,
		clock,
		schedulerProposals: { store: schedulerStore, threads, registry: deps.registry, tasks: taskStore },
		sessionHandoff: { seal: sessionSeal, store: sessionHandoffs },
	});
	const memoryTools = new MemoryToolService({
		controlDb: db,
		threads,
		...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
		...(deps.installationRoot ? { installationRoot: deps.installationRoot } : {}),
		clock,
	});
	const memoryCues = new MemoryCueService({
		controlDb: db,
		...(deps.dataDir ? { dataDir: deps.dataDir } : {}),
		...(deps.installationRoot ? { installationRoot: deps.installationRoot } : {}),
		clock,
	});
	const votes = new VoteService({
		db,
		registry: deps.registry,
		threads,
		messages,
		queue,
		credentials,
		...(deps.changeBus ? { changeBus: deps.changeBus } : {}),
		...(deps.onQueueAdmitted ? { onQueueAdmitted: deps.onQueueAdmitted } : {}),
		clock,
	});
	const a2aTools = new A2AToolService({
		db,
		registry: deps.registry,
		threads,
		messages,
		queue,
		credentials,
		loopGuard,
		approvals,
		schedulerStore,
		tasks,
		memoryTools,
		votes,
		sessions,
		attachments,
		drafts,
		turns,
		waitBaseline: taskWait,
		changeBus: deps.changeBus,
		onQueueAdmitted: deps.onQueueAdmitted,
		clock,
	});
	const threadContext = new ThreadContextService({ threads, messages });
	const richBlocks = new RichBlockService({ drafts, clock });
	const multiMentionOrchestrator = new MultiMentionOrchestrator({
		db,
		registry: deps.registry,
		threads,
		messages,
		queue,
		credentials,
		attempts,
		turns,
		records,
		store: multiMention,
		loopGuard,
		clock,
	});
	const control = deps.controlSocketPath
		? new A2AControlServer({
				socketPath: deps.controlSocketPath,
				credentials,
				turns,
				workers: workerStore,
				bindings: bindingStore,
				a2aTools,
				multiMention: multiMentionOrchestrator,
				threadContext,
				richBlocks,
				holds,
				holdCommands,
				telemetry,
				clock,
			})
		: null;
	const invokeSingleAgent = new InvokeSingleAgent({
		db,
		attempts,
		turns,
		credentials,
		drafts,
		messages,
		queue,
		sessions,
		clock,
		...(deps.log ? { log: deps.log } : {}),
	});
	const runAgentTurn = new RunAgentTurn({
		db,
		pool,
		attempts,
		sessions,
		drafts,
		threads,
		turns,
		credentials,
		readState,
		messages,
		invokeSingleAgent,
		telemetry,
		onStreamEvent: deps.onStreamEvent,
		steerRegistry,
		...(deps.log ? { log: deps.log } : {}),
		clock,
		promptTimeoutMs: deps.promptTimeoutMs,
	});
	const settlementDeps = {
		db,
		turns,
		attempts,
		credentials,
		sessions,
		readState,
		messages,
		drafts,
		queue,
		multiMention,
		threads,
		clock,
	};
	const router = new AgentRouter({
		assemble: createContextAssembler({
			assembler,
			registry: deps.registry,
			threads,
			messages,
			attachments,
			tasks: taskStore,
			sopTurnPlanner:
				deps.sopTurnPlanner ??
				createSopTurnPlanner({ catalog: loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() }) }),
			memoryCues,
			sessionHandoffs,
			sessions,
			sessionArtifacts,
			ensureProjectGovernance: (projectPath) => {
				const result = ensureProjectGovernance(projectPath, { trigger: "auto" });
				if (result.status === "created" || result.status === "updated") {
					deps.onProjectGovernanceChanged?.(result.root);
				}
			},
			...(deps.dataDir ? { mcpCatalogPath: resolveSatMcpCatalogPath(deps.dataDir) } : {}),
			clock,
			...(deps.log ? { log: deps.log } : {}),
		}),
		runner: runAgentTurn,
		committer: new RouteResponseCommitter(settlementDeps),
		telemetry,
		...(deps.log ? { log: deps.log } : {}),
	});
	const processor = new QueueProcessor({
		db,
		registry: deps.registry,
		queue,
		records,
		turns,
		attempts,
		sessions,
		credentials,
		drafts,
		messages,
		threads,
		tracker,
		readState,
		sessionSeal,
		router,
		...(deps.log ? { log: deps.log } : {}),
		multiMention,
		multiMentionOrchestrator,
		capacity: { check: (threadId, targets) => pool.checkCapacityFor(threadId, targets) },
		telemetry,
		clock,
		claimTtlMs: deps.claimTtlMs,
	});
	const steer = new SteerService({
		threads,
		queue,
		messages,
		tracker,
		registry: steerRegistry,
		processor,
		telemetry,
		clock,
	});
	const recoveryDeps: RecoveryDeps = {
		...settlementDeps,
		queue,
		workers: workerStore,
		releaseSlot: (threadId, agentId, turnExecutionId) => {
			tracker.complete(threadId, agentId, turnExecutionId);
		},
		listStaleSlots: (now, minAgeMs) => tracker.listStaleSlots(now, minAgeMs),
		isWorkerLive: (turnExecutionId) => {
			// EXACT owner fence (§3.10.2): judge by the attempt's own worker
			// binding — the session's CURRENT binding may belong to a newer
			// worker and must not keep an old zombie alive. draining with a
			// valid lease counts live (finalizing providers); unreadable →
			// throw → defer.
			const attempt = attempts.getByTurnExecutionId(turnExecutionId);
			if (!attempt || !attempt.workerId) return false;
			const worker = workerStore.get(attempt.workerId);
			if (!worker) return false;
			if (worker.state === "retired" || worker.state === "stale") return false;
			return worker.leaseExpiresAt > clock();
		},
		processStartedAt: deps.processStartedAt ?? clock(),
		retryAnchorTtlMs: deps.retryAnchorTtlMs,
		settleMultiMention: (now) => {
			multiMentionOrchestrator.settleExpired(now);
		},
		recoverMultiMention: (now) => {
			multiMentionOrchestrator.recover(now);
		},
	};
	return {
		registry: deps.registry,
		threads,
		messages,
		attachments,
		readState,
		sessions,
		sessionArtifacts,
		sessionSeal,
		sessionHandoffs,
		credentials,
		drafts,
		multiMention,
		approvalStore,
		approvals,
		mentions,
		a2aTools,
		memoryTools,
		memoryCues,
		threadContext,
		multiMentionOrchestrator,
		loopGuard,
		control,
		records,
		turns,
		attempts,
		queue,
		tracker,
		telemetry,
		steer,
		steerRegistry,
		workerStore,
		bindings: bindingStore,
		pool,
		ingress,
		processor,
		startup: new TurnExecutionStartupReconciler(recoveryDeps),
		reaper: new InvocationOwnerReaper(recoveryDeps),
		recovery: new ResponseRecoveryService(settlementDeps),
		schedulerStore,
		scheduler,
		taskStore,
		taskEvents,
		tasks,
		prTracking,
		issueTracking,
		taskWait,
		taskWatcher,
		taskNudge,
		votes,
		holdStore,
		holds,
		holdCommands,
		changeBus: deps.changeBus,
	};
}
