import type { CustodyListEntry } from "@superagentteam/shared/types";
import { create } from "zustand";

import { type CustodyApi, type CustodyListQuery, type CustodyStatusFilter, custodyApi } from "./api.ts";

const GLOBAL_CUSTODY_LIMIT = 100;

export type CustodyLoadStatus = "idle" | "loading" | "ready" | "error";

export interface CustodyQuery extends Omit<CustodyListQuery, "limit"> {
	status?: CustodyStatusFilter;
}

export interface CustodyState {
	entries: CustodyListEntry[];
	total: number;
	status: CustodyLoadStatus;
	error?: string;
	query: CustodyQuery;
	load(query?: CustodyQuery): Promise<boolean>;
	refresh(): Promise<boolean>;
	reset(): void;
}

export interface CustodyStoreDeps {
	api: Pick<CustodyApi, "listGlobal">;
}

function messageOf(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createCustodyStore(deps: CustodyStoreDeps) {
	return create<CustodyState>((set, get) => {
		let requestSeq = 0;

		const fetchCustody = async (query: CustodyQuery): Promise<boolean> => {
			const seq = ++requestSeq;
			set({ query, status: "loading", error: undefined });
			try {
				const response = await deps.api.listGlobal({ ...query, limit: GLOBAL_CUSTODY_LIMIT });
				if (seq !== requestSeq) return false;
				set({ entries: response.entries, total: response.total, status: "ready", error: undefined });
				return true;
			} catch (error) {
				if (seq !== requestSeq) return false;
				set({ status: "error", error: messageOf(error, "无法加载球权") });
				return false;
			}
		};

		return {
			entries: [],
			total: 0,
			status: "idle",
			error: undefined,
			query: {},

			load(query = {}) {
				return fetchCustody(query);
			},

			refresh() {
				return fetchCustody(get().query);
			},

			reset() {
				requestSeq += 1;
				set({ entries: [], total: 0, status: "idle", error: undefined, query: {} });
			},
		};
	});
}

export const useCustodyStore = createCustodyStore({ api: custodyApi });
