import type { AgentStreamEvent } from "@superagentteam/shared/types";

export const CHANGE_TOPICS = ["messages", "queue", "live", "thread", "tasks"] as const;
export type ChangeTopic = (typeof CHANGE_TOPICS)[number];

export interface ThreadChangeEvent {
	threadId: string;
	topics: ChangeTopic[];
	at: number;
}

/** F028: ephemeral provider stream event, thread-scoped by the server envelope. */
export interface ThreadStreamEvent {
	threadId: string;
	event: AgentStreamEvent;
}

/** F113: agent-initiated Workspace navigation delivered over the thread SSE. */
export type ThreadNavigateAction = "open" | "reveal";

export interface ThreadNavigateEvent {
	threadId: string;
	requestId: string;
	action: ThreadNavigateAction;
	path: string;
	line?: number;
	at: number;
}

/** F114: agent-initiated localhost preview delivered over the thread SSE. */
export interface ThreadPreviewEvent {
	threadId: string;
	requestId: string;
	url: string;
	host: "localhost" | "127.0.0.1";
	port: number;
	path: string;
	at: number;
}

export interface ThreadEventHandlers {
	onReady: () => void;
	onChange: (event: ThreadChangeEvent) => void;
	onStream?: (event: ThreadStreamEvent) => void;
	onNavigate?: (event: ThreadNavigateEvent) => void;
	onPreview?: (event: ThreadPreviewEvent) => void;
	onError: () => void;
}

export interface EventSourceLike {
	addEventListener(type: string, listener: (event: Event) => void): void;
	removeEventListener(type: string, listener: (event: Event) => void): void;
	close(): void;
	onerror: ((event: Event) => void) | null;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

const topicSet = new Set<string>(CHANGE_TOPICS);

export function parseChangeEvent(data: unknown): ThreadChangeEvent | null {
	if (typeof data !== "string") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(data) as unknown;
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
	const value = parsed as Record<string, unknown>;
	if (typeof value.threadId !== "string" || typeof value.at !== "number" || !Array.isArray(value.topics)) return null;
	const topics: ChangeTopic[] = [];
	for (const topic of value.topics) {
		if (typeof topic !== "string" || !topicSet.has(topic)) continue;
		if (!topics.includes(topic as ChangeTopic)) topics.push(topic as ChangeTopic);
	}
	if (topics.length === 0) return null;
	return { threadId: value.threadId, topics, at: value.at };
}

export function parseStreamEvent(data: unknown): ThreadStreamEvent | null {
	if (typeof data !== "string") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(data) as unknown;
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
	const value = parsed as Record<string, unknown>;
	const event = value.event;
	if (typeof value.threadId !== "string" || typeof event !== "object" || event === null || Array.isArray(event)) {
		return null;
	}
	const record = event as Record<string, unknown>;
	if (
		typeof record.type !== "string" ||
		typeof record.seq !== "number" ||
		typeof record.agentId !== "string" ||
		typeof record.turnExecutionId !== "string" ||
		typeof record.timestamp !== "number"
	) {
		return null;
	}
	return { threadId: value.threadId, event: event as AgentStreamEvent };
}

export function parseNavigateEvent(data: unknown): ThreadNavigateEvent | null {
	if (typeof data !== "string") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(data) as unknown;
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
	const value = parsed as Record<string, unknown>;
	if (typeof value.threadId !== "string" || typeof value.requestId !== "string" || value.requestId === "") return null;
	if (value.action !== "open" && value.action !== "reveal") return null;
	if (typeof value.path !== "string" || value.path === "") return null;
	if (typeof value.at !== "number" || !Number.isFinite(value.at)) return null;
	if (value.line !== undefined) {
		if (typeof value.line !== "number" || !Number.isInteger(value.line) || value.line < 1) return null;
	}
	return {
		threadId: value.threadId,
		requestId: value.requestId,
		action: value.action,
		path: value.path,
		...(value.line !== undefined ? { line: value.line } : {}),
		at: value.at,
	};
}

export function parsePreviewEvent(data: unknown): ThreadPreviewEvent | null {
	if (typeof data !== "string") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(data) as unknown;
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
	const value = parsed as Record<string, unknown>;
	if (typeof value.threadId !== "string" || typeof value.requestId !== "string" || value.requestId === "") return null;
	if (value.host !== "localhost" && value.host !== "127.0.0.1") return null;
	if (typeof value.port !== "number" || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) {
		return null;
	}
	if (typeof value.path !== "string" || value.path === "") return null;
	if (typeof value.url !== "string" || value.url === "") return null;
	if (typeof value.at !== "number" || !Number.isFinite(value.at)) return null;
	return {
		threadId: value.threadId,
		requestId: value.requestId,
		url: value.url,
		host: value.host,
		port: value.port,
		path: value.path,
		at: value.at,
	};
}

function browserEventSource(url: string): EventSourceLike {
	const source = new EventSource(url);
	return {
		addEventListener: (type, listener) => source.addEventListener(type, listener as EventListener),
		removeEventListener: (type, listener) => source.removeEventListener(type, listener as EventListener),
		close: () => source.close(),
		set onerror(handler) {
			source.onerror = handler;
		},
		get onerror() {
			return source.onerror as ((event: Event) => void) | null;
		},
	};
}

export function connectThreadEvents(
	threadId: string,
	handlers: ThreadEventHandlers,
	createSource: EventSourceFactory = browserEventSource,
): () => void {
	const source = createSource(`/api/events?threadId=${encodeURIComponent(threadId)}`);
	let closed = false;
	const onReady = (): void => {
		if (!closed) handlers.onReady();
	};
	const onChange = (event: Event): void => {
		if (closed) return;
		const change = parseChangeEvent((event as MessageEvent).data);
		if (change && change.threadId === threadId) handlers.onChange(change);
	};
	const onStream = (event: Event): void => {
		if (closed) return;
		const stream = parseStreamEvent((event as MessageEvent).data);
		if (stream && stream.threadId === threadId) handlers.onStream?.(stream);
	};
	const onNavigate = (event: Event): void => {
		if (closed) return;
		const navigate = parseNavigateEvent((event as MessageEvent).data);
		if (navigate && navigate.threadId === threadId) handlers.onNavigate?.(navigate);
	};
	const onPreview = (event: Event): void => {
		if (closed) return;
		const preview = parsePreviewEvent((event as MessageEvent).data);
		if (preview && preview.threadId === threadId) handlers.onPreview?.(preview);
	};
	const onError = (): void => {
		if (!closed) handlers.onError();
	};
	source.addEventListener("ready", onReady);
	source.addEventListener("change", onChange);
	source.addEventListener("stream", onStream);
	source.addEventListener("navigate", onNavigate);
	source.addEventListener("preview", onPreview);
	source.onerror = onError;
	return () => {
		closed = true;
		source.removeEventListener("ready", onReady);
		source.removeEventListener("change", onChange);
		source.removeEventListener("stream", onStream);
		source.removeEventListener("navigate", onNavigate);
		source.removeEventListener("preview", onPreview);
		source.close();
	};
}
