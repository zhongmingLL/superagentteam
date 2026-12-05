import { create } from "zustand";

export interface NewThreadDialogState {
	open: boolean;
	/** Optional project path used by the project-group quick-create action. */
	presetProjectPath?: string;
	show(projectPath?: string): void;
	hide(): void;
}

export const useNewThreadDialog = create<NewThreadDialogState>((set) => ({
	open: false,
	presetProjectPath: undefined,
	show: (projectPath) => set({ open: true, presetProjectPath: projectPath }),
	hide: () => set({ open: false, presetProjectPath: undefined }),
}));
