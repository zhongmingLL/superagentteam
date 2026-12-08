import type { MessageView } from "@/domains/chat/api";

type DispatchRef = Extract<NonNullable<MessageView["lifecycle"]>, { kind: "input" }>["dispatchRefs"][number];

export type MessageReceiptState =
	| "waiting"
	| "delivered"
	| "processing"
	| "completed"
	| "failed"
	| "interrupted"
	| "canceled"
	| "settled";

export interface MessageReceiptProjection {
	targetId: string;
	phase: DispatchRef["phase"] | "pending";
	dispatchedAt?: number;
	responseMessageId?: string;
	state: MessageReceiptState;
	label: string;
}

const STATE_LABELS: Record<MessageReceiptState, string> = {
	waiting: "等待送达",
	delivered: "已送达",
	processing: "收到，正在回…",
	completed: "收到，已回复",
	failed: "收到，回复失败",
	interrupted: "收到，回复中断",
	canceled: "收到，已取消",
	settled: "已回复",
};

function latestRef(refs: readonly DispatchRef[], targetId: string): DispatchRef | undefined {
	let latest: DispatchRef | undefined;
	for (const ref of refs) {
		if (ref.target.kind !== "agent" || ref.target.id !== targetId) continue;
		if (!latest || ref.attempt >= latest.attempt) latest = ref;
	}
	return latest;
}

function findResponse(ref: DispatchRef | undefined, messages: readonly MessageView[]): MessageView | undefined {
	if (!ref) return undefined;
	if (ref.responseMessageId) {
		const exact = messages.find((message) => message.id === ref.responseMessageId);
		if (exact) return exact;
	}
	if (!ref.turnExecutionId) return undefined;
	return messages.find(
		(message) =>
			message.lifecycle?.kind === "response" &&
			message.lifecycle.turnExecutionId === ref.turnExecutionId &&
			message.lifecycle.target.kind === "agent" &&
			message.lifecycle.target.id === ref.target.id,
	);
}

function deriveState(ref: DispatchRef | undefined, response: MessageView | undefined): MessageReceiptState {
	if (!ref) return "waiting";
	if (ref.phase === "dispatched") {
		return response?.lifecycle?.kind === "response" && response.lifecycle.status === "processing"
			? "processing"
			: "delivered";
	}
	if (response?.lifecycle?.kind === "response") return response.lifecycle.status;
	return "settled";
}

/**
 * Project the durable input dispatch refs into one receipt per target. The
 * receipt reads only lifecycle truth; it never invents a response or a state.
 */
export function projectMessageReceipts(
	message: MessageView,
	messages: readonly MessageView[],
): MessageReceiptProjection[] {
	if (message.from.kind === "system") return [];
	const refs = message.lifecycle?.kind === "input" ? message.lifecycle.dispatchRefs : [];
	const targetIds = [
		...(message.extra?.targetAgentIds ?? []),
		...refs.filter((ref) => ref.target.kind === "agent").map((ref) => ref.target.id),
	].filter((targetId, index, all) => all.indexOf(targetId) === index);
	if (targetIds.length === 0) return [];
	return targetIds.map((targetId) => {
		const ref = latestRef(refs, targetId);
		const response = findResponse(ref, messages);
		const state = deriveState(ref, response);
		return {
			targetId,
			phase: ref?.phase ?? "pending",
			dispatchedAt: ref?.at,
			responseMessageId: response?.id,
			state,
			label: STATE_LABELS[state],
		};
	});
}

export function receiptStateLabel(state: MessageReceiptState): string {
	return STATE_LABELS[state];
}

/** A2A input messages produced by this agent response's turn (same thread). */
export function producedHandoffMessages(
	message: MessageView,
	messages: readonly MessageView[],
): MessageView[] {
	if (message.lifecycle?.kind !== "response" || message.from.kind !== "agent") return [];
	const producerTurnExecutionId = message.lifecycle.turnExecutionId;
	return messages.filter(
		(candidate) =>
			candidate.lifecycle?.kind === "input" &&
			candidate.from.kind === "agent" &&
			candidate.extra?.producerTurnExecutionId === producerTurnExecutionId,
	);
}
