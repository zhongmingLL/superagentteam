import { create } from "zustand";

export type WorkspaceRailSection = "files" | "sessions" | "observability";

export interface WorkspaceUiState {
	threadId: string | null;
	open: boolean;
	section: WorkspaceRailSection;
	pendingOpen: { path: string; line?: number } | null;
	toggle(threadId: string): void;
	openFor(threadId: string, section?: WorkspaceRailSection): void;
	setSection(section: WorkspaceRailSection): void;
	requestOpen(path: string, line?: number): void;
	consumePendingOpen(): void;
	close(): void;
}

export const useWorkspaceStore = create<WorkspaceUiState>((set) => ({
	threadId: null,
	open: false,
	section: "files",
	pendingOpen: null,
	toggle(threadId) {
		set((state) => (state.threadId === threadId ? { open: !state.open } : { threadId, open: true }));
	},
	openFor(threadId, section) {
		set((state) => ({ threadId, open: true, section: section ?? state.section }));
	},
	setSection(section) {
		set({ section });
	},
	requestOpen(path, line) {
		set({ pendingOpen: { path, line } });
	},
	consumePendingOpen() {
		set({ pendingOpen: null });
	},
	close() {
		set({ open: false, pendingOpen: null });
	},
}));
