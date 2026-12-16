import type { TaskCompletion } from "@superagentteam/shared/types";

import { completionSummary } from "@/domains/tasks/labels";

export function CompletionBadge({ taskId, completion }: { taskId: string; completion: TaskCompletion }) {
	const summary = completionSummary(completion);
	return (
		<span
			className={`st-task-verified ${summary.verified ? "is-verified" : "is-unverified"}`}
			title={summary.title}
			data-testid={`task-completion-${taskId}`}
		>
			{summary.label}
		</span>
	);
}
