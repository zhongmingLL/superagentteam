import { useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { useAgentStore } from "@/domains/agent/store";
import type { ThreadSettingsPatch, ThreadView } from "@/domains/thread/api";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { listThreadProjects } from "@/domains/thread/projects";
import { useThreadStore } from "@/domains/thread/store";
import { ApiError } from "@/lib/api/client";
import { ProjectBrowser } from "./ProjectBrowser";

export interface NewThreadDialogProps {
	open: boolean;
	onClose: () => void;
	onCreated: (thread: ThreadView) => void;
}

export function NewThreadDialog({ open, onClose, onCreated }: NewThreadDialogProps) {
	const create = useThreadStore((state) => state.create);
	const updateSettings = useThreadStore((state) => state.updateSettings);
	const threads = useThreadStore((state) => state.threads);
	const presetProjectPath = useNewThreadDialog((state) => state.presetProjectPath);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const loadAgents = useAgentStore((state) => state.load);
	const [title, setTitle] = useState("");
	const [projectPath, setProjectPath] = useState("");
	const [pinOnCreate, setPinOnCreate] = useState(false);
	const [selectedAgents, setSelectedAgents] = useState<string[]>([]);
	const [leadArchitect, setLeadArchitect] = useState("");
	const [agentsOpen, setAgentsOpen] = useState(false);
	const [browserOpen, setBrowserOpen] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [submitting, setSubmitting] = useState(false);
	const idempotencyKey = useRef<string | null>(null);
	const createdThread = useRef<ThreadView | null>(null);
	const titleInput = useRef<HTMLInputElement>(null);
	const dialogRef = useRef<HTMLDivElement>(null);
	const previousFocus = useRef<HTMLElement | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	const presetRef = useRef(presetProjectPath);
	presetRef.current = presetProjectPath;

	const projects = useMemo(() => listThreadProjects(threads), [threads]);
	const enabledAgents = useMemo(() => agents.filter((agent) => agent.enabled), [agents]);
	const architectAgents = useMemo(
		() =>
			enabledAgents.filter(
				(agent) => agent.sopDefinitionId === "development" && agent.roleId === "architect",
			),
		[enabledAgents],
	);

	useEffect(() => {
		if (!open) return;
		previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		const initialProjects = listThreadProjects(useThreadStore.getState().threads);
		setTitle("");
		setProjectPath(presetRef.current ?? initialProjects[0]?.path ?? "");
		setPinOnCreate(false);
		setSelectedAgents([]);
		setLeadArchitect("");
		setAgentsOpen(false);
		setBrowserOpen(false);
		setError(undefined);
		setSubmitting(false);
		idempotencyKey.current = null;
		createdThread.current = null;
		const timer = setTimeout(() => titleInput.current?.focus(), 0);
		const onKey = (event: KeyboardEvent): void => {
			if (event.key === "Escape") {
				onCloseRef.current();
				return;
			}
			if (event.key !== "Tab" || !dialogRef.current) return;
			const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
				'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
			);
			if (focusable.length === 0) return;
			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			if (event.shiftKey && document.activeElement === first) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && document.activeElement === last) {
				event.preventDefault();
				first.focus();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("keydown", onKey);
			previousFocus.current?.focus();
		};
	}, [open]);

	useEffect(() => {
		if (open && agentStatus === "idle") void loadAgents();
	}, [open, agentStatus, loadAgents]);

	if (!open) return null;

	const submit = async (event: React.FormEvent): Promise<void> => {
		event.preventDefault();
		if (browserOpen) {
			setError("请先选择此文件夹，或返回项目列表。");
			return;
		}
		const trimmedPath = projectPath.trim();
		if (trimmedPath === "") {
			setError("请选择项目或填写项目路径（daemon 需要一个真实目录）");
			return;
		}
		idempotencyKey.current ??= crypto.randomUUID();
		setSubmitting(true);
		setError(undefined);
		try {
			let thread = createdThread.current;
			if (!thread) {
				thread = await create({
					projectPath: trimmedPath,
					...(title.trim() === "" ? {} : { title: title.trim() }),
					idempotencyKey: idempotencyKey.current,
					...(leadArchitect !== ""
						? {
								sopBinding: {
									sopDefinitionId: "development",
									roleAssignments: { architect: leadArchitect },
								},
							}
						: {}),
				});
				createdThread.current = thread;
			}
			const patch: ThreadSettingsPatch = {};
			if (pinOnCreate) patch.pinned = true;
			if (selectedAgents.length > 0) patch.preferredAgents = selectedAgents;
			if (Object.keys(patch).length > 0) {
				thread = await updateSettings(thread.id, patch);
				createdThread.current = thread;
			}
			onCreated(thread);
		} catch (caught) {
			if (caught instanceof ApiError && caught.code === "project_path_invalid") {
				setError("请填写一个存在的绝对目录路径");
			} else {
				const message = caught instanceof Error ? caught.message : "创建对话失败";
				setError(
					createdThread.current
						? `对话已创建，但保存设置失败：${message}；重试将只重新保存设置。`
						: message,
				);
			}
		} finally {
			setSubmitting(false);
		}
	};

	const toggleAgent = (agentId: string): void => {
		setSelectedAgents((current) =>
			current.includes(agentId) ? current.filter((id) => id !== agentId) : [...current, agentId],
		);
	};

	return (
		<div className="st-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
			<div
				ref={dialogRef}
				className="st-dialog st-new-thread-dialog"
				role="dialog"
				aria-modal="true"
				aria-labelledby="st-new-thread-title"
			>
				<header className="st-new-thread-head">
					<h2 id="st-new-thread-title">新建对话</h2>
					<button type="button" className="st-icon-button" aria-label="关闭新建对话" onClick={onClose}>
						<Icon name="close" size={18} />
					</button>
				</header>
				<form onSubmit={(event) => void submit(event)}>
					<input
						ref={titleInput}
						className="st-new-thread-title"
						aria-label="对话标题"
						value={title}
						onChange={(event) => setTitle(event.target.value)}
						placeholder="对话标题（可选）"
						autoComplete="off"
						maxLength={200}
					/>

					{browserOpen ? (
						<ProjectBrowser
							initialPath={projectPath.trim() || undefined}
							onSelect={(path) => {
								setProjectPath(path);
								setBrowserOpen(false);
								setError(undefined);
							}}
							onCancel={() => setBrowserOpen(false)}
						/>
					) : (
						<>
							<section className="st-new-thread-projects-section" aria-labelledby="st-new-thread-projects-label">
								<div className="st-new-thread-section-label" id="st-new-thread-projects-label">
									选择项目
								</div>
								{projects.length === 0 ? (
									<p className="st-field-note">还没有已加载的项目，请在下方浏览或输入路径。</p>
								) : (
									<div className="st-new-thread-projects" role="listbox" aria-label="已有项目">
										{projects.map((project) => {
											const selected = projectPath === project.path;
											return (
												<button
													key={project.path}
													type="button"
													role="option"
													aria-selected={selected}
													aria-label={`选择项目 ${project.name}，路径 ${project.path}`}
													className={`st-new-thread-project${selected ? " is-selected" : ""}`}
													onClick={() => {
														setProjectPath(project.path);
														setError(undefined);
													}}
												>
													<Icon name="folder" size={16} />
													<span className="st-new-thread-project-body">
														<span className="st-new-thread-project-name">{project.name}</span>
														<span className="st-new-thread-project-path">{project.path}</span>
													</span>
													<span className="st-new-thread-check" aria-hidden="true">
														{selected ? <Icon name="check" size={12} /> : null}
													</span>
												</button>
											);
										})}
									</div>
								)}
							</section>

							<div className="st-field st-new-thread-path-field">
								<span>项目路径</span>
								<div className="st-new-thread-path-row">
									<button
										type="button"
										className="st-button st-button-secondary st-new-thread-browse"
										onClick={() => setBrowserOpen(true)}
									>
										<Icon name="folder" size={14} />
										浏览文件夹…
									</button>
									<input
										aria-label="项目路径"
										value={projectPath}
										onChange={(event) => setProjectPath(event.target.value)}
										placeholder="/path/to/project"
										autoComplete="off"
									/>
								</div>
							</div>
							{projectPath.trim() !== "" ? (
								<p className="st-field-note st-new-thread-selected-path" title={projectPath.trim()}>
									已选：{projectPath.trim()}
								</p>
							) : null}
						</>
					)}

					<div className="st-new-thread-options">
						{architectAgents.length > 0 ? (
							<label className="st-new-thread-lead-architect">
								<span>主架构师（可选 · 启用开发 SOP）</span>
								<select
									aria-label="主架构师"
									value={leadArchitect}
									onChange={(event) => setLeadArchitect(event.target.value)}
								>
									<option value="">不启用 SOP</option>
									{architectAgents.map((agent) => (
										<option key={agent.id} value={agent.id}>
											{agent.displayName}
										</option>
									))}
								</select>
							</label>
						) : null}
						<label className="st-new-thread-pin">
							<input
								type="checkbox"
								checked={pinOnCreate}
								onChange={(event) => setPinOnCreate(event.target.checked)}
							/>
							<span>创建后置顶</span>
						</label>
						{enabledAgents.length > 0 ? (
							<button
								type="button"
								className="st-new-thread-agent-toggle"
								aria-expanded={agentsOpen}
								onClick={() => setAgentsOpen((value) => !value)}
							>
								<span>默认 Agent（可选）</span>
								{selectedAgents.length > 0 ? (
									<span className="st-new-thread-agent-count">已选 {selectedAgents.length}</span>
								) : null}
								<Icon
									name="chevron"
									size={12}
									className={`st-new-thread-chevron${agentsOpen ? " is-open" : ""}`}
								/>
							</button>
						) : null}
					</div>

					{agentsOpen && enabledAgents.length > 0 ? (
						<div className="st-new-thread-agents" aria-label="选择默认 Agent">
							{enabledAgents.map((agent) => (
								<label key={agent.id} className="st-new-thread-agent">
									<input
										type="checkbox"
										checked={selectedAgents.includes(agent.id)}
										onChange={() => toggleAgent(agent.id)}
									/>
									<span>{agent.displayName}</span>
								</label>
							))}
						</div>
					) : null}

					{error ? <p className="st-error">{error}</p> : null}
					<div className="st-dialog-actions">
						<button type="button" className="st-button st-button-secondary" onClick={onClose} disabled={submitting}>
							取消
						</button>
						<button type="submit" className="st-button" disabled={submitting || browserOpen}>
							{submitting ? "创建中…" : "创建对话"}
						</button>
					</div>
				</form>
			</div>
		</div>
	);
}
