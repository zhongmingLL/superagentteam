import type { AgentStreamEvent } from "@superagentteam/shared/types";

export type ChangeTopic = "messages" | "queue" | "live" | "thread" | "tasks";

export interface ChangeEvent {
	threadId: string;
	topics: ChangeTopic[];
	at: number;
}

export type ChangeListener = (event: ChangeEvent) => void;

/** F028: ephemeral per-turn provider events. Never persisted; subscribers only. */
export interface StreamEvent {
	threadId: string;
	event: AgentStreamEvent;
}

export type StreamListener = (event: StreamEvent) => void;

/** F113: agent-initiated Workspace navigation delivered to the Hub. */
export type WorkspaceNavigateAction = "open" | "reveal";

export interface WorkspaceNavigateEvent {
	threadId: string;
	requestId: string;
	action: WorkspaceNavigateAction;
	path: string;
	line?: number;
	at: number;
}

export type WorkspaceNavigateListener = (event: WorkspaceNavigateEvent) => void;

export interface WorkspaceNavigateAck {
	status: "applied" | "queued" | "blocked";
	reason?: string;
}

interface NavigateAckWaiter {
	threadId: string;
	resolve: (ack: WorkspaceNavigateAck | null) => void;
	timer: ReturnType<typeof setTimeout>;
}

/** F114: agent-initiated localhost preview delivered to the Hub preview panel. */
export type PreviewHost = "localhost" | "127.0.0.1";

export interface PreviewOpenEvent {
	threadId: string;
	requestId: string;
	url: string;
	host: PreviewHost;
	port: number;
	path: string;
	at: number;
}

export type PreviewOpenListener = (event: PreviewOpenEvent) => void;

export interface PreviewOpenAck {
	status: "applied" | "queued" | "blocked";
	reason?: string;
}

interface PreviewAckWaiter {
	threadId: string;
	resolve: (ack: PreviewOpenAck | null) => void;
	timer: ReturnType<typeof setTimeout>;
}

/**
 * In-process invalidation bus. It carries no truth: listeners must refetch the
 * HTTP read model after receiving an event.
 */
export class ChangeBus {
	private readonly listeners = new Map<string, Set<ChangeListener>>();
	private readonly streamListeners = new Map<string, Set<StreamListener>>();
	private readonly navigateListeners = new Map<string, Set<WorkspaceNavigateListener>>();
	private readonly navigateAcks = new Map<string, NavigateAckWaiter>();
	private readonly previewListeners = new Map<string, Set<PreviewOpenListener>>();
	private readonly previewAcks = new Map<string, PreviewAckWaiter>();

	subscribe(threadId: string, listener: ChangeListener): () => void {
		let listeners = this.listeners.get(threadId);
		if (!listeners) {
			listeners = new Set();
			this.listeners.set(threadId, listeners);
		}
		listeners.add(listener);
		return () => {
			const current = this.listeners.get(threadId);
			if (!current) return;
			current.delete(listener);
			if (current.size === 0) this.listeners.delete(threadId);
		};
	}

	publish(threadId: string, topics: readonly ChangeTopic[], at = Date.now()): void {
		const unique = [...new Set(topics)];
		if (unique.length === 0) return;
		const event: ChangeEvent = { threadId, topics: unique, at };
		for (const listener of [...(this.listeners.get(threadId) ?? [])]) {
			try {
				listener(event);
			} catch {
				// One broken stream must not hide changes from other subscribers.
			}
		}
	}

	subscribeStream(threadId: string, listener: StreamListener): () => void {
		let listeners = this.streamListeners.get(threadId);
		if (!listeners) {
			listeners = new Set();
			this.streamListeners.set(threadId, listeners);
		}
		listeners.add(listener);
		return () => {
			const current = this.streamListeners.get(threadId);
			if (!current) return;
			current.delete(listener);
			if (current.size === 0) this.streamListeners.delete(threadId);
		};
	}

	publishStream(threadId: string, event: AgentStreamEvent): void {
		const listeners = this.streamListeners.get(threadId);
		if (!listeners) return;
		const payload: StreamEvent = { threadId, event };
		for (const listener of [...listeners]) {
			try {
				listener(payload);
			} catch {
				// One broken stream must not hide events from other subscribers.
			}
		}
	}

