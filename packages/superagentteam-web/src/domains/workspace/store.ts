import type { ThreadArtifactScope, ThreadArtifactType } from "@superagentteam/shared/types";
import { create } from "zustand";

import type { PreviewHost } from "@/domains/preview/url";

export type WorkspaceSurface =
	| "home"
	| "files"
	| "artifacts"
	| "sessions"
	| "observability"
	| "trajectory"
	| "changes"
	| "git"
	| "preview"
	| "tasks"
	| "sop";

export interface TrajectoryFocus {
	threadId: string;
	messageId?: string;
	invocationId?: string;
	nonce: number;
}

export interface PreviewTargetState {
	url: string;
	host: PreviewHost;
	port: number;
	path: string;
	requestId?: string;
	nonce: number;
}

export type ArtifactFilter = "all" | ThreadArtifactType;

const DEFAULT_WIDTH = 420;
const MIN_WIDTH = 320;
const MAX_WIDTH = 760;
const WIDTH_KEY = "superagentteam:workspace-width";

function readWidth(): number {
	try {
		const raw = Number(window.localStorage.getItem(WIDTH_KEY));
		if (Number.isFinite(raw) && raw >= MIN_WIDTH && raw <= MAX_WIDTH) return raw;
	} catch {
		// Storage can be unavailable in privacy modes.
	}
	return DEFAULT_WIDTH;
}

function writeWidth(width: number): void {
	try {
		window.localStorage.setItem(WIDTH_KEY, String(width));
	} catch {
		// Ignore storage failures; the in-memory width still works.
	}
}

export interface WorkspaceUiState {
	threadId: string | null;
	open: boolean;
	surfaces: WorkspaceSurface[];
	activeSurface: WorkspaceSurface;
	fullscreen: boolean;
	width: number;
	pendingOpen: { path: string; line?: number } | null;
	pendingReveal: string | null;
	previewTarget: PreviewTargetState | null;
	trajectoryFocus: TrajectoryFocus | null;
	artifactsScope: ThreadArtifactScope;
	artifactsFilter: ArtifactFilter;
	artifactsQuery: string;
	artifactsSelectedId: string | null;
	toggle(threadId: string): void;
	openFor(threadId: string, surface?: WorkspaceSurface): void;
	retarget(threadId: string): void;
	openTrajectory(threadId: string, focus?: Omit<TrajectoryFocus, "threadId" | "nonce">): void;
	openSurface(surface: WorkspaceSurface): void;
	closeSurface(surface: WorkspaceSurface): void;
	setActiveSurface(surface: WorkspaceSurface): void;
	setFullscreen(fullscreen: boolean): void;
	setWidth(width: number): void;
	requestOpen(path: string, line?: number): void;
	consumePendingOpen(): void;
	requestReveal(path: string): void;
	consumePendingReveal(): void;
	openPreview(threadId: string, target: Omit<PreviewTargetState, "nonce">): void;
	clearPreview(): void;
	setArtifactsScope(scope: ThreadArtifactScope): void;
	setArtifactsFilter(filter: ArtifactFilter): void;
	setArtifactsQuery(query: string): void;
	setArtifactsSelectedId(id: string | null): void;
	close(): void;
}

export const useWorkspaceStore = create<WorkspaceUiState>((set) => ({
	threadId: null,
	open: false,
	surfaces: [],
	activeSurface: "home",
	fullscreen: false,
	width: readWidth(),
	pendingOpen: null,
	pendingReveal: null,
	previewTarget: null,
	trajectoryFocus: null,
	artifactsScope: "thread",
	artifactsFilter: "all",
	artifactsQuery: "",
	artifactsSelectedId: null,
	toggle(threadId) {
		set((state) => {
			if (state.threadId === threadId) {
				return state.open ? { open: false, trajectoryFocus: null } : { open: true, activeSurface: "home" };
			}
			return { threadId, open: true, activeSurface: "home", surfaces: [], trajectoryFocus: null };
		});
	},
	openFor(threadId, surface = "files") {
		set((state) => ({
			threadId,
			open: true,
			activeSurface: surface,
			trajectoryFocus: state.threadId === threadId ? state.trajectoryFocus : null,
			surfaces:
				state.threadId !== threadId
					? surface === "home"
						? []
						: [surface]
					: surface !== "home" && !state.surfaces.includes(surface)
						? [...state.surfaces, surface]
						: state.surfaces,
		}));
	},
	retarget(threadId) {
		set({
			threadId,
			open: true,
			pendingOpen: null,
			pendingReveal: null,
			previewTarget: null,
			trajectoryFocus: null,
		});
	},
	openTrajectory(threadId, focus = {}) {
		set((state) => {
			const sameThread = state.threadId === threadId;
			const surfaces = sameThread ? state.surfaces : [];
			return {
				threadId,
				open: true,
				activeSurface: "trajectory" as const,
				surfaces: surfaces.includes("trajectory") ? surfaces : [...surfaces, "trajectory" as const],
				trajectoryFocus: { threadId, ...focus, nonce: (state.trajectoryFocus?.nonce ?? 0) + 1 },
			};
		});
	},
	openSurface(surface) {
		set((state) => ({
			activeSurface: surface,
			trajectoryFocus: surface === "trajectory" ? null : state.trajectoryFocus,
			surfaces:
				surface !== "home" && !state.surfaces.includes(surface) ? [...state.surfaces, surface] : state.surfaces,
		}));
	},
	closeSurface(surface) {
		set((state) => {
			const surfaces = state.surfaces.filter((item) => item !== surface);
			if (state.activeSurface !== surface) return { surfaces };
			const index = state.surfaces.indexOf(surface);
			const next = surfaces[index] ?? surfaces[index - 1] ?? "home";
			return {
				surfaces,
				activeSurface: next,
				trajectoryFocus: surface === "trajectory" ? null : state.trajectoryFocus,
			};
		});
	},
	setActiveSurface(surface) {
		set({ activeSurface: surface });
	},
	setFullscreen(fullscreen) {
		set({ fullscreen });
	},
	setWidth(width) {
		const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(width)));
		writeWidth(next);
		set({ width: next });
	},
	requestOpen(path, line) {
		set({ pendingOpen: { path, line } });
	},
	consumePendingOpen() {
		set({ pendingOpen: null });
	},
	requestReveal(path) {
		set({ pendingReveal: path });
	},
	consumePendingReveal() {
		set({ pendingReveal: null });
	},
	openPreview(threadId, target) {
		set((state) => {
			const sameThread = state.threadId === threadId;
			const surfaces = sameThread ? state.surfaces : [];
			return {
				threadId,
				open: true,
				activeSurface: "preview" as const,
				surfaces: surfaces.includes("preview") ? surfaces : [...surfaces, "preview" as const],
				previewTarget: { ...target, nonce: (state.previewTarget?.nonce ?? 0) + 1 },
				pendingOpen: sameThread ? state.pendingOpen : null,
				pendingReveal: sameThread ? state.pendingReveal : null,
			};
		});
	},
	clearPreview() {
		set({ previewTarget: null });
	},
	setArtifactsScope(scope) {
		set({ artifactsScope: scope, artifactsSelectedId: null });
	},
	setArtifactsFilter(filter) {
		set({ artifactsFilter: filter });
	},
	setArtifactsQuery(query) {
		set({ artifactsQuery: query });
	},
	setArtifactsSelectedId(id) {
		set({ artifactsSelectedId: id });
	},
	close() {
		set({
			open: false,
			fullscreen: false,
			pendingOpen: null,
			pendingReveal: null,
			previewTarget: null,
			trajectoryFocus: null,
		});
	},
}));
