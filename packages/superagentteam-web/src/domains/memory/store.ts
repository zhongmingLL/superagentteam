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

import { type MemoryApi, type MemoryProject, memoryApi } from "./api.ts";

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
	projectPath?: string;
}

export interface MemoryState {
	status: MemoryStatusResult | null;
	statusState: MemoryLoadStatus;
	statusError?: string;

	projects: MemoryProject[];
	projectsState: MemoryLoadStatus;
	projectsError?: string;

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

	loadStatus(projectPath?: string): Promise<boolean>;
	loadProjects(): Promise<boolean>;
	loadResults(query?: MemoryResultsQuery): Promise<boolean>;
	loadDetail(anchor: string, projectPath?: string): Promise<boolean>;
	clearDetail(): void;
	refresh(query?: MemoryResultsQuery, anchor?: string | null, projectPath?: string | null): Promise<void>;
	reset(): void;
}

export interface MemoryStoreDeps {
	api: Pick<MemoryApi, "status" | "search" | "recent" | "read"> & Partial<Pick<MemoryApi, "projects">>;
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
		let projectsSeq = 0;

		const fetchStatus = async (projectPath?: string): Promise<boolean> => {
			const seq = ++statusSeq;
			set({ statusState: "loading", statusError: undefined });
			try {
				const status = await deps.api.status(projectPath ?? undefined);
				if (seq !== statusSeq) return false;
				set({ status, statusState: "ready", statusError: undefined });
				return true;
			} catch (error) {
				if (seq !== statusSeq) return false;
				set({ statusState: "error", statusError: errorMessage(error, "无法加载索引状态") });
				return false;
			}
		};

		const fetchProjects = async (): Promise<boolean> => {
			if (!deps.api.projects) return false;
			const seq = ++projectsSeq;
			set({ projectsState: "loading", projectsError: undefined });
			try {
				const result = await deps.api.projects();
				if (seq !== projectsSeq) return false;
				set({ projects: result.projects, projectsState: "ready", projectsError: undefined });
				return true;
			} catch (error) {
				if (seq !== projectsSeq) return false;
				set({ projectsState: "error", projectsError: errorMessage(error, "无法加载记忆项目") });
				return false;
			}
		};

		const fetchResults = async (query: MemoryResultsQuery = {}): Promise<boolean> => {
			const seq = ++resultsSeq;
			const text = (query.q ?? "").trim();
			const scope: MemorySearchScope = query.scope ?? "all";
			const projectPath = query.projectPath ?? undefined;
			set({ resultsState: "loading", resultsError: undefined });
			try {
				if (text !== "") {
					const response = await deps.api.search({
						q: text,
						scope,
						...(query.kind ? { kind: query.kind } : {}),
						...(projectPath ? { projectPath } : {}),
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
					...(projectPath ? { projectPath } : {}),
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

		const fetchDetail = async (anchor: string, projectPath?: string): Promise<boolean> => {
			const seq = ++detailSeq;
			set({ detailState: "loading", detailError: undefined });
			try {
				const detail = await deps.api.read(anchor, projectPath ?? undefined);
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
			projects: [],
			projectsState: "idle",
			projectsError: undefined,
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
			loadProjects: fetchProjects,
			loadResults: fetchResults,
			loadDetail: fetchDetail,

			clearDetail() {
				detailSeq += 1;
				set({ detail: null, detailState: "idle", detailError: undefined });
			},

			async refresh(query, anchor, projectPath) {
				const scoped: MemoryResultsQuery = {
					...(query ?? {}),
					...(projectPath ? { projectPath } : {}),
				};
				await Promise.all([
					fetchStatus(projectPath ?? undefined),
					fetchResults(scoped),
					anchor ? fetchDetail(anchor, projectPath ?? undefined) : Promise.resolve(true),
				]);
			},

			reset() {
				statusSeq += 1;
				resultsSeq += 1;
				detailSeq += 1;
				projectsSeq += 1;
				set({
					status: null,
					statusState: "idle",
					statusError: undefined,
					projects: [],
					projectsState: "idle",
					projectsError: undefined,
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
