import { describe, expect, it, vi } from "vitest";

import {
	connectThreadEvents,
	type EventSourceLike,
	parseChangeEvent,
	parseNavigateEvent,
	parsePreviewEvent,
	parseStreamEvent,
} from "@/domains/events/client";

class MockEventSource implements EventSourceLike {
	readonly listeners = new Map<string, Set<(event: Event) => void>>();
	onerror: ((event: Event) => void) | null = null;
	closed = false;

	constructor(readonly url: string) {}

	addEventListener(type: string, listener: (event: Event) => void): void {
		let listeners = this.listeners.get(type);
		if (!listeners) {
			listeners = new Set();
			this.listeners.set(type, listeners);
		}
		listeners.add(listener);
	}

	removeEventListener(type: string, listener: (event: Event) => void): void {
		this.listeners.get(type)?.delete(listener);
	}

	close(): void {
		this.closed = true;
	}

	emit(type: string, data?: string): void {
		for (const listener of this.listeners.get(type) ?? []) {
			listener(new MessageEvent(type, { data }));
		}
	}

	fail(): void {
		this.onerror?.(new Event("error"));
	}
}

describe("thread event client", () => {
	it("connects to the active thread, parses ready/change, and closes cleanly", () => {
		let source: MockEventSource | undefined;
		const handlers = {
			onReady: vi.fn(),
			onChange: vi.fn(),
			onStream: vi.fn(),
			onNavigate: vi.fn(),
			onPreview: vi.fn(),
			onError: vi.fn(),
		};
		const close = connectThreadEvents("thread:1", handlers, (url) => {
			source = new MockEventSource(url);
			return source;
		});

		expect(source?.url).toBe("/api/events?threadId=thread%3A1");
		source?.emit("ready");
		source?.emit("change", JSON.stringify({ threadId: "thread:1", topics: ["messages", "queue"], at: 1 }));
		source?.emit("change", JSON.stringify({ threadId: "thread:2", topics: ["live"], at: 1 }));
		source?.emit(
			"stream",
			JSON.stringify({
				threadId: "thread:1",
				event: {
					type: "thinking",
					seq: 1,
					agentId: "a1",
					turnExecutionId: "turn:1",
					content: "hm",
					timestamp: 1,
				},
			}),
		);
		source?.emit(
			"stream",
			JSON.stringify({
				threadId: "thread:2",
				event: {
					type: "thinking",
					seq: 1,
					agentId: "a1",
					turnExecutionId: "turn:1",
					content: "foreign",
					timestamp: 1,
				},
			}),
		);
		source?.emit("change", "not-json");
		source?.emit("stream", "not-json");
		source?.emit(
			"navigate",
			JSON.stringify({ threadId: "thread:1", requestId: "r1", action: "open", path: "README.md", line: 2, at: 1 }),
		);
		source?.emit(
			"navigate",
			JSON.stringify({ threadId: "thread:2", requestId: "r2", action: "reveal", path: "docs", at: 1 }),
		);
		source?.emit("navigate", "not-json");
		source?.emit(
			"preview",
			JSON.stringify({
				threadId: "thread:1",
				requestId: "p1",
				url: "http://localhost:5173/",
				host: "localhost",
				port: 5173,
				path: "/",
				at: 1,
			}),
		);
		source?.emit("preview", "not-json");
		source?.fail();
		close();

		expect(handlers.onReady).toHaveBeenCalledTimes(1);
		expect(handlers.onChange).toHaveBeenCalledWith({
			threadId: "thread:1",
			topics: ["messages", "queue"],
			at: 1,
		});
		expect(handlers.onChange).toHaveBeenCalledTimes(1);
		expect(handlers.onStream).toHaveBeenCalledWith({
			threadId: "thread:1",
			event: {
				type: "thinking",
				seq: 1,
				agentId: "a1",
				turnExecutionId: "turn:1",
				content: "hm",
				timestamp: 1,
			},
		});
		expect(handlers.onStream).toHaveBeenCalledTimes(1);
		expect(handlers.onNavigate).toHaveBeenCalledWith({
			threadId: "thread:1",
			requestId: "r1",
			action: "open",
			path: "README.md",
			line: 2,
			at: 1,
		});
		expect(handlers.onNavigate).toHaveBeenCalledTimes(1);
		expect(handlers.onPreview).toHaveBeenCalledWith({
			threadId: "thread:1",
			requestId: "p1",
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
			at: 1,
		});
		expect(handlers.onPreview).toHaveBeenCalledTimes(1);
		expect(handlers.onError).toHaveBeenCalledTimes(1);
		expect(source?.closed).toBe(true);
	});

	it("drops unknown topics and invalid envelopes", () => {
		expect(parseChangeEvent(JSON.stringify({ threadId: "t", topics: ["messages", "bogus"], at: 1 }))).toEqual({
			threadId: "t",
			topics: ["messages"],
			at: 1,
		});
		expect(parseChangeEvent(JSON.stringify({ threadId: "t", topics: ["bogus"], at: 1 }))).toBeNull();
		expect(parseChangeEvent(JSON.stringify({ threadId: 1, topics: ["messages"], at: 1 }))).toBeNull();
		expect(parseChangeEvent("not-json")).toBeNull();
	});

	it("validates stream envelopes and rejects foreign/malformed events", () => {
		const event = {
			type: "tool_result",
			seq: 3,
			agentId: "a1",
			turnExecutionId: "turn:1",
			toolId: "tool:1",
			name: "Read",
			result: { ok: true },
			timestamp: 2,
		};
		expect(parseStreamEvent(JSON.stringify({ threadId: "thread:1", event }))).toEqual({
			threadId: "thread:1",
			event,
		});
		expect(parseStreamEvent(JSON.stringify({ threadId: "thread:1" }))).toBeNull();
		expect(parseStreamEvent(JSON.stringify({ threadId: "thread:1", event: { type: "thinking" } }))).toBeNull();
		expect(parseStreamEvent("not-json")).toBeNull();
	});

	it("validates navigate envelopes", () => {
		expect(
			parseNavigateEvent(JSON.stringify({ threadId: "t1", requestId: "r1", action: "reveal", path: "docs", at: 3 })),
		).toEqual({ threadId: "t1", requestId: "r1", action: "reveal", path: "docs", at: 3 });
		expect(
			parseNavigateEvent(
				JSON.stringify({ threadId: "t1", requestId: "r1", action: "open", path: "a.ts", line: 4, at: 3 }),
			),
		).toEqual({ threadId: "t1", requestId: "r1", action: "open", path: "a.ts", line: 4, at: 3 });
		expect(
			parseNavigateEvent(JSON.stringify({ threadId: "t1", requestId: "r1", action: "skip", path: "a", at: 3 })),
		).toBeNull();
		expect(
			parseNavigateEvent(JSON.stringify({ threadId: "t1", requestId: "", action: "open", path: "a", at: 3 })),
		).toBeNull();
		expect(
			parseNavigateEvent(JSON.stringify({ threadId: "t1", requestId: "r1", action: "open", path: "", at: 3 })),
		).toBeNull();
		expect(
			parseNavigateEvent(
				JSON.stringify({ threadId: "t1", requestId: "r1", action: "open", path: "a", line: 0, at: 3 }),
			),
		).toBeNull();
		expect(parseNavigateEvent("not-json")).toBeNull();
	});

	it("validates preview envelopes", () => {
		expect(
			parsePreviewEvent(
				JSON.stringify({
					threadId: "t1",
					requestId: "r1",
					url: "http://localhost:5173/",
					host: "localhost",
					port: 5173,
					path: "/",
					at: 3,
				}),
			),
		).toEqual({
			threadId: "t1",
			requestId: "r1",
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
			at: 3,
		});
		expect(
			parsePreviewEvent(
				JSON.stringify({
					threadId: "t1",
					requestId: "r1",
					url: "x",
					host: "example.com",
					port: 5173,
					path: "/",
					at: 3,
				}),
			),
		).toBeNull();
		expect(
			parsePreviewEvent(
				JSON.stringify({
					threadId: "t1",
					requestId: "r1",
					url: "x",
					host: "localhost",
					port: 80,
					path: "/",
					at: 3,
				}),
			),
		).toBeNull();
		expect(parsePreviewEvent("not-json")).toBeNull();
	});
});
