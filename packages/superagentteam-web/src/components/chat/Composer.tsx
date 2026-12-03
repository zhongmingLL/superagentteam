import { useEffect, useId, useMemo, useRef, useState } from "react";

import {
	ALLOWED_IMAGE_MIME_TYPES,
	MAX_ATTACHMENT_BYTES,
	MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES,
	MAX_MESSAGE_ATTACHMENTS,
	type AllowedImageMimeType,
	type MessageAttachmentInput,
} from "@superagentteam/shared/types";

import type { AgentView } from "@/domains/agent/api";
import type { ReplyTarget } from "@/domains/chat/store";
import { Icon } from "@/components/ui/Icon";
import { onQuoteToComposer } from "@/lib/workspace-events";

export interface ComposerProps {
	threadId: string;
	onSend: (
		content: string,
		idempotencyKey: string,
		targetAgentIds?: string[],
		attachments?: MessageAttachmentInput[],
		replyTo?: string,
	) => Promise<void>;
	agents?: AgentView[];
	liveAgentIds?: string[];
	onStopAll?: () => Promise<void>;
	replyTo?: ReplyTarget | null;
	onClearReply?: () => void;
	disabled?: boolean;
	disabledReason?: string;
}

interface PendingAttachment {
	key: string;
	fileName: string;
	mimeType: AllowedImageMimeType;
	size: number;
	dataBase64: string;
	previewUrl: string;
}

interface MentionTrigger {
	start: number;
	query: string;
}

function draftKey(threadId: string): string {
	return `superagentteam:draft:${threadId}`;
}

function readDraft(threadId: string): string {
	try {
		return window.sessionStorage.getItem(draftKey(threadId)) ?? "";
	} catch {
		return "";
	}
}

function writeDraft(threadId: string, content: string): void {
	try {
		if (content === "") window.sessionStorage.removeItem(draftKey(threadId));
		else window.sessionStorage.setItem(draftKey(threadId), content);
	} catch {
		// Storage can be unavailable in privacy modes; the in-memory draft still works.
	}
}

/** Clowder-style trigger: an @ at a word boundary followed by a non-space query. */
function detectMentionTrigger(text: string, caret: number): MentionTrigger | null {
	const before = text.slice(0, caret);
	const at = before.lastIndexOf("@");
	if (at < 0) return null;
	const previous = at > 0 ? before[at - 1] : "";
	const fragment = before.slice(at + 1);
	if (previous !== "" && !/[\s，。！？、：；,.!?:;（）【】「」『』<>]/u.test(previous)) return null;
	if (/\s/u.test(fragment)) return null;
	return { start: at, query: fragment };
}

function mentionPatternOf(agent: AgentView): string {
	return (agent.mentionPatterns?.[0] ?? agent.displayName).replace(/^@+/, "");
}

function formatSize(bytes: number): string {
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
	return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function readImage(file: File): Promise<{ dataBase64: string; previewUrl: string }> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
		reader.onload = () => {
			const dataUrl = typeof reader.result === "string" ? reader.result : "";
			const comma = dataUrl.indexOf(",");
			if (comma < 0) {
				reject(new Error(`无法读取 ${file.name}`));
				return;
			}
			resolve({ dataBase64: dataUrl.slice(comma + 1), previewUrl: dataUrl });
		};
		reader.readAsDataURL(file);
	});
}