	subscriberCount(threadId: string): number {
		return this.listeners.get(threadId)?.size ?? 0;
	}

	streamSubscriberCount(threadId: string): number {
		return this.streamListeners.get(threadId)?.size ?? 0;
	}

	subscribeNavigate(threadId: string, listener: WorkspaceNavigateListener): () => void {
		let listeners = this.navigateListeners.get(threadId);
		if (!listeners) {
			listeners = new Set();
			this.navigateListeners.set(threadId, listeners);
		}
		listeners.add(listener);
		return () => {
			const current = this.navigateListeners.get(threadId);
			if (!current) return;
			current.delete(listener);
			if (current.size === 0) this.navigateListeners.delete(threadId);
		};
	}

	/** Returns the number of subscribers that received the event. */
	publishNavigate(event: WorkspaceNavigateEvent): number {
		const listeners = this.navigateListeners.get(event.threadId);
		if (!listeners) return 0;
		let delivered = 0;
		for (const listener of [...listeners]) {
			try {
				listener(event);
				delivered += 1;
			} catch {
				// One broken stream must not hide navigation from other subscribers.
			}
		}
		return delivered;
	}

	navigateSubscriberCount(threadId: string): number {
		return this.navigateListeners.get(threadId)?.size ?? 0;
	}

	/** Registers an ack waiter BEFORE publishing so an immediate ack cannot be missed. */
	waitForNavigateAck(requestId: string, threadId: string, timeoutMs: number): Promise<WorkspaceNavigateAck | null> {
		const existing = this.navigateAcks.get(requestId);
		if (existing) {
			clearTimeout(existing.timer);
			existing.resolve(null);
			this.navigateAcks.delete(requestId);
		}
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.navigateAcks.delete(requestId);
				resolve(null);
			}, timeoutMs);
			timer.unref?.();
			this.navigateAcks.set(requestId, { threadId, resolve, timer });
		});
	}

	ackNavigate(requestId: string, threadId: string, ack: WorkspaceNavigateAck): boolean {
		const waiter = this.navigateAcks.get(requestId);
		if (!waiter || waiter.threadId !== threadId) return false;
		clearTimeout(waiter.timer);
		this.navigateAcks.delete(requestId);
		waiter.resolve(ack);
		return true;
	}

	subscribePreview(threadId: string, listener: PreviewOpenListener): () => void {
		let listeners = this.previewListeners.get(threadId);
		if (!listeners) {
			listeners = new Set();
			this.previewListeners.set(threadId, listeners);
		}
		listeners.add(listener);
		return () => {
			const current = this.previewListeners.get(threadId);
			if (!current) return;
			current.delete(listener);
			if (current.size === 0) this.previewListeners.delete(threadId);
		};
	}

	/** Returns the number of subscribers that received the event. */
	publishPreview(event: PreviewOpenEvent): number {
		const listeners = this.previewListeners.get(event.threadId);
		if (!listeners) return 0;
		let delivered = 0;
		for (const listener of [...listeners]) {
			try {
				listener(event);
				delivered += 1;
			} catch {
				// One broken stream must not hide preview from other subscribers.
			}
		}
		return delivered;
	}

	previewSubscriberCount(threadId: string): number {
		return this.previewListeners.get(threadId)?.size ?? 0;
	}

	waitForPreviewAck(requestId: string, threadId: string, timeoutMs: number): Promise<PreviewOpenAck | null> {
		const existing = this.previewAcks.get(requestId);
		if (existing) {
			clearTimeout(existing.timer);
			existing.resolve(null);
			this.previewAcks.delete(requestId);
		}
		return new Promise((resolve) => {
			const timer = setTimeout(() => {
				this.previewAcks.delete(requestId);
				resolve(null);
			}, timeoutMs);
			timer.unref?.();
			this.previewAcks.set(requestId, { threadId, resolve, timer });
		});
	}

	ackPreview(requestId: string, threadId: string, ack: PreviewOpenAck): boolean {
		const waiter = this.previewAcks.get(requestId);
		if (!waiter || waiter.threadId !== threadId) return false;
		clearTimeout(waiter.timer);
		this.previewAcks.delete(requestId);
		waiter.resolve(ack);
		return true;
	}
}
