import type {
	FeatureIndexResult,
	MissionHubFeature,
	MissionHubFeatureCounts,
	MissionHubWorkflowThread,
} from "@superagentteam/shared/types";
import { FeatureIndexError, readFeatureIndex } from "../feature-index/index.ts";

export interface ProjectFeatureResult {
	features: MissionHubFeature[];
	counts: MissionHubFeatureCounts;
	truncated: boolean;
	error: string | null;
}

export function emptyFeatureCounts(): MissionHubFeatureCounts {
	return { total: 0, shown: 0, active: 0, done: 0, unknown: 0 };
}

function featureStatusBucket(status: string | null): "active" | "done" | "unknown" {
	const normalized = (status ?? "").trim().toLowerCase();
	if (normalized === "") return "unknown";
	if (
		/^(done|implemented|superseded|archived|retired|complete|closed)\b/u.test(normalized) ||
		normalized.includes("archive") ||
		normalized.includes("shipped")
	) {
		return "done";
	}
	return "active";
}

export function readProjectFeatures(
	projectPath: string,
	workflowThreads: readonly MissionHubWorkflowThread[],
	limit: number,
): ProjectFeatureResult {
	const threadsByFeature = new Map<string, MissionHubWorkflowThread[]>();
	for (const thread of workflowThreads) {
		// F136: link the thread under every feature it carries; legacy rows fall back
		// to the single stage-bulletin featureId.
		const ids =
			thread.featureIds.length > 0 ? thread.featureIds : thread.featureId !== null ? [thread.featureId] : [];
		for (const featureId of new Set(ids)) {
			const list = threadsByFeature.get(featureId);
			if (list) list.push(thread);
			else threadsByFeature.set(featureId, [thread]);
		}
	}
	let index: FeatureIndexResult;
	try {
		index = readFeatureIndex(projectPath, { limit });
	} catch (error) {
		const message =
			error instanceof FeatureIndexError
				? error.message
				: `feature index unavailable: ${error instanceof Error ? error.message : String(error)}`;
		return { features: [], counts: emptyFeatureCounts(), truncated: false, error: message };
	}
	const entries = new Map(index.results.map((entry) => [entry.id, entry]));
	for (const featureId of threadsByFeature.keys()) {
		if (entries.has(featureId)) continue;
		try {
			const single = readFeatureIndex(projectPath, { featureId, limit: 1 });
			const entry = single.results[0];
			if (entry) entries.set(entry.id, entry);
		} catch {
			// The main index read already succeeded; an unreadable linked feature stays out of the list.
		}
	}
	const features: MissionHubFeature[] = [...entries.values()].map((entry) => ({
		id: entry.id,
		title: entry.title,
		status: entry.status,
		backlogStatus: entry.backlogStatus,
		owner: entry.owner,
		updated: entry.updated,
		docPath: entry.docPath,
		relatedFeatures: [...entry.relatedFeatures],
		threads: [...(threadsByFeature.get(entry.id) ?? [])],
	}));
	const rank = (feature: MissionHubFeature): number => {
		const linkedRank = feature.threads.length > 0 ? 0 : 2;
		const statusRank = featureStatusBucket(feature.status) === "active" ? 0 : 1;
		return linkedRank + statusRank;
	};
	features.sort((left, right) => rank(left) - rank(right) || right.id.localeCompare(left.id));
	const truncated = index.truncated || features.length > limit;
	const shownFeatures = features.slice(0, limit);
	const counts: MissionHubFeatureCounts = {
		total: index.total,
		shown: shownFeatures.length,
		active: 0,
		done: 0,
		unknown: 0,
	};
	for (const feature of shownFeatures) counts[featureStatusBucket(feature.status)] += 1;
	return { features: shownFeatures, counts, truncated, error: null };
}
