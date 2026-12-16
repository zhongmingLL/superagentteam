import { useState } from "react";

import type { AgentView } from "@/domains/agent/api";
import type { MessageView } from "@/domains/chat/api";
import { useTasksStore } from "@/domains/tasks/store";

export interface CreateTaskFromMessageDialogProps {
	message: MessageView;
	agents: AgentView[];
	onClose(): void;
	onCreated?(): void;
}

function prefillFromMessage(content: string): { title: string; why: string } {
	const trimmed = content.trim();
	const firstLine =
		trimmed
			.split(/\r?\n/u)
			.map((line) => line.trim())
			.find((line) => line !== "") ?? "";
	return { title: firstLine.slice(0, 200), why: trimmed.slice(0, 2_000) };
}

/** F095.10: operator turns a message into a task with `sourceMessageId` pre-filled. */
export function CreateTaskFromMessageDialog({
	message,
	agents,
	onClose,
	onCreated,
}: CreateTaskFromMessageDialogProps) {
	const createTask = useTasksStore((state) => state.create);
	const initial = prefillFromMessage(message.content);
	const [title, setTitle] = useState(initial.title);
	const [why, setWhy] = useState(initial.why);
	const [featureId, setFeatureId] = useState("");
	const [ownerAgentId, setOwnerAgentId] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const enabledAgents = agents.filter((agent) => agent.enabled);

	const submit = async (): Promise<void> => {
		const trimmedTitle = title.trim();
		if (trimmedTitle === "") {
			setError("任务标题不能为空");
			return;
		}
		const trimmedFeature = featureId.trim();
		if (trimmedFeature !== "" && !/^F\d+$/u.test(trimmedFeature)) {
			setError("关联 Feature 需形如 F095");
			return;
		}
		setBusy(true);
		setError(undefined);
		try {
			await createTask({
				title: trimmedTitle,
				why: why.trim(),
				sourceMessageId: message.id,
				...(trimmedFeature !== "" ? { relatedFeatureId: trimmedFeature } : {}),
				...(ownerAgentId !== "" ? { ownerAgentId } : {}),
			});
			onCreated?.();
			onClose();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "创建任务失败");
		} finally {
			setBusy(false);
		}
	};

	const preview = message.content.replace(/\s+/g, " ").slice(0, 120) || "（无文字内容）";

	return (
		<div
			className="st-schedule-dialog-backdrop"
			role="presentation"
			onMouseDown={(event) => event.target === event.currentTarget && onClose()}
		>
			<section
				className="st-schedule-dialog"
				role="dialog"
				aria-modal="true"
				aria-label="从消息创建任务"
				data-testid="create-task-dialog"
			>
				<header className="st-schedule-dialog-head">
					<h2>从消息创建任务</h2>
					<button type="button" className="st-schedule-icon-btn" onClick={onClose} aria-label="关闭">
						✕
					</button>
				</header>
				<div className="st-schedule-dialog-body">
					<p className="st-schedule-hint">来源消息：{preview}</p>
					<label className="st-schedule-field">
						<span>任务标题</span>
						<input
							aria-label="任务标题"
							value={title}
							maxLength={200}
							onChange={(event) => setTitle(event.target.value)}
						/>
					</label>
					<label className="st-schedule-field">
						<span>任务说明</span>
						<textarea
							aria-label="任务说明"
							value={why}
							maxLength={2_000}
							onChange={(event) => setWhy(event.target.value)}
						/>
					</label>
					<div className="st-schedule-form-grid">
						<label className="st-schedule-field">
							<span>关联 Feature（可选）</span>
							<input
								aria-label="关联 Feature"
								placeholder="如 F095"
								value={featureId}
								maxLength={20}
								onChange={(event) => setFeatureId(event.target.value)}
							/>
						</label>
						<label className="st-schedule-field">
							<span>负责人</span>
							<select
								aria-label="任务负责人"
								value={ownerAgentId}
								onChange={(event) => setOwnerAgentId(event.target.value)}
							>
								<option value="">未分配</option>
								{enabledAgents.map((agent) => (
									<option key={agent.id} value={agent.id}>
										{agent.displayName || agent.id}
									</option>
								))}
							</select>
						</label>
					</div>
					{error ? (
						<p className="st-schedule-error" role="alert">
							{error}
						</p>
					) : null}
				</div>
				<footer className="st-schedule-dialog-foot">
					<span>创建后带「来源消息」，可跳回这条消息。</span>
					<div>
						<button type="button" className="st-button st-button-secondary" onClick={onClose}>
							取消
						</button>
						<button type="button" className="st-button" onClick={() => void submit()} disabled={busy}>
							{busy ? "创建中…" : "创建任务"}
						</button>
					</div>
				</footer>
			</section>
		</div>
	);
}
