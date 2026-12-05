import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import type { TrajectoryToolOutcome, TrajectoryUsage } from "@superagentteam/shared/types";

// F082: bounded, read-only projection of pi's canonical session JSONL.
// Unknown shapes are ignored; callers fall back to the SQLite ledger.

const MAX_SESSION_BYTES = 8 * 1024 * 1024;
const MAX_LINES = 5000;
const MAX_TEXT_CHARS = 12_000;
const MAX_JSON_CHARS = 6_000;

const SENSITIVE_KEY = /token|secret|password|passwd|api[_-]?key|authorization|cookie|credential|private[_-]?key/i;

export type PiTranscriptEvent =
	| { kind: "thinking"; at: number; text: string }
	| {
			kind: "text";
			at: number;
			text: string;
			usage?: TrajectoryUsage;
			provider?: string;
			model?: string;
			durationMs?: number;
	  }
	| {
			kind: "tool_call";
			at: number;
			toolCallId?: string;
			toolName: string;
			args?: unknown;
			usage?: TrajectoryUsage;
			provider?: string;
			model?: string;
	  }
	| {
			kind: "tool_result";
			at: number;
			toolCallId?: string;
			toolName: string;
			result?: unknown;
			outcome: TrajectoryToolOutcome;
			durationMs?: number;
	  };

export type PiTranscriptRead =
	| { status: "ok"; events: PiTranscriptEvent[]; lineCount: number; truncated: boolean }
	| { status: "unavailable"; reason: "missing_file" | "outside_pi_sessions" | "too_large" | "unreadable" };

function clip(value: string, max = MAX_TEXT_CHARS): string {
	return value.length > max ? `${value.slice(0, max)}…` : value;
}

function sanitize(value: unknown, depth = 0): unknown {
	if (depth > 4) return "[truncated]";
	if (typeof value === "string") return clip(value, 2000);
	if (typeof value !== "object" || value === null) return value;
	if (Array.isArray(value)) return value.slice(0, 24).map((item) => sanitize(item, depth + 1));
	const result: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(value).slice(0, 24)) {
		result[key] = SENSITIVE_KEY.test(key) ? "[redacted]" : sanitize(entry, depth + 1);
	}
	return result;
}

export function boundedJson(value: unknown): unknown {
	const clean = sanitize(value);
	try {
		const serialized = JSON.stringify(clean);
		if (serialized !== undefined && serialized.length > MAX_JSON_CHARS) {
			return { truncated: true, preview: `${serialized.slice(0, MAX_JSON_CHARS)}…` };
		}
	} catch {
		return "[unserializable]";
	}
	return clean;
}