export function Composer({
	threadId,
	onSend,
	agents = [],
	liveAgentIds = [],
	onStopAll,
	replyTo = null,
	onClearReply,
	disabled = false,
	disabledReason,
}: ComposerProps) {
	const [content, setContent] = useState(() => readDraft(threadId));
	const [sending, setSending] = useState(false);
	const [stopping, setStopping] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [attachmentError, setAttachmentError] = useState<string | undefined>();
	const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
	const [targetAgentId, setTargetAgentId] = useState("");
	const [mention, setMention] = useState<MentionTrigger | null>(null);
	const [activeMention, setActiveMention] = useState(0);
	const [menuOpen, setMenuOpen] = useState(false);
	const idempotencyKey = useRef<string | null>(null);
	const keyedContent = useRef<string | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const composerRef = useRef<HTMLDivElement>(null);
	const mentionListId = useId();
	const enabledAgents = agents.filter((agent) => agent.enabled);
	const selectedTarget = enabledAgents.some((agent) => agent.id === targetAgentId) ? targetAgentId : "";
	const hasLive = liveAgentIds.length > 0 && onStopAll !== undefined;

	const mentionOptions = useMemo(() => {
		const query = (mention?.query ?? "").toLocaleLowerCase();
		return enabledAgents
			.filter((agent) => (agent.mentionPatterns?.length ?? 0) > 0)
			.filter((agent) =>
				[agent.displayName, agent.id, agent.roleDescription ?? "", ...(agent.mentionPatterns ?? [])]
					.join(" ")
					.toLocaleLowerCase()
					.includes(query),
			)
			.slice(0, 20);
	}, [enabledAgents, mention?.query]);
	const activeMentionIndex = Math.min(activeMention, Math.max(0, mentionOptions.length - 1));

	useEffect(() => {
		writeDraft(threadId, content);
	}, [threadId, content]);

	useEffect(() => {
		return onQuoteToComposer(({ text, path, line }) => {
			const label = path !== undefined ? `${path}${line !== undefined ? `:${line}` : ""}` : "";
			const header = label !== "" ? `\`${label}\`\n` : "";
			const quoted = `${header}> ${text.replace(/\n/g, "\n> ")}\n\n`;
			setContent((previous) => (previous.trim() === "" ? quoted : `${previous.replace(/\s+$/, "")}\n\n${quoted}`));
			requestAnimationFrame(() => textareaRef.current?.focus());
		});
	}, []);

	useEffect(() => {
		if (!mention && !menuOpen) return;
		const close = (event: PointerEvent) => {
			const root = composerRef.current;
			if (root && event.target instanceof Node && root.contains(event.target)) return;
			setMention(null);
			setMenuOpen(false);
		};
		document.addEventListener("pointerdown", close);
		return () => document.removeEventListener("pointerdown", close);
	}, [mention, menuOpen]);

	useEffect(() => {
		const element = textareaRef.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
	}, [content]);

	const addFiles = async (files: readonly File[]): Promise<void> => {
		const images = files.filter((file) => file.type.startsWith("image/"));
		if (images.length === 0) return;
		setAttachmentError(undefined);
		const accepted: PendingAttachment[] = [];
		let total = attachments.reduce((sum, attachment) => sum + attachment.size, 0);
		for (const file of images) {
			if (attachments.length + accepted.length >= MAX_MESSAGE_ATTACHMENTS) {
				setAttachmentError(`最多附带 ${MAX_MESSAGE_ATTACHMENTS} 张图片。`);
				break;
			}
			if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
				setAttachmentError(`${file.name} 不是支持的图片格式（PNG/JPEG/WebP/GIF）。`);
				continue;
			}
			if (file.size > MAX_ATTACHMENT_BYTES) {
				setAttachmentError(`${file.name} 超过 ${formatSize(MAX_ATTACHMENT_BYTES)}。`);
				continue;
			}
			if (total + file.size > MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES) {
				setAttachmentError(`图片总大小超过 ${formatSize(MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES)}。`);
				break;
			}
			try {
				const data = await readImage(file);
				accepted.push({
					key: crypto.randomUUID(),
					fileName: file.name,
					mimeType: file.type as AllowedImageMimeType,
					size: file.size,
					dataBase64: data.dataBase64,
					previewUrl: data.previewUrl,
				});
				total += file.size;
			} catch (caught) {
				setAttachmentError(caught instanceof Error ? caught.message : "读取图片失败。");
			}
		}
		if (accepted.length > 0) setAttachments((current) => [...current, ...accepted]);
	};

	const removeAttachment = (key: string): void => {
		setAttachments((current) => current.filter((attachment) => attachment.key !== key));
	};

	const insertMention = (agent: AgentView): void => {
		const pattern = mentionPatternOf(agent);
		const start = mention?.start ?? content.length;
		const caret = textareaRef.current?.selectionStart ?? content.length;
		const end = Math.max(start, Math.min(caret, content.length));
		const insertion = `@${pattern} `;
		const next = `${content.slice(0, start)}${insertion}${content.slice(end)}`;
		setContent(next);
		setMention(null);
		requestAnimationFrame(() => {
			const element = textareaRef.current;
			if (!element) return;
			element.focus();
			const position = start + insertion.length;
			element.setSelectionRange(position, position);
		});
	};

	const openMentionPicker = (): void => {
		const element = textareaRef.current;
		if (!element || disabled) return;
		const start = element.selectionStart ?? content.length;
		const end = element.selectionEnd ?? start;
		setContent(`${content.slice(0, start)}@${content.slice(end)}`);
		setMention({ start, query: "" });
		setActiveMention(0);
		setMenuOpen(false);
		requestAnimationFrame(() => {
			element.focus();
			element.setSelectionRange(start + 1, start + 1);
		});
	};

	const submit = async (): Promise<void> => {
		const text = content.trim();
		if ((text === "" && attachments.length === 0) || sending || disabled) return;

		const attachmentKey = attachments
			.map((attachment) => `${attachment.key}:${attachment.fileName}:${attachment.size}`)
			.join("|");
		const keyed = `${text}\u0000${attachmentKey}`;
		if (idempotencyKey.current === null || keyedContent.current !== keyed) {
			idempotencyKey.current = crypto.randomUUID();
			keyedContent.current = keyed;
		}

		setSending(true);
		setError(undefined);
		try {
			const inputs: MessageAttachmentInput[] =
				attachments.length > 0
					? attachments.map((attachment) => ({
							fileName: attachment.fileName,
							mimeType: attachment.mimeType,
							dataBase64: attachment.dataBase64,
						}))
					: [];
			const replyToId = replyTo?.messageId;
			const targets = selectedTarget === "" ? undefined : [selectedTarget];
			const attachmentInput = inputs.length > 0 ? inputs : undefined;
			if (replyToId === undefined) {
				if (targets === undefined && attachmentInput === undefined) await onSend(text, idempotencyKey.current);
				else if (attachmentInput === undefined) await onSend(text, idempotencyKey.current, targets);
				else if (targets === undefined) await onSend(text, idempotencyKey.current, undefined, attachmentInput);
				else await onSend(text, idempotencyKey.current, targets, attachmentInput);
			} else {
				await onSend(text, idempotencyKey.current, targets, attachmentInput, replyToId);
			}
			idempotencyKey.current = null;
			keyedContent.current = null;
			setContent("");
			setAttachments([]);
			setAttachmentError(undefined);
			onClearReply?.();
			writeDraft(threadId, "");
		} catch (caught) {
			setError(caught instanceof Error ? `发送失败：${caught.message}。草稿已保留，可重试。` : "发送失败，草稿已保留。");
		} finally {
			setSending(false);
		}
	};

	const stopAll = async (): Promise<void> => {
		if (!onStopAll || stopping) return;
		setStopping(true);
		setError(undefined);
		try {
			await onStopAll();
		} catch (caught) {
			setError(caught instanceof Error ? `停止失败：${caught.message}` : "停止失败，请重试。");
		} finally {
			setStopping(false);
		}
	};

	if (disabled) {
		return (
			<div className="st-composer is-disabled">
				<p className="st-composer-note">{disabledReason ?? "当前对话不能发送消息。"}</p>
			</div>
		);
	}

	const canSend = (content.trim() !== "" || attachments.length > 0) && !sending;

	return (
		<div className="st-composer" ref={composerRef}>
			{error ? (
				<p className="st-error" role="alert">
					{error}
				</p>
			) : null}
			<div className="st-composer-box">
				{replyTo ? (
					<div className="st-composer-reply">
						<div className="st-composer-reply-copy">
							<strong>引用 {replyTo.senderLabel}</strong>
							<span>{replyTo.content.replace(/\s+/g, " ").slice(0, 120) || "（无文字内容）"}</span>
						</div>
						<button type="button" aria-label="取消引用" onClick={onClearReply} disabled={sending}>
							<Icon name="close" size={12} />
						</button>
					</div>
				) : null}
				{mention ? (
					<div
						className="st-mention-menu"
						id={mentionListId}
						role="listbox"
						aria-label="选择要提到的成员"
						data-testid="mention-menu"
					>
						{mentionOptions.map((agent, index) => (
							<button
								key={agent.id}
								id={`${mentionListId}-${index}`}
								type="button"
								role="option"
								aria-selected={index === activeMentionIndex}
								className={`st-mention-option${index === activeMentionIndex ? " is-active" : ""}`}
								data-testid={`mention-option-${agent.id}`}
								onMouseDown={(event) => event.preventDefault()}
								onClick={() => insertMention(agent)}
							>
								<span
									className="st-mention-avatar"
									style={agent.color ? { background: agent.color.primary } : undefined}
									aria-hidden="true"
								>
									{agent.displayName.slice(0, 1)}
								</span>
								<span className="st-mention-copy">
									<strong>{agent.displayName}</strong>
									<small>{agent.roleDescription ?? agent.id}</small>
								</span>
								<code>@{mentionPatternOf(agent)}</code>
							</button>
						))}
						{mentionOptions.length === 0 ? <p className="st-mention-empty">没有匹配的成员</p> : null}
					</div>
				) : null}
				{menuOpen ? (
					<div className="st-composer-menu" role="menu" aria-label="更多输入选项">
						<button
							type="button"
							role="menuitem"
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => {
								setMenuOpen(false);
								fileInputRef.current?.click();
							}}
						>
							<Icon name="image" size={15} />
							<span>
								<strong>上传图片</strong>
								<small>PNG / JPEG / WebP / GIF，最多 {MAX_MESSAGE_ATTACHMENTS} 张</small>
							</span>
						</button>
						<button
							type="button"
							role="menuitem"
							onMouseDown={(event) => event.preventDefault()}
							onClick={openMentionPicker}
						>
							<Icon name="at" size={15} />
							<span>
								<strong>提到成员</strong>
								<small>插入 @ 并选择 thread 成员</small>
							</span>
						</button>
					</div>
				) : null}
				<input
					ref={fileInputRef}
					type="file"
					accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
					multiple
					hidden
					data-testid="composer-file-input"
					onChange={(event) => {
						const files = event.target.files ? [...event.target.files] : [];
						event.target.value = "";
						void addFiles(files);
					}}
				/>
				{attachments.length > 0 ? (
					<div className="st-composer-attachments" aria-label="待发送图片">
						{attachments.map((attachment) => (
							<div className="st-composer-attachment" key={attachment.key}>
								<img src={attachment.previewUrl} alt={attachment.fileName} />
								<span title={attachment.fileName}>{attachment.fileName}</span>
								<button
									type="button"
									aria-label={`移除 ${attachment.fileName}`}
									onClick={() => removeAttachment(attachment.key)}
									disabled={sending}
								>
									<Icon name="close" size={11} />
								</button>
							</div>
						))}
					</div>
				) : null}
				{attachmentError ? (
					<p className="st-composer-attachment-error" role="alert">
						{attachmentError}
					</p>
				) : null}
				<textarea
					ref={textareaRef}
					value={content}
					onChange={(event) => {
						const next = event.target.value;
						setContent(next);
						const trigger = detectMentionTrigger(next, event.target.selectionStart ?? next.length);
						setMention(trigger);
						if (trigger) setMenuOpen(false);
						setActiveMention(0);
					}}
					onPaste={(event) => {
						const files = event.clipboardData?.files ? [...event.clipboardData.files] : [];
						if (files.some((file) => file.type.startsWith("image/"))) {
							event.preventDefault();
							void addFiles(files);
						}
					}}
					onKeyDown={(event) => {
						if (event.nativeEvent.isComposing || event.keyCode === 229) return;
						if (mention) {
							if (event.key === "Escape") {
								event.preventDefault();
								setMention(null);
								return;
							}
							if (event.key === "ArrowDown" || event.key === "ArrowUp") {
								event.preventDefault();
								if (mentionOptions.length > 0) {
									setActiveMention(
										(activeMentionIndex + (event.key === "ArrowDown" ? 1 : -1) + mentionOptions.length) %
											mentionOptions.length,
									);
								}
								return;
							}
							if ((event.key === "Enter" || event.key === "Tab") && mentionOptions.length > 0) {
								event.preventDefault();
								const option = mentionOptions[activeMentionIndex];
								if (option) insertMention(option);
								return;
							}
							if (event.key === "Enter" && mentionOptions.length === 0) {
								event.preventDefault();
								setMention(null);
								return;
							}
						}
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							void submit();
						}
					}}
					placeholder="输入消息，Enter 发送，Shift+Enter 换行；输入 @ 选择成员"
					aria-label="消息内容"
					aria-autocomplete="list"
					aria-controls={mention ? mentionListId : undefined}
					aria-activedescendant={mention && mentionOptions.length > 0 ? `${mentionListId}-${activeMentionIndex}` : undefined}
					rows={1}
					readOnly={sending}
				/>
				<div className="st-composer-toolbar">
					<div className="st-composer-tools">
						<button
							type="button"
							className="st-tool-button"
							onClick={() => {
								setMention(null);
								setMenuOpen((value) => !value);
							}}
							aria-label="更多输入选项"
							aria-expanded={menuOpen}
							title="更多输入选项"
							disabled={sending}
						>
							<Icon name="plus" size={15} />
						</button>
						<button
							type="button"
							className="st-tool-button"
							onClick={openMentionPicker}
							aria-label="插入 @ 或选择成员"
							title="插入 @ 或选择成员"
							disabled={sending}
						>
							<Icon name="at" size={15} />
						</button>
						{enabledAgents.length > 0 ? (
							<div className="st-composer-target">
								<label htmlFor={`st-target-${threadId}`}>发给</label>
								<select
									id={`st-target-${threadId}`}
									aria-label="收件人"
									value={selectedTarget}
									onChange={(event) => setTargetAgentId(event.target.value)}
									disabled={sending}
								>
									<option value="">自动</option>
									{enabledAgents.map((agent) => (
										<option value={agent.id} key={agent.id}>
											{agent.displayName}
										</option>
									))}
								</select>
							</div>
						) : null}
					</div>
					<div className="st-composer-actions">
						<span className="st-composer-hint">Enter 发送 · Shift+Enter 换行</span>
						{hasLive ? (
							<button
								type="button"
								className="st-stop-button"
								onClick={() => void stopAll()}
								disabled={stopping}
								title={stopping ? "正在停止" : "停止当前对话全部回复"}
								aria-label="停止生成"
							>
								<svg viewBox="0 0 20 20" aria-hidden="true">
									<rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" />
								</svg>
							</button>
						) : null}
						<button
							type="button"
							className="st-send-button"
							onClick={() => void submit()}
							disabled={!canSend}
						>
							<Icon name="send" size={13} />
							<span>{sending ? "发送中…" : "发送"}</span>
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}
