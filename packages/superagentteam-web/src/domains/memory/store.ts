import type {
	MemoryCoverage,
	MemoryEvidenceKind,
	MemoryReadResult,
	MemoryRecentItem,
	MemorySearchHit,
	MemorySearchScope,
	MemoryStatusResult,
} from "@superagentteam/shared/types";
import { create } from "zustand";

import { type MemoryApi, memoryApi } from "./api.ts";

export type MemoryLoadStatus = "idle" | "loading" | "ready" | "error";

export interface MemoryListItem {
	anchor: string;
	kind: MemoryEvidenceKind;
	title: string;
	snippet: string;
	sourceRef: string;
	updatedAt: number;
	status?: string;
	stale: boolean;
	staleReasons: string[];
	match?: "fts" | "lexical_fallback";
	score?: number;
	threadId?: string;
	threadTitle?: string | null;
	authorKind?: string;
	authorId?: string;
	sessionId?: string;
	agentId?: string;
}

export interface MemoryResultsQuery {
	q?: string;
	scope?: MemorySearchScope;
	kind?: MemoryEvidenceKind;
}

export interface MemoryState {
	status: MemoryStatusResult | null;
	statusState: MemoryLoadStatus;
	statusError?: string;

	results: MemoryListItem[];
	resultsMode: "search" | "recent";
	resultsState: MemoryLoadStatus;
	resultsError?: string;
	resultsCoverage: MemoryCoverage | null;
	resultsDegraded: boolean;
	resultsQuery: string;

	detail: MemoryReadResult | null;
	detailState: MemoryLoadStatus;
	detailError?: string;

	loadStatus(): Promise<boolean>;
	loadResults(query?: MemoryResultsQuery): Promise<boolean>;
	loadDetail(anchor: string): Promise<boolean>;
	clearDetail(): void;
	refresh(query?: MemoryResultsQuery, anchor?: string | null): Promise<void>;
	reset(): void;
}

export interface MemoryStoreDeps {
	api: Pick<MemoryApi, "status" | "search" | "recent" | "read">;
}

function errorMessage(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function fromSearchHit(hit: MemorySearchHit): MemoryListItem {
	return {
		anchor: hit.anchor,
		kind: hit.kind,
		title: hit.title,
		snippet: hit.snippet,
		sourceRef: hit.sourceRef,
		updatedAt: hit.updatedAt,
		stale: hit.stale,
		staleReasons: [...hit.staleReasons],
		match: hit.match,
		score: hit.score,
		...(hit.threadId ? { threadId: hit.threadId } : {}),
	};
}

export function fromRecentItem(item: MemoryRecentItem): MemoryListItem {
	return {
		anchor: item.anchor,
		kind: item.kind,
		title: item.title,
		snippet: item.summary ?? "",
		sourceRef: item.sourceRef,
		updatedAt: item.updatedAt,
		status: item.status,
		stale: false,
		staleReasons: [],
		...(item.threadId ? { threadId: item.threadId } : {}),
		...(item.threadTitle !== undefined ? { threadTitle: item.threadTitle } : {}),
		...(item.authorKind ? { authorKind: item.authorKind } : {}),
		...(item.authorId ? { authorId: item.authorId } : {}),
		...(item.sessionId ? { sessionId: item.sessionId } : {}),
		...(item.agentId ? { agentId: item.agentId } : {}),
	};
}

export function createMemoryStore(deps: MemoryStoreDeps) {
	return create<MemoryState>((set) => {
		let statusSeq = 0;
		let resultsSeq = 0;
		let detailSeq = 0;

		const fetchStatus = async (): Promise<boolean> => {
			const seq = ++statusSeq;
			set({ statusState: "loading", statusError: undefined });
			try {
				const status = await deps.api.status();
				if (seq !== statusSeq) return false;
				set({ status, statusState: "ready", statusError: undefined });
				return true;
			} catch (error) {
				if (seq !== statusSeq) return false;
				set({ statusState: "error", statusError: errorMessage(error, "无法加载索引状态") });
				return false;
			}
		};

		const fetchResults = async (query: MemoryResultsQuery = {}): Promise<boolean> => {
			const seq = ++resultsSeq;
			const text = (query.q ?? "").trim();
			const scope: MemorySearchScope = query.scope ?? "all";
			set({ resultsState: "loading", resultsError: undefined });
			try {
				if (text !== "") {
					const response = await deps.api.search({
						q: text,
						scope,
						...(query.kind ? { kind: query.kind } : {}),
					});
					if (seq !== resultsSeq) return false;
					set({
						results: response.hits.map(fromSearchHit),
						resultsMode: "search",
						resultsQuery: text,
						resultsDegraded: response.degraded,
						resultsCoverage: response.coverage,
						resultsState: "ready",
						resultsError: undefined,
					});
					return true;
				}
				const response = await deps.api.recent({
					scope,
					...(query.kind ? { kind: query.kind } : {}),
				});
				if (seq !== resultsSeq) return false;
				set({
					results: response.items.map(fromRecentItem),
					resultsMode: "recent",
					resultsQuery: "",
					resultsDegraded: false,
					resultsCoverage: response.coverage,
					resultsState: "ready",
					resultsError: undefined,
				});
				return true;
			} catch (error) {
				if (seq !== resultsSeq) return false;
				set({ resultsState: "error", resultsError: errorMessage(error, "无法加载证据") });
				return false;
			}
		};

		const fetchDetail = async (anchor: string): Promise<boolean> => {
			const seq = ++detailSeq;
			set({ detailState: "loading", detailError: undefined });
			try {
				const detail = await deps.api.read(anchor);
				if (seq !== detailSeq) return false;
				set({ detail, detailState: "ready", detailError: undefined });
				return true;
			} catch (error) {
				if (seq !== detailSeq) return false;
				set({ detailState: "error", detailError: errorMessage(error, "无法读取证据") });
				return false;
			}
		};

		return {
			status: null,
			statusState: "idle",
			statusError: undefined,
			results: [],
			resultsMode: "recent",
			resultsState: "idle",
			resultsError: undefined,
			resultsCoverage: null,
			resultsDegraded: false,
			resultsQuery: "",
			detail: null,
			detailState: "idle",
			detailError: undefined,

			loadStatus: fetchStatus,
			loadResults: fetchResults,
			loadDetail: fetchDetail,

			clearDetail() {
				detailSeq += 1;
				set({ detail: null, detailState: "idle", detailError: undefined });
			},

			async refresh(query, anchor) {
				await Promise.all([
					fetchStatus(),
					fetchResults(query),
					anchor ? fetchDetail(anchor) : Promise.resolve(true),
				]);
			},

			reset() {
				statusSeq += 1;
				resultsSeq += 1;
				detailSeq += 1;
				set({
					status: null,
					statusState: "idle",
					statusError: undefined,
					results: [],
					resultsMode: "recent",
					resultsState: "idle",
					resultsError: undefined,
					resultsCoverage: null,
					resultsDegraded: false,
					resultsQuery: "",
					detail: null,
					detailState: "idle",
					detailError: undefined,
				});
			},
		};
	});
}

export const useMemoryStore = createMemoryStore({ api: memoryApi });
