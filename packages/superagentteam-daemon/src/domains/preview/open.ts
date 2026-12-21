import { randomUUID } from "node:crypto";

import type { ChangeBus, PreviewOpenEvent } from "../../infrastructure/events/bus.ts";
import { PreviewTargetError, readPreviewTarget } from "./target.ts";

export type PreviewDeliveryStatus = "applied" | "queued" | "blocked" | "unconfirmed";

export interface PreviewOpenResult {
	requestId: string;
	url: string;
	host: string;
	port: number;
	path: string;
	deliveryStatus: PreviewDeliveryStatus;
	deliveryReason?: string;
	connectedClients: number;
}

const DEFAULT_ACK_TIMEOUT_MS = 400;

export interface OpenPreviewInput {
	threadId: string;
	request: Record<string, unknown>;
	changeBus?: ChangeBus;
	timeoutMs?: number;
	requestId?: string;
	now?: () => number;
}

/**
 * F114: validate a loopback preview target, publish a thread-scoped preview
 * event, and derive an honest delivery status from client acks.
 */
export async function openPreview(input: OpenPreviewInput): Promise<PreviewOpenResult> {
	const target = readPreviewTarget(input.request);
	const requestId = input.requestId ?? randomUUID();
	const event: PreviewOpenEvent = {
		threadId: input.threadId,
		requestId,
		url: target.url,
		host: target.host,
		port: target.port,
		path: target.path,
		at: (input.now ?? Date.now)(),
	};
	const base = {
		requestId,
		url: target.url,
		host: target.host,
		port: target.port,
		path: target.path,
	};
	const bus = input.changeBus;
	const connectedClients = bus?.previewSubscriberCount(input.threadId) ?? 0;
	if (!bus || connectedClients === 0) {
		bus?.publishPreview(event);
		return { ...base, deliveryStatus: "unconfirmed", connectedClients: 0 };
	}
	const timeoutMs = Math.max(1, input.timeoutMs ?? DEFAULT_ACK_TIMEOUT_MS);
	const pending = bus.waitForPreviewAck(requestId, input.threadId, timeoutMs);
	const delivered = bus.publishPreview(event);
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

export { PreviewTargetError };
