const WAKE_FAILURE_LABELS: Record<string, string> = {
	queue_full: "requester 的队列已满；可稍后点“重试通知”。",
	agent_unavailable: "requester 当前不可用；可稍后点“重试通知”。",
	thread_unavailable: "来源 thread 已不可用，无法通知 requester。",
	receipt_missing: "决定回执尚未生成，无法通知 requester。",
	enqueue_failed: "通知入队失败；可稍后点“重试通知”。",
	queue_conflict: "通知正在处理中，请稍后再试。",
	already_admitted: "通知已在队列中，无需重复发送。",
	already_decided: "决定已生效。",
};

/** User-facing label; keep the raw reason in a title/data attribute for diagnostics. */
export function wakeFailureLabel(reason: string): string {
	return WAKE_FAILURE_LABELS[reason] ?? "通知 requester 失败；可稍后点“重试通知”。";
}
