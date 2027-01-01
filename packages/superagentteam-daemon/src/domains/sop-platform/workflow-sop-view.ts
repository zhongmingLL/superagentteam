import type {
	FeatureIndexEntry,
	ReviewRequestRecord,
	ReviewVerdictRecord,
	SopGateRecord,
	StoredMessage,
	Thread,
	TurnExecution,
	WorkflowGateDecisionView,
	WorkflowReviewRequestView,
	WorkflowReviewView,
	WorkflowRoleCount,
	WorkflowRoleFlow,
	WorkflowSopView,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";

import { FEATURE_INDEX_MAX_LIMIT, readFeatureIndex } from "../feature-index/index.ts";
import { resolveProjectProfile } from "./project-profile.ts";
import { buildWorkflowRuleEvaluation } from "./sop-rule-eval.ts";
import { materializeWorkflowChecks } from "./workflow-checks.ts";

export interface WorkflowSopGateHistoryEntry {
	messageId: string;
	gate: SopGateRecord;
	/** F145 follow-up round 2: gate message body (feature attribution fallback). */
	content?: string;
}

export interface BuildWorkflowSopViewInput {
	thread: Thread;
	recentMessages: readonly StoredMessage[];
	/** F145: all-time gate records for the thread (drives `gateCounts`). */
	gateHistory?: readonly WorkflowSopGateHistoryEntry[];
	/** F145 follow-up: all turn executions for the thread (drives `roleFlow`). */
	turns?: readonly TurnExecution[];
	now: number;
}

function sortedRoleCounts(counts: Map<string | null, number>): WorkflowRoleCount[] {
	return [...counts.entries()]
		.map(([role, count]) => ({ role, count }))
		.sort((left, right) => {
			if (right.count !== left.count) return right.count - left.count;
			if (left.role === right.role) return 0;
			if (left.role === null) return 1;
			if (right.role === null) return -1;
			return left.role.localeCompare(right.role);
		});
}

const FEATURE_EVIDENCE_PATTERN = /(?:^|[/:])docs\/features\/(F\d{3}[a-z]?)(?:[-./]|$)/i;
const FEATURE_TOKEN_PATTERN = /\b(F\d{3}[a-z]?)\b/gi;

function normalizeFeatureToken(raw: string): string {
	const match = /^F(\d{3})([a-z])?$/i.exec(raw.trim());
	return match ? `F${match[1]}${(match[2] ?? "").toLowerCase()}` : raw.trim().toUpperCase();
}

/**
 * F145 follow-up round 2: attribute a gate record to a thread feature.
 * Order: structured `gate.featureId` (new records) → evidence ref pointing at a feature doc
 * (`file:docs/features/F018-…`) → first `Fxxx` token in the gate message body that is a thread feature.
 */
function resolveGateFeatureId(
	gate: SopGateRecord,
	content: string | undefined,
	featureIds: readonly string[],
): string | null {
	const allowed = new Set(featureIds);
	const accept = (candidate: string | null | undefined): string | null => {
		if (!candidate) return null;
		const normalized = normalizeFeatureToken(candidate);
		if (allowed.size > 0) return allowed.has(normalized) ? normalized : null;
		return normalized;
	};
	const explicit = accept(typeof gate.featureId === "string" ? gate.featureId : null);
	if (explicit) return explicit;
	for (const ref of gate.evidenceRefs ?? []) {
		const match = FEATURE_EVIDENCE_PATTERN.exec(ref);
		if (!match) continue;
		const fromRef = accept(match[1]);
		if (fromRef) return fromRef;
	}
	if (content) {
		FEATURE_TOKEN_PATTERN.lastIndex = 0;
		for (const match of content.matchAll(FEATURE_TOKEN_PATTERN)) {
			const fromBody = accept(match[1]);
			if (fromBody) return fromBody;
		}
	}
	return null;
}

function buildRoleFlow(turns: readonly TurnExecution[], stageOrder: readonly string[]): WorkflowRoleFlow {
	const stageCounts = new Map<string | null, Map<string | null, number>>();
	const roleTotals = new Map<string | null, number>();
	let totalTurns = 0;
	let degradedTurns = 0;
	for (const turn of turns) {
		const trace = turn.sopTrace ?? null;
		const stage = trace?.stageHint ?? null;
		const role = trace?.actingRole ?? null;
		totalTurns += 1;
		if (trace?.degraded) degradedTurns += 1;
		roleTotals.set(role, (roleTotals.get(role) ?? 0) + 1);
		const byRole = stageCounts.get(stage) ?? new Map<string | null, number>();
		byRole.set(role, (byRole.get(role) ?? 0) + 1);
		stageCounts.set(stage, byRole);
	}
	const order = new Map<string, number>();
	for (const [index, stage] of stageOrder.entries()) order.set(stage, index);
	const stageKeys = [...stageCounts.keys()].sort((left, right) => {
		if (left === right) return 0;
		if (left === null) return 1;
		if (right === null) return -1;
		const leftIndex = order.get(left);
		const rightIndex = order.get(right);
		if (leftIndex !== undefined && rightIndex !== undefined) return leftIndex - rightIndex;
		if (leftIndex !== undefined) return -1;
		if (rightIndex !== undefined) return 1;
		return left.localeCompare(right);
	});
	return {
		totalTurns,
		degradedTurns,
		stages: stageKeys.map((stage) => {
			const roles = sortedRoleCounts(stageCounts.get(stage)!);
			return { stage, total: roles.reduce((sum, entry) => sum + entry.count, 0), roles };
		}),
		roles: sortedRoleCounts(roleTotals),
	};
}

/**
 * F145: shared read-only workflow board projection over a thread's SOP binding, stage
 * bulletin, gate decisions, review state and advisory rule evaluation. Backs both the
 * `superagentteam_get_workflow_sop` A2A tool and `GET /api/threads/:threadId/workflow-sop`.
 */
export function buildWorkflowSopView({
	thread,
	recentMessages,
	gateHistory,
	turns,
	now,
}: BuildWorkflowSopViewInput): WorkflowSopView {
	const binding = thread.sopBinding;
	const definition = binding
		? SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID]
		: undefined;
	let sop: WorkflowSopView["sop"] = null;
	if (binding) {
		sop = {
			sopDefinitionId: binding.sopDefinitionId,
			sopVersion: binding.sopVersion,
			sopRevision: binding.sopRevision,
			status: binding.status,
			stages: definition ? [...(definition.stages as readonly string[])] : [],
			gates: definition ? [...(definition.gates as readonly string[])] : [],
			roleAssignments: binding.roleAssignments ?? {},
		};
	}
	const bulletin = binding?.bulletin ?? null;
	const checks = materializeWorkflowChecks(bulletin?.checks);
	const featureIds: string[] = [];
	for (const id of [...(thread.featureIds ?? []), ...(bulletin?.featureId ? [bulletin.featureId] : [])]) {
		if (typeof id === "string" && id !== "" && !featureIds.includes(id)) featureIds.push(id);
	}
	let features: FeatureIndexEntry[] = [];
	if (featureIds.length > 0 && thread.projectPath.trim() !== "") {
		try {
			const indexed = readFeatureIndex(thread.projectPath, { limit: FEATURE_INDEX_MAX_LIMIT });
			const byId = new Map(indexed.results.map((entry) => [entry.id, entry]));
			for (const id of featureIds) {
				let entry = byId.get(id);
				if (!entry) {
					try {
						entry = readFeatureIndex(thread.projectPath, { featureId: id }).results.find(
							(item) => item.id === id,
						);
					} catch {
						entry = undefined;
					}
				}
				if (entry) features.push(entry);
			}
		} catch {
			features = [];
		}
	}
	const feature = features.find((entry) => entry.id === bulletin?.featureId) ?? null;
	const gateByGateId = new Map<string, WorkflowGateDecisionView>();
	const reviewRequests = new Map<string, ReviewRequestRecord & { messageId: string }>();
	const reviewAcks = new Set<string>();
	const reviewVerdicts = new Map<string, ReviewVerdictRecord & { messageId: string }>();
	let latestVerdict: (ReviewVerdictRecord & { messageId: string }) | null = null;
	for (const message of recentMessages) {
		const gate = message.extra?.sopGate;
		if (gate && typeof gate.gateId === "string") {
			gateByGateId.set(gate.gateId, {
				gateId: gate.gateId,
				decision: gate.decision,
				signerAgentId: gate.signerAgentId,
				signerRole: gate.signerRole,
				exactRevision: gate.exactRevision,
				recordedAt: gate.recordedAt,
				messageId: message.id,
				evidenceRefs: Array.isArray(gate.evidenceRefs) ? gate.evidenceRefs : [],
				featureId: resolveGateFeatureId(gate, message.content, featureIds),
			});
		}
		const request = message.extra?.reviewRequest;
		if (request) reviewRequests.set(request.requestId, { ...request, messageId: message.id });
		const ack = message.extra?.reviewAck;
		if (ack) reviewAcks.add(ack.requestId);
		const verdict = message.extra?.reviewVerdict;
		if (verdict) {
			const view = { ...verdict, messageId: message.id };
			reviewVerdicts.set(verdict.requestId, view);
			latestVerdict = view;
		}
	}
	const latestGates = [...gateByGateId.values()]
		.sort((left, right) => right.recordedAt - left.recordedAt || left.gateId.localeCompare(right.gateId))
		.slice(0, 20);
	let latestRequest: WorkflowReviewRequestView | null = null;
	for (const request of reviewRequests.values()) {
		const status = reviewVerdicts.has(request.requestId)
			? "verdicted"
			: reviewAcks.has(request.requestId)
				? "acknowledged"
				: "pending";
		latestRequest = { ...request, status };
	}
	const review: WorkflowReviewView = { latestRequest, latestVerdict };
	const ruleEvaluation =
		binding?.status === "active" && definition
			? buildWorkflowRuleEvaluation(definition, [...recentMessages], now)
			: undefined;
	const projectProfileResolution =
		binding?.status === "active" && thread.projectPath.trim() !== ""
			? resolveProjectProfile(thread.projectPath)
			: null;
	const projectProfile =
		projectProfileResolution?.available && projectProfileResolution.profile
			? projectProfileResolution.profile
			: undefined;
	const gateCounts: Record<string, number> = {};
	for (const entry of gateHistory ?? []) {
		const gateId = entry.gate?.gateId;
		if (typeof gateId !== "string" || gateId === "") continue;
		gateCounts[gateId] = (gateCounts[gateId] ?? 0) + 1;
	}
	const gateDecisionsByFeature: Record<string, WorkflowGateDecisionView[]> = {};
	const gateCountsByFeature: Record<string, Record<string, number>> = {};
	const perFeatureLatest = new Map<string, Map<string, WorkflowGateDecisionView>>();
	for (const entry of gateHistory ?? []) {
		const gate = entry.gate;
		if (!gate || typeof gate.gateId !== "string" || gate.gateId === "") continue;
		const featureId = resolveGateFeatureId(gate, entry.content, featureIds);
		if (!featureId) continue;
		const counts = gateCountsByFeature[featureId] ?? {};
		counts[gate.gateId] = (counts[gate.gateId] ?? 0) + 1;
		gateCountsByFeature[featureId] = counts;
		const byGate = perFeatureLatest.get(featureId) ?? new Map<string, WorkflowGateDecisionView>();
		const current = byGate.get(gate.gateId);
		if (!current || gate.recordedAt >= current.recordedAt) {
			byGate.set(gate.gateId, {
				gateId: gate.gateId,
				decision: gate.decision,
				signerAgentId: gate.signerAgentId,
				signerRole: gate.signerRole,
				exactRevision: gate.exactRevision,
				recordedAt: gate.recordedAt,
				messageId: entry.messageId,
				evidenceRefs: Array.isArray(gate.evidenceRefs) ? gate.evidenceRefs : [],
				featureId,
			});
		}
		perFeatureLatest.set(featureId, byGate);
	}
	for (const [featureId, byGate] of perFeatureLatest) {
		gateDecisionsByFeature[featureId] = [...byGate.values()].sort(
			(left, right) => right.recordedAt - left.recordedAt || left.gateId.localeCompare(right.gateId),
		);
	}
	const roleFlow = turns
		? buildRoleFlow(turns, (definition?.stages as readonly string[] | undefined) ?? [])
		: undefined;
	return {
		threadId: thread.id,
		sop,
		bulletin,
		checks,
		feature,
		...(features.length > 0 ? { features } : {}),
		latestGates,
		review,
		...(ruleEvaluation ? { ruleEvaluation } : {}),
		...(projectProfile ? { projectProfile } : {}),
		...(gateHistory ? { gateCounts } : {}),
		...(Object.keys(gateDecisionsByFeature).length > 0 ? { gateDecisionsByFeature, gateCountsByFeature } : {}),
		...(roleFlow ? { roleFlow } : {}),
	};
}