function numberValue(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function normalizeUsage(value: unknown): TrajectoryUsage | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const usage = value as Record<string, unknown>;
	const cost =
		typeof usage.cost === "object" && usage.cost !== null ? (usage.cost as Record<string, unknown>) : undefined;
	const normalized: TrajectoryUsage = {
		...(numberValue(usage.input) !== undefined ? { input: numberValue(usage.input) } : {}),
		...(numberValue(usage.output) !== undefined ? { output: numberValue(usage.output) } : {}),
		...(numberValue(usage.cacheRead) !== undefined ? { cacheRead: numberValue(usage.cacheRead) } : {}),
		...(numberValue(usage.cacheWrite) !== undefined ? { cacheWrite: numberValue(usage.cacheWrite) } : {}),
		...(numberValue(usage.reasoning) !== undefined ? { reasoning: numberValue(usage.reasoning) } : {}),
		...(numberValue(usage.totalTokens) !== undefined ? { totalTokens: numberValue(usage.totalTokens) } : {}),
		...(numberValue(cost?.total) !== undefined ? { costTotal: numberValue(cost?.total) } : {}),
	};
	return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function textFromContent(content: unknown): string | undefined {
	if (typeof content === "string") return clip(content);
	if (!Array.isArray(content)) return undefined;
	const parts: string[] = [];
	for (const part of content) {
		if (typeof part === "string") parts.push(part);
		else if (typeof part === "object" && part !== null) {
			const typed = part as { type?: unknown; text?: unknown };
			if (typed.type === "text" && typeof typed.text === "string") parts.push(typed.text);
		}
	}
	const text = parts.join("\n").trim();
	return text === "" ? undefined : clip(text);
}

function eventTime(entry: Record<string, unknown>, message: Record<string, unknown>): number | undefined {
	const inner = message.timestamp;
	if (typeof inner === "number" && Number.isFinite(inner)) return inner;
	const outer = entry.timestamp;
	if (typeof outer === "string") {
		const parsed = Date.parse(outer);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	return undefined;
}

function parseAssistant(message: Record<string, unknown>, at: number, events: PiTranscriptEvent[]): void {
	const usage = normalizeUsage(message.usage);
	const provider = typeof message.provider === "string" ? message.provider : undefined;
	const model = typeof message.model === "string" ? message.model : undefined;
	const durationMs = numberValue(message.durationMs);
	let usageAttached = false;
	const takeUsage = (): TrajectoryUsage | undefined => {
		if (usageAttached) return undefined;
		usageAttached = true;
		return usage;
	};
	const content = message.content;
	if (typeof content === "string") {
		if (content.trim() !== "")
			events.push({ kind: "text", at, text: clip(content), usage: takeUsage(), provider, model, durationMs });
		return;
	}
	if (!Array.isArray(content)) return;
	for (const part of content) {
		if (typeof part !== "object" || part === null) continue;
		const typed = part as {
			type?: unknown;
			text?: unknown;
			thinking?: unknown;
			id?: unknown;
			name?: unknown;
			arguments?: unknown;
			args?: unknown;
		};
		if (typed.type === "thinking" && typeof typed.thinking === "string" && typed.thinking.trim() !== "") {
			events.push({ kind: "thinking", at, text: clip(typed.thinking) });
			continue;
		}
		if (typed.type === "text" && typeof typed.text === "string" && typed.text.trim() !== "") {
			events.push({ kind: "text", at, text: clip(typed.text), usage: takeUsage(), provider, model, durationMs });
			continue;
		}
		if (typed.type === "toolCall" && typeof typed.name === "string") {
			events.push({
				kind: "tool_call",
				at,
				...(typeof typed.id === "string" ? { toolCallId: typed.id } : {}),
				toolName: typed.name,
				...(typed.arguments !== undefined ? { args: boundedJson(typed.arguments) } : {}),
				usage: takeUsage(),
				provider,
				model,
			});
		}
	}
}

function parseToolResult(message: Record<string, unknown>, at: number, events: PiTranscriptEvent[]): void {
	const toolName = typeof message.toolName === "string" ? message.toolName : "unknown";
	const outcome: TrajectoryToolOutcome =
		message.isError === true ? "error" : message.isError === false ? "ok" : "unknown";
	const result = textFromContent(message.content) ?? boundedJson(message.content);
	events.push({
		kind: "tool_result",
		at,
		...(typeof message.toolCallId === "string" ? { toolCallId: message.toolCallId } : {}),
		toolName,
		result: boundedJson(result),
		outcome,
		...(numberValue(message.durationMs) !== undefined ? { durationMs: numberValue(message.durationMs) } : {}),
	});
}

export function readPiTranscript(
	dataDir: string,
	filePath: string | null | undefined,
	window: { from: number; to: number },
): PiTranscriptRead {
	if (!filePath) return { status: "unavailable", reason: "missing_file" };
	let realFile: string;
	let realRoot: string;
	try {
		realRoot = realpathSync(join(dataDir, "pi-sessions"));
		realFile = realpathSync(filePath);
	} catch {
		return { status: "unavailable", reason: "missing_file" };
	}
	if (!realFile.startsWith(`${realRoot}${sep}`)) {
		return { status: "unavailable", reason: "outside_pi_sessions" };
	}
	try {
		if (statSync(realFile).size > MAX_SESSION_BYTES) return { status: "unavailable", reason: "too_large" };
		const raw = readFileSync(realFile, "utf8");
		const lines = raw.split("\n");
		const events: PiTranscriptEvent[] = [];
		let lineCount = 0;
		for (const line of lines) {
			if (lineCount >= MAX_LINES) break;
			const trimmed = line.trim();
			if (trimmed === "") continue;
			lineCount += 1;
			let entry: Record<string, unknown>;
			try {
				entry = JSON.parse(trimmed) as Record<string, unknown>;
			} catch {
				continue;
			}
			if (entry.type !== "message") continue;
			const message = entry.message;
			if (typeof message !== "object" || message === null) continue;
			const typedMessage = message as Record<string, unknown>;
			const at = eventTime(entry, typedMessage);
			if (at === undefined || at < window.from || at > window.to) continue;
			const role = typedMessage.role;
			if (role === "assistant") parseAssistant(typedMessage, at, events);
			else if (role === "toolResult") parseToolResult(typedMessage, at, events);
		}
		events.sort((a, b) => a.at - b.at);
		return { status: "ok", events, lineCount, truncated: lines.length > MAX_LINES };
	} catch {
		return { status: "unavailable", reason: "unreadable" };
	}
}
