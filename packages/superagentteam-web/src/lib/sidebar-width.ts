import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from "react";

export const SIDEBAR_WIDTH_KEY = "superagentteam:sidebar:width";
export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_DEFAULT_WIDTH = 260;

export function clampSidebarWidth(value: number): number {
	return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(value)));
}

function readSidebarWidth(): number {
	try {
		const raw = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
		const parsed = raw === null ? Number.NaN : Number(raw);
		return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : SIDEBAR_DEFAULT_WIDTH;
	} catch {
		return SIDEBAR_DEFAULT_WIDTH;
	}
}

function writeSidebarWidth(value: number): void {
	try {
		window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(clampSidebarWidth(value)));
	} catch {
		// Storage may be unavailable; resizing still works in this session.
	}
}

export interface SharedSidebarWidth {
	width: number;
	startResize(event: ReactMouseEvent<HTMLElement>): void;
	resetWidth(): void;
}

/**
 * One persisted list-column width shared by ThreadSidebar and SettingsPage.
 * The storage event keeps other tabs in sync; same-tab routes read the value on mount.
 */
export function useSharedSidebarWidth(): SharedSidebarWidth {
	const [width, setWidth] = useState(readSidebarWidth);
	const widthRef = useRef(width);
	const stopRef = useRef<(() => void) | null>(null);
	widthRef.current = width;

	useEffect(() => {
		const onStorage = (event: StorageEvent): void => {
			if (event.key !== SIDEBAR_WIDTH_KEY || event.newValue === null) return;
			const parsed = Number(event.newValue);
			if (Number.isFinite(parsed)) setWidth(clampSidebarWidth(parsed));
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);

	useEffect(() => {
		return () => stopRef.current?.();
	}, []);

	const startResize = (event: ReactMouseEvent<HTMLElement>): void => {
		event.preventDefault();
		stopRef.current?.();
		const startX = event.clientX;
		const startWidth = widthRef.current;
		const move = (moveEvent: MouseEvent): void => {
			const next = clampSidebarWidth(startWidth + moveEvent.clientX - startX);
			widthRef.current = next;
			setWidth(next);
		};
		const stop = (): void => {
			window.removeEventListener("mousemove", move);
			window.removeEventListener("mouseup", stop);
			stopRef.current = null;
			writeSidebarWidth(widthRef.current);
		};
		stopRef.current = stop;
		window.addEventListener("mousemove", move);
		window.addEventListener("mouseup", stop);
	};

	const resetWidth = (): void => {
		widthRef.current = SIDEBAR_DEFAULT_WIDTH;
		setWidth(SIDEBAR_DEFAULT_WIDTH);
		writeSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
	};

	return { width, startResize, resetWidth };
}
