import { create } from "zustand";
import { ApiError } from "@/lib/api/client";

import { type HoldsApi, type HoldView, holdsApi } from "./api.ts";

export type HoldsStatus = "idle" | "loading" | "ready" | "error";

export interface HoldsState {
	threadId: string | null;
	holds: HoldView[];
	status: HoldsStatus;
	error?: string;
	load(threadId: string): Promise<boolean>;
	refresh(): Promise<boolean>;
	cancel(holdId: string): Promise<void>;
	reset(): void;
}

export interface HoldsStoreDeps {
	api: Pick<HoldsApi, "list" | "cancel">;
}

function messageOf(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createHoldsStore(deps: HoldsStoreDeps) {
	return create<HoldsState>((set, get) => {
		let requestSeq = 0;

		const fetchSnapshot = async (threadId: string): Promise<boolean> => {
			const seq = ++requestSeq;
			try {
				const response = await deps.api.list(threadId, "active");
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				set({ holds: response.holds, status: "ready", error: undefined });
				return true;
			} catch (error) {
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				set({
					status: get().holds.length === 0 ? "error" : "ready",
					error: messageOf(error, "无法加载等待状态"),
				});
				return false;
			}
		};

		return {
			threadId: null,
			holds: [],
			status: "idle",
			error: undefined,

			async load(threadId) {
				if (get().threadId !== threadId) {
					set({ threadId, holds: [], status: "loading", error: undefined });
				}
				return fetchSnapshot(threadId);
			},

			async refresh() {
				const threadId = get().threadId;
				if (!threadId) return true;
				return fetchSnapshot(threadId);
			},

			async cancel(holdId) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				try {
					await deps.api.cancel(threadId, holdId);
				} catch (error) {
					if (error instanceof ApiError && error.code === "hold_not_cancelable") {
						await fetchSnapshot(threadId);
						throw new Error("这个等待已经结束，不能取消");
					}
					throw error;
				}
				await fetchSnapshot(threadId);
			},

			reset() {
				requestSeq += 1;
				set({ threadId: null, holds: [], status: "idle", error: undefined });
			},
		};
	});
}

export const useHoldsStore = createHoldsStore({ api: holdsApi });
