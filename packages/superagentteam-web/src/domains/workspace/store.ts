import { create } from "zustand";

export interface WorkspaceUiState {
	threadId: string | null;
	open: boolean;
	toggle(threadId: string): void;
	openFor(threadId: string): void;
	close(): void;
}

export const useWorkspaceStore = create<WorkspaceUiState>((set) => ({
	threadId: null,
	open: false,
	toggle(threadId) {
		set((state) => (state.threadId === threadId ? { open: !state.open } : { threadId, open: true }));
	},
	openFor(threadId) {
		set({ threadId, open: true });
	},
	close() {
		set({ open: false });
	},
}));
