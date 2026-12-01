import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { ThreadGoalStatus } from "@superagentteam/shared/types";
import { useAgentStore } from "@/domains/agent/store";
import type { ThreadLabelView, ThreadView } from "@/domains/thread/api";
import { useThreadStore } from "@/domains/thread/store";
import { Icon } from "@/components/ui/Icon";

const GOAL_STATUS_LABELS: Record<ThreadGoalStatus, string> = {
	active: "进行中",
	paused: "已暂停",
	blocked: "受阻",
	complete: "已完成",
};

export interface ThreadSettingsDrawerProps {
	thread: ThreadView;
	labels: ThreadLabelView[];
	onClose: () => void;
}

export function ThreadSettingsDrawer({ thread, labels, onClose }: ThreadSettingsDrawerProps) {
	const updateSettings = useThreadStore((state) => state.updateSettings);
	const deleteThread = useThreadStore((state) => state.deleteThread);
	const createLabel = useThreadStore((state) => state.createLabel);
	const deleteLabel = useThreadStore((state) => state.deleteLabel);
	const saveGoal = useThreadStore((state) => state.saveGoal);
	const clearGoal = useThreadStore((state) => state.clearGoal);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const loadAgents = useAgentStore((state) => state.load);
	const [title, setTitle] = useState(thread.title ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [newLabelName, setNewLabelName] = useState("");
	const [newLabelColor, setNewLabelColor] = useState("#2563eb");
	const [labelError, setLabelError] = useState<string | undefined>();
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [goalObjective, setGoalObjective] = useState(thread.goal?.objective ?? "");
	const [goalStatus, setGoalStatus] = useState<ThreadGoalStatus>(thread.goal?.status ?? "active");
	const [goalBudget, setGoalBudget] = useState(
		thread.goal?.tokenBudget == null ? "" : String(thread.goal.tokenBudget),
	);
	const [goalError, setGoalError] = useState<string | undefined>();

	useEffect(() => {
		setTitle(thread.title ?? "");
	}, [thread.id, thread.title]);

	useEffect(() => {
		if (agentStatus === "idle") void loadAgents();
	}, [agentStatus, loadAgents]);

	useEffect(() => {
		setGoalObjective(thread.goal?.objective ?? "");
		setGoalStatus(thread.goal?.status ?? "active");
		setGoalBudget(thread.goal?.tokenBudget == null ? "" : String(thread.goal.tokenBudget));
	}, [thread.id, thread.goal?.revision, thread.goal?.objective, thread.goal?.status, thread.goal?.tokenBudget]);

	const assigned = new Set(thread.labels ?? []);
	const pinned = (thread.pinnedAt ?? null) !== null;
	const favorited = (thread.favoritedAt ?? null) !== null;

	const run = async (patch: Parameters<typeof updateSettings>[1]): Promise<void> => {
		if (saving) return;
		setSaving(true);
		setError(undefined);
		try {
			await updateSettings(thread.id, patch);
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : "保存失败");
		} finally {
			setSaving(false);
		}
	};

	const saveTitle = (): void => {
		const next = title.trim();
		if (next === "") {
			setError("对话名不能为空");
			return;
		}
		if (next === (thread.title ?? "")) return;
		void run({ title: next });
	};

	const toggleLabel = (labelId: string): void => {
		const next = new Set(assigned);
		if (next.has(labelId)) next.delete(labelId);
		else next.add(labelId);
		void run({ labels: [...next] });
	};

	const addLabel = async (): Promise<void> => {
		const name = newLabelName.trim();
		if (name === "") return;
		setLabelError(undefined);
		try {
			const label = await createLabel(name, newLabelColor);
			setNewLabelName("");
			await updateSettings(thread.id, { labels: [...assigned, label.id] });
		} catch (caught) {
			setLabelError(caught instanceof Error ? caught.message : "创建标签失败");
		}
	};

	const removeLabel = async (labelId: string): Promise<void> => {
		setLabelError(undefined);
		const ok = await deleteLabel(labelId);
		if (!ok) setLabelError("删除标签失败");
	};

	const preferred = new Set(thread.preferredAgents ?? []);

	const togglePreferred = (agentId: string): void => {
		const next = new Set(preferred);
		if (next.has(agentId)) next.delete(agentId);
		else next.add(agentId);
		void run({ preferredAgents: [...next] });
	};

	const submitGoal = async (): Promise<void> => {
		const objective = goalObjective.trim();
		if (objective === "") {
			setGoalError("请先写下这个对话想达成的结果");
			return;
		}
		const budgetText = goalBudget.trim();
		const tokenBudget = budgetText === "" ? null : Number(budgetText);
		if (tokenBudget !== null && (!Number.isSafeInteger(tokenBudget) || tokenBudget <= 0)) {
			setGoalError("Token 预算需要是正整数");
			return;
		}
		setGoalError(undefined);
		try {
			await saveGoal(thread.id, { objective, status: goalStatus, tokenBudget });
		} catch (caught) {
			setGoalError(caught instanceof Error ? caught.message : "保存目标失败");
		}
	};

	const clearCurrentGoal = async (): Promise<void> => {
		setGoalError(undefined);
		const ok = await clearGoal(thread.id);
		if (!ok) setGoalError("清除目标失败");
		else {
			setGoalObjective("");
			setGoalStatus("active");
			setGoalBudget("");
		}
	};

	const drawer = (
		<aside className="st-thread-settings" role="dialog" aria-modal="false" aria-label="对话设置">
			<header className="st-thread-settings-head">
				<div>
					<strong>对话设置</strong>
					<span title={thread.title ?? undefined}>{thread.title ?? "未命名对话"}</span>
				</div>
				<button type="button" className="st-icon-button" aria-label="关闭对话设置" onClick={onClose}>
					<Icon name="close" size={16} />
				</button>
			</header>

			<div className="st-thread-settings-body">
				<section className="st-thread-settings-section">
					<h3>项目路径</h3>
					<p className="st-thread-settings-path" title={thread.projectPath}>
						{thread.projectPath}
					</p>
				</section>

				<section className="st-thread-settings-section">
					<h3>对话名</h3>
					<div className="st-thread-settings-inline">
						<input
							className="st-input"
							aria-label="对话名设置"
							value={title}
							onChange={(event) => setTitle(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									saveTitle();
								}
							}}
							maxLength={200}
						/>
						<button type="button" className="st-button" onClick={saveTitle} disabled={saving}>
							保存
						</button>
					</div>
				</section>

				<section className="st-thread-settings-section">
					<h3>标记</h3>
					<div className="st-thread-settings-toggles">
						<button
							type="button"
							className={`st-toggle${pinned ? " is-on" : ""}`}
							aria-pressed={pinned}
							onClick={() => void run({ pinned: !pinned })}
							disabled={saving}
						>
							<Icon name="pin" size={14} />
							<span>{pinned ? "取消置顶" : "置顶对话"}</span>
						</button>
						<button
							type="button"
							className={`st-toggle${favorited ? " is-on" : ""}`}
							aria-pressed={favorited}
							onClick={() => void run({ favorited: !favorited })}
							disabled={saving}
						>
							<Icon name="star" size={14} />
							<span>{favorited ? "取消收藏" : "收藏对话"}</span>
						</button>
					</div>
				</section>

				<section className="st-thread-settings-section">
					<h3>默认 agent</h3>
					<p className="st-thread-settings-note">没有显式 @ 时优先接手；可多选，按保存顺序尝试。</p>
					<div className="st-label-list">
						{agents
							.filter((agent) => agent.enabled || preferred.has(agent.id))
							.map((agent) => (
								<label key={agent.id} className="st-label-check">
									<input
										type="checkbox"
										checked={preferred.has(agent.id)}
										onChange={() => togglePreferred(agent.id)}
										disabled={saving}
									/>
									<span>{agent.displayName}</span>
								</label>
							))}
					</div>
					{agents.length === 0 ? <p className="st-thread-settings-note">还没有可用的 agent</p> : null}
				</section>

				<section className="st-thread-settings-section">
					<h3>标签</h3>
					{labels.length === 0 ? <p className="st-thread-settings-note">还没有标签</p> : null}
					<div className="st-label-list">
						{labels.map((label) => (
							<div key={label.id} className="st-label-row">
								<label className="st-label-check">
									<input
										type="checkbox"
										checked={assigned.has(label.id)}
										onChange={() => toggleLabel(label.id)}
										disabled={saving}
									/>
									<span className="st-label-dot" style={{ background: label.color }} />
									<span>{label.name}</span>
								</label>
								<button
									type="button"
									className="st-icon-button st-label-delete"
									aria-label={`删除标签 ${label.name}`}
									onClick={() => void removeLabel(label.id)}
								>
									<Icon name="close" size={12} />
								</button>
							</div>
						))}
					</div>
					<div className="st-thread-settings-inline">
						<input
							className="st-input"
							aria-label="新标签名称"
							placeholder="新标签名称"
							value={newLabelName}
							onChange={(event) => setNewLabelName(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void addLabel();
								}
							}}
							maxLength={50}
						/>
						<input
							className="st-label-color"
							type="color"
							aria-label="标签颜色"
							value={newLabelColor}
							onChange={(event) => setNewLabelColor(event.target.value)}
						/>
						<button type="button" className="st-button" onClick={() => void addLabel()}>
							新建
						</button>
					</div>
					{labelError ? (
						<p className="st-error" role="alert">
							{labelError}
						</p>
					) : null}
				</section>

				<section className="st-thread-settings-section">
					<h3>对话目标</h3>
					<textarea
						className="st-input st-goal-textarea"
						aria-label="对话目标"
						rows={3}
						maxLength={4000}
						placeholder="例如：完成可审查、可恢复的 Phase C 纵切片"
						value={goalObjective}
						onChange={(event) => setGoalObjective(event.target.value)}
					/>
					<div className="st-thread-settings-inline">
						<select
							className="st-input"
							aria-label="目标状态"
							value={goalStatus}
							onChange={(event) => setGoalStatus(event.target.value as ThreadGoalStatus)}
						>
							{Object.entries(GOAL_STATUS_LABELS).map(([value, label]) => (
								<option key={value} value={value}>
									{label}
								</option>
							))}
						</select>
						<input
							className="st-input"
							aria-label="Token 预算（可选）"
							inputMode="numeric"
							placeholder="Token 预算（可选）"
							value={goalBudget}
							onChange={(event) => setGoalBudget(event.target.value)}
						/>
					</div>
					{thread.goal ? (
						<p className="st-thread-settings-note">
							当前 revision {thread.goal.revision} · {GOAL_STATUS_LABELS[thread.goal.status]}
						</p>
					) : null}
					<div className="st-thread-settings-inline">
						<button type="button" className="st-button" onClick={() => void submitGoal()}>
							保存目标
						</button>
						{thread.goal ? (
							<button
								type="button"
								className="st-button st-button-secondary"
								onClick={() => void clearCurrentGoal()}
							>
								清除目标
							</button>
						) : null}
					</div>
					{goalError ? (
						<p className="st-error" role="alert">
							{goalError}
						</p>
					) : null}
				</section>

				<section className="st-thread-settings-section">
					<h3>删除</h3>
					{confirmDelete ? (
						<div className="st-thread-settings-danger">
							<span>删除后可在回收站恢复。</span>
							<div className="st-thread-settings-inline">
								<button
									type="button"
									className="st-button st-button-danger"
									onClick={() => {
										void deleteThread(thread.id).then((ok) => {
											if (ok) onClose();
										});
									}}
								>
									确认删除
								</button>
								<button type="button" className="st-button st-button-secondary" onClick={() => setConfirmDelete(false)}>
									取消
								</button>
							</div>
						</div>
					) : (
						<button type="button" className="st-button st-button-secondary" onClick={() => setConfirmDelete(true)}>
							<Icon name="trash" size={14} />
							<span>删除对话</span>
						</button>
					)}
				</section>
				{error ? (
					<p className="st-error" role="alert">
						{error}
					</p>
				) : null}
			</div>
		</aside>
	);
	return typeof document === "undefined" ? drawer : createPortal(drawer, document.body);
}
