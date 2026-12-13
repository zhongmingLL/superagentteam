import type { MessageStore } from "./store.ts";

/**
 * F078 post-close fix: keep at most one visible failed response per
 * invocation + agent. Older failed/interrupted responses become retry
 * fragments; the newest terminal response stays visible with diagnostics.
 */
export function foldOlderFailedResponses(
	messages: MessageStore,
	input: {
		threadId: string;
		invocationId: string;
		agentId: string;
		keepMessageId: string;
		now: number;
	},
): number {
	let folded = 0;
	for (const message of messages.getByThread(input.threadId, 200)) {
		const lifecycle = message.lifecycle;
		if (lifecycle?.kind !== "response") continue;
		if (message.id === input.keepMessageId) continue;
		if (lifecycle.parentInvocationId !== input.invocationId) continue;
		if (lifecycle.target.kind !== "agent" || lifecycle.target.id !== input.agentId) continue;
		if (lifecycle.status !== "failed" && lifecycle.status !== "interrupted") continue;
		if (lifecycle.retryFragment === true) continue;
		messages.updateLifecycle(message.id, { ...lifecycle, retryFragment: true }, input.now);
		folded += 1;
	}
	return folded;
}
