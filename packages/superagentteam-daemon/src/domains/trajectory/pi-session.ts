import { readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

import type { TrajectoryToolOutcome, TrajectoryUsage } from "@superagentteam/shared/types";

// F082: bounded, read-only projection of pi's canonical session JSONL.
// Unknown shapes are ignored; callers fall back to the SQLite ledger.

const MAX_SESSION_BYTES = 8 * 1024 * 1024;
const MAX_LINES = 5000;
const MAX_TEXT_CHARS = 12_000;
const MAX_JSON_CHARS = 6_000;
// F082.1: bounded system prompt snapshot read back from the pi transcript.
const MAX_SYSTEM_PROMPT_CHARS = 64_000;
const MAX_SYSTEM_SECTION_CHARS = 24_000;
// F082.1b: bounded tool declarations replayed from the transcript's system messages.
const MAX_TOOL_DESCRIPTION_CHARS = 4_000;
const MAX_TOOL_PARAMETERS_CHARS = 8_000;
const MAX_TOOLS_TOTAL_CHARS = 128_000;
// F153: bounded per-turn prompt replayed from the transcript's role=user messages.
const MAX_TURN_PROMPT_CHARS = 128_000;
// F153: keep the tail (the trigger message / current turn) when a prompt overflows the bound.
const MAX_TURN_PROMPT_HEAD_CHARS = 96_000;
const MAX_TURN_PROMPT_TAIL_CHARS = 32_000;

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

export interface PiSystemPromptSection {
	id: string;
	text: string;
	truncated?: boolean;
}

/** F082.1: effective system prompt state replayed from the transcript's role=system messages. */
export interface PiSystemPromptState {
	capturedAt: number;
	content: string;
	sections: PiSystemPromptSection[];
	truncated: boolean;
}

/** F082.1b: one tool declaration replayed from the transcript (name/description/JSON-schema params). */
export interface PiToolDeclaration {
	name: string;
	description?: string;
	parameters?: unknown;
	truncated?: boolean;
}

export interface PiToolReplay {
	tools: PiToolDeclaration[];
	truncated: boolean;
}

/** F153: one prompt injected to the model, replayed from a pi `role:"user"` message. */
export interface PiTurnPrompt {
	at: number;
	text: string;
	truncated?: boolean;
}

export type PiTranscriptRead =
	| {
			status: "ok";
			events: PiTranscriptEvent[];
			systemPrompt?: PiSystemPromptState;
			tools?: PiToolReplay;
			turnPrompts?: PiTurnPrompt[];
			lineCount: number;
			truncated: boolean;
	  }
	| { status: "unavailable"; reason: "missing_file" | "outside_pi_sessions" | "too_large" | "unreadable" };

function clip(value: string, max = MAX_TEXT_CHARS): string {
	return value.length > max ? `${value.slice(0, max)}…` : value;
}

/**
 * F153: bound a replayed turn prompt (the raw user message can exceed 100k chars).
 * Over the bound, keep head + tail: the tail carries the current turn / trigger message,
 * which is the part the operator is looking for. The omitted middle is marked inline.
 */
function boundTurnPrompt(text: string): { text: string; truncated: boolean } {
	if (text.length <= MAX_TURN_PROMPT_CHARS) return { text, truncated: false };
	const head = text.slice(0, MAX_TURN_PROMPT_HEAD_CHARS);
	const tail = text.slice(-MAX_TURN_PROMPT_TAIL_CHARS);
	const omitted = text.length - head.length - tail.length;
	return { text: `${head}\n\n…（中段 ${omitted} 字已截断）…\n\n${tail}`, truncated: true };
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

interface SystemPromptAccumulator {
	capturedAt: number;
	contentParts: string[];
	sections: Map<string, string>;
	tools: Map<string, Record<string, unknown>>;
	seen: boolean;
}

/** Mirror pi-ai's contentText(): string content as-is, array content joined text blocks. */
function systemContentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const part of content) {
		if (typeof part === "string") parts.push(part);
		else if (typeof part === "object" && part !== null) {
			const typed = part as { type?: unknown; text?: unknown };
			if (typed.type === "text" && typeof typed.text === "string") parts.push(typed.text);
		}
	}
	return parts.join("\n");
}

/** Mirror pi-ai's getCurrentSystemMessage() replay: later content appends, sections patch by name (null deletes). */
function applySystemMessage(message: Record<string, unknown>, at: number, accumulator: SystemPromptAccumulator): void {
	const content = systemContentText(message.content);
	if (content.length > 0) accumulator.contentParts.push(content);
	const rawSections = message.sections;
	if (typeof rawSections === "object" && rawSections !== null && !Array.isArray(rawSections)) {
		for (const [name, value] of Object.entries(rawSections as Record<string, unknown>)) {
			if (value === null) accumulator.sections.delete(name);
			else if (typeof value === "string") accumulator.sections.set(name, value);
		}
	}
	// F082.1b: mirror pi-ai's getCurrentTools(): removals first, then additions (Map keeps
	// first-declaration order; updating an existing name keeps its position).
	if (Array.isArray(message.toolsRemoved)) {
		for (const entry of message.toolsRemoved) {
			if (typeof entry === "object" && entry !== null && typeof (entry as { name?: unknown }).name === "string") {
				accumulator.tools.delete((entry as { name: string }).name);
			}
		}
	}
	if (Array.isArray(message.toolsAdded)) {
		for (const entry of message.toolsAdded) {
			if (typeof entry === "object" && entry !== null && typeof (entry as { name?: unknown }).name === "string") {
				accumulator.tools.set((entry as { name: string }).name, entry as Record<string, unknown>);
			}
		}
	}
	accumulator.capturedAt = at;
	accumulator.seen = true;
}

