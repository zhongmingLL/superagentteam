import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { Icon } from "@/components/ui/Icon";
import { agentApi, type AgentView } from "@/domains/agent/api";
import type { MessageView } from "@/domains/chat/api";
import { messageApi } from "@/domains/chat/api";
import { threadApi, type ThreadView } from "@/domains/thread/api";
import { formatSelectionMarkdown, type SelectionSender } from "@/lib/message-selection-export";

const MAX_FORWARD_BYTES = 60 * 1024;

export interface ForwardSelectionDialogProps {
	open: boolean;
	thread: ThreadView;
	messages: readonly MessageView[];
	senderOf: SelectionSender;
	onClose(): void;
	onForwarded(): void;
}

function idempotencyKey(): string {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
	return `forward-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function ForwardSelectionDialog({
	open,
	thread,
	messages,
	senderOf,
	onClose,
	onForwarded,
}: ForwardSelectionDialogProps) {
	const [threads, setThreads] = useState<ThreadView[]>([]);
	const [agents, setAgents] = useState<AgentView[]>([]);
	const [targetId, setTargetId] = useState<string | null>(null);
	const [agentId, setAgentId] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [note, setNote] = useState("");
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setTargetId(null);
		setAgentId(null);
		setQuery("");
		setNote("");
		setError(null);
		setLoading(true);
		let cancelled = false;
		void Promise.all([threadApi.list(), agentApi.list()])
			.then(([threadResult, agentResult]) => {
				if (cancelled) return;
				setThreads(threadResult.threads.filter((item) => item.id !== thread.id && !item.deletedAt));
				setAgents(agentResult.agents.filter((item) => item.enabled));
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(cause instanceof Error ? cause.message : "加载转发目标失败");
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open, thread.id]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || submitting) return;
			event.preventDefault();
			onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [open, onClose, submitting]);

	const content = useMemo(() => {
		const document = formatSelectionMarkdown(thread, messages, senderOf);
		const noteText = note.trim() === "" ? "" : `\n\n转发留言：${note.trim()}`;
		return `【转发自 Thread「${thread.title || "未命名对话"}」】\n\n${document}${noteText}`;
	}, [messages, note, senderOf, thread]);

	const filteredThreads = useMemo(() => {
		const keyword = query.trim().toLowerCase();
		if (keyword === "") return threads;
		return threads.filter(
			(item) =>
				(item.title || "").toLowerCase().includes(keyword) || item.projectPath.toLowerCase().includes(keyword),
		);
	}, [query, threads]);
	const selectedThread = threads.find((item) => item.id === targetId);
	const selectedAgent = agents.find((item) => item.id === agentId);

	if (!open || typeof document === "undefined") return null;

	const submit = async (): Promise<void> => {
		if (!targetId || !agentId || submitting) return;
		const size = new TextEncoder().encode(content).length;
		if (size > MAX_FORWARD_BYTES) {
			setError("所选内容过长，请减少选择后再转发");
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			await messageApi.send({
				threadId: targetId,
				content,
				idempotencyKey: idempotencyKey(),
				targets: [agentId],
			});
			onForwarded();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "转发失败");
		} finally {
			setSubmitting(false);
		}
	};

	return createPortal(
		<div className="st-forward-dialog-backdrop" role="presentation">
			<button
				type="button"
				className="st-forward-dialog-scrim"
				aria-label="关闭转发"
				onClick={() => {
					if (!submitting) onClose();
				}}
			/>
			<div className="st-forward-dialog" role="dialog" aria-modal="true" aria-label="转发所选消息">
				<header className="st-forward-dialog-head">
					{targetId ? (
						<button
							type="button"
							className="st-forward-back"
							onClick={() => {
								setTargetId(null);
								setAgentId(null);
							}}
							disabled={submitting}
						>
							返回
						</button>
					) : null}
					<div className="st-forward-dialog-title">
						<strong>转发到</strong>
						<span>{targetId ? `选择接收 agent · ${selectedThread?.title || "未命名对话"}` : "先选择一个目标对话"}</span>
					</div>
					<button type="button" className="st-forward-close" onClick={onClose} disabled={submitting}>
						取消
					</button>
				</header>

				{targetId === null ? (
					<>
						<label className="st-forward-search">
							<Icon name="search" size={14} />
							<input
								type="search"
								aria-label="搜索对话标题"
								placeholder="搜索对话标题"
								value={query}
								onChange={(event) => setQuery(event.target.value)}
							/>
						</label>
						{loading ? (
							<p className="st-forward-dialog-note">正在加载 thread…</p>
						) : (
							<div className="st-forward-thread-list" data-testid="forward-thread-list">
								{filteredThreads.length === 0 ? <p className="st-forward-dialog-note">没有匹配的 thread</p> : null}
								{filteredThreads.map((item) => (
									<button
										key={item.id}
										type="button"
										className="st-forward-thread"
										onClick={() => setTargetId(item.id)}
									>
										<span>{item.title || "未命名对话"}</span>
										<small>{item.projectPath}</small>
									</button>
								))}
							</div>
						)}
					</>
				) : (
					<>
						<div className="st-forward-agent-list" data-testid="forward-agent-list">
							{agents.length === 0 ? <p className="st-forward-dialog-note">没有可用的 agent</p> : null}
							{agents.map((agent) => (
								<button
									key={agent.id}
									type="button"
									className={`st-forward-agent${agent.id === agentId ? " is-selected" : ""}`}
									aria-pressed={agent.id === agentId}
									onClick={() => setAgentId(agent.id)}
								>
									<span>{agent.displayName}</span>
									<small>{agent.mentionPatterns?.[0] ?? agent.id}</small>
								</button>
							))}
						</div>
						<label className="st-forward-note">
							<span>转发留言（可选）</span>
							<textarea
								aria-label="转发留言"
								value={note}
								maxLength={500}
								rows={2}
								placeholder="告诉接收方为什么转发这组内容…"
								onChange={(event) => setNote(event.target.value)}
							/>
						</label>
						<p className="st-forward-dialog-note">已选 {selectedAgent ? `1 个 agent（${selectedAgent.displayName}）` : "0 个 agent"}</p>
					</>
				)}
				{error ? (
					<p className="st-forward-dialog-error" role="alert">
						{error}
					</p>
				) : null}
				<div className="st-forward-dialog-actions">
					{targetId ? (
						<button type="button" className="is-primary" onClick={() => void submit()} disabled={!agentId || submitting}>
							{submitting ? "转发中…" : `转发 ${messages.length} 条消息`}
						</button>
					) : null}
				</div>
			</div>
		</div>,
		document.body,
	);
}
