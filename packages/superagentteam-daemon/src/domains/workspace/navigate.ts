import { randomUUID } from "node:crypto";

import type { ChangeBus, WorkspaceNavigateAction, WorkspaceNavigateEvent } from "../../infrastructure/events/bus.ts";
import { resolveWorkspaceRoot, resolveWorkspaceTarget, WorkspaceError } from "./files.ts";

export type WorkspaceNavigateDeliveryStatus = "applied" | "queued" | "blocked" | "unconfirmed";

export interface WorkspaceNavigateResult {
	requestId: string;
	action: WorkspaceNavigateAction;
	path: string;
	line?: number;
	deliveryStatus: WorkspaceNavigateDeliveryStatus;
	deliveryReason?: string;
	connectedClients: number;
}

export class WorkspaceNavigateInputError extends Error {
	readonly code: "invalid_input" = "invalid_input";

	constructor(message: string) {
		super(message);
		this.name = "WorkspaceNavigateInputError";
	}
}

const ACTIONS: readonly WorkspaceNavigateAction[] = ["open", "reveal"];
const DEFAULT_ACK_TIMEOUT_MS = 400;
const MAX_LINE = 1_000_000;

export interface NavigateWorkspaceInput {
	threadId: string;
	projectPath: string;
	request: Record<string, unknown>;
	changeBus?: ChangeBus;
	timeoutMs?: number;
	requestId?: string;
	now?: () => number;
}

/**
 * F113: validate a workspace target, publish a thread-scoped navigate event,
 * and derive an honest delivery status from client acks (applied/blocked) or
 * the lack of one (queued/unconfirmed). Never claims visibility without an ack.
 */
export async function navigateWorkspace(input: NavigateWorkspaceInput): Promise<WorkspaceNavigateResult> {
	const rawPath = input.request.path;
	if (typeof rawPath !== "string" || rawPath.trim() === "" || rawPath.length > 1000) {
		throw new WorkspaceNavigateInputError("path must be a non-empty string (max 1000 chars)");
	}
	const rawAction = input.request.action ?? "open";
	if (typeof rawAction !== "string" || !(ACTIONS as readonly string[]).includes(rawAction)) {
		throw new WorkspaceNavigateInputError("action must be open or reveal");
	}
	const action = rawAction as WorkspaceNavigateAction;
	let line: number | undefined;
	if (input.request.line !== undefined) {
		const candidate = input.request.line;
		if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 1 || candidate > MAX_LINE) {
			throw new WorkspaceNavigateInputError("line must be a positive integer");
		}
		if (action !== "open") throw new WorkspaceNavigateInputError("line is only allowed with action=open");
		line = candidate;
	}

	const root = resolveWorkspaceRoot(input.projectPath);
	const target = resolveWorkspaceTarget(root, rawPath);
	if (action === "open" && target.type !== "file") {
		throw new WorkspaceError("not_a_file", `not a file: ${target.relativePath}`);
	}

	const requestId = input.requestId ?? randomUUID();
	const event: WorkspaceNavigateEvent = {
		threadId: input.threadId,
		requestId,
		action,
		path: target.relativePath,
		...(line !== undefined ? { line } : {}),
		at: (input.now ?? Date.now)(),
	};
	const base = {
		requestId,
		action,
		path: target.relativePath,
		...(line !== undefined ? { line } : {}),
	};

	const bus = input.changeBus;
	const connectedClients = bus?.navigateSubscriberCount(input.threadId) ?? 0;
	if (!bus || connectedClients === 0) {
		bus?.publishNavigate(event);
		return { ...base, deliveryStatus: "unconfirmed", connectedClients: 0 };
	}

	const timeoutMs = Math.max(1, input.timeoutMs ?? DEFAULT_ACK_TIMEOUT_MS);
	const pending = bus.waitForNavigateAck(requestId, input.threadId, timeoutMs);
	const delivered = bus.publishNavigate(event);
	const ack = await pending;
	if (!ack) return { ...base, deliveryStatus: "queued", connectedClients: delivered };
	if (ack.status === "blocked") {
		return {
			...base,
			deliveryStatus: "blocked",
			deliveryReason: ack.reason ?? "client_blocked",
			connectedClients: delivered,
		};
	}
	if (ack.status === "applied") return { ...base, deliveryStatus: "applied", connectedClients: delivered };
	return { ...base, deliveryStatus: "queued", connectedClients: delivered };
}