function boundSystemPrompt(
	accumulator: SystemPromptAccumulator,
	readTruncated: boolean,
): PiSystemPromptState | undefined {
	if (!accumulator.seen) return undefined;
	let truncated = readTruncated;
	const contentParts = accumulator.contentParts.map((part) => {
		if (part.length <= MAX_SYSTEM_SECTION_CHARS) return part;
		truncated = true;
		return `${part.slice(0, MAX_SYSTEM_SECTION_CHARS)}…`;
	});
	let content = contentParts.join("\n\n");
	if (content.length > MAX_SYSTEM_PROMPT_CHARS) {
		content = `${content.slice(0, MAX_SYSTEM_PROMPT_CHARS)}…`;
		truncated = true;
	}
	let budget = Math.max(0, MAX_SYSTEM_PROMPT_CHARS - content.length);
	const sections: PiSystemPromptSection[] = [];
	for (const [id, raw] of accumulator.sections) {
		if (budget <= 0) {
			truncated = true;
			sections.push({ id, text: "", truncated: true });
			continue;
		}
		let text = raw;
		let sectionTruncated = false;
		if (text.length > MAX_SYSTEM_SECTION_CHARS) {
			text = `${text.slice(0, MAX_SYSTEM_SECTION_CHARS)}…`;
			sectionTruncated = true;
		}
		if (text.length > budget) {
			text = `${text.slice(0, budget)}…`;
			sectionTruncated = true;
		}
		if (sectionTruncated) truncated = true;
		budget -= Math.min(text.length, budget);
		sections.push({ id, text, ...(sectionTruncated ? { truncated: true } : {}) });
	}
	return { capturedAt: accumulator.capturedAt, content, sections, truncated };
}

function boundTools(accumulator: SystemPromptAccumulator, readTruncated: boolean): PiToolReplay | undefined {
	if (accumulator.tools.size === 0) return undefined;
	let truncated = readTruncated;
	let budget = MAX_TOOLS_TOTAL_CHARS;
	const tools: PiToolDeclaration[] = [];
	for (const [name, raw] of accumulator.tools) {
		if (budget <= 0) {
			truncated = true;
			break;
		}
		let toolTruncated = false;
		let description: string | undefined;
		if (typeof raw.description === "string") {
			description = raw.description;
			if (description.length > MAX_TOOL_DESCRIPTION_CHARS) {
				description = `${description.slice(0, MAX_TOOL_DESCRIPTION_CHARS)}…`;
				toolTruncated = true;
			}
		}
		let parameters: unknown;
		if (raw.parameters !== undefined) {
			let serialized: string | undefined;
			try {
				serialized = JSON.stringify(raw.parameters);
			} catch {
				serialized = undefined;
			}
			if (serialized !== undefined && serialized.length > MAX_TOOL_PARAMETERS_CHARS) {
				parameters = { truncated: true, preview: `${serialized.slice(0, MAX_TOOL_PARAMETERS_CHARS)}…` };
				toolTruncated = true;
			} else {
				parameters = raw.parameters;
			}
		}
		let size = description?.length ?? 0;
		if (parameters !== undefined) {
			try {
				size += JSON.stringify(parameters)?.length ?? 0;
			} catch {
				size += 1;
			}
		}
		if (size > budget) {
			truncated = true;
			break;
		}
		budget -= size;
		if (toolTruncated) truncated = true;
		tools.push({
			name,
			...(description !== undefined ? { description } : {}),
			...(parameters !== undefined ? { parameters } : {}),
			...(toolTruncated ? { truncated: true } : {}),
		});
	}
	return { tools, truncated };
}

export function readPiTranscript(
	dataDir: string,
	filePath: string | null | undefined,
	window: { from: number; to: number; promptTo?: number },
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
		const turnPrompts: PiTurnPrompt[] = [];
		const systemPromptAccumulator: SystemPromptAccumulator = {
			capturedAt: 0,
			contentParts: [],
			sections: new Map(),
			tools: new Map(),
			seen: false,
		};
		const promptTo = window.promptTo ?? window.to;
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
			const role = typedMessage.role;
			if (role === "system") {
				// F082.1: system messages are patches against earlier turns; replay up to the
				// turn end regardless of the event window start.
				if (at !== undefined && at <= promptTo) applySystemMessage(typedMessage, at, systemPromptAccumulator);
				continue;
			}
			if (at === undefined || at < window.from || at > window.to) continue;
			if (role === "assistant") parseAssistant(typedMessage, at, events);
			else if (role === "toolResult") parseToolResult(typedMessage, at, events);
			else if (role === "user") {
				// F153: the per-turn prompt is delivered as the pi worker's user message.
				const text = systemContentText(typedMessage.content);
				if (text.trim() !== "") {
					const bounded = boundTurnPrompt(text);
					turnPrompts.push({ at, text: bounded.text, ...(bounded.truncated ? { truncated: true } : {}) });
				}
			}
		}
		events.sort((a, b) => a.at - b.at);
		const readTruncated = lines.length > MAX_LINES;
		const systemPrompt = boundSystemPrompt(systemPromptAccumulator, readTruncated);
		const tools = boundTools(systemPromptAccumulator, readTruncated);
		return {
			status: "ok",
			events,
			...(systemPrompt ? { systemPrompt } : {}),
			...(tools ? { tools } : {}),
			...(turnPrompts.length > 0 ? { turnPrompts } : {}),
			lineCount,
			truncated: readTruncated,
		};
	} catch {
		return { status: "unavailable", reason: "unreadable" };
	}
}
