import { type ReactNode, useState } from "react";

import {
	MAX_INTERACTIVE_OPTIONS,
	MAX_RICH_BLOCKS,
	type RichMessageExtra,
} from "@superagentteam/shared/types";

import { requestWorkspaceOpen } from "@/lib/workspace-events";

import { ImageLightbox, type LightboxImage } from "./ImageLightbox";
import { MessageContent } from "./MessageContent";

type RichBlock = RichMessageExtra["blocks"][number];

const MAX_BLOCKS = MAX_RICH_BLOCKS;
const MAX_MEDIA_ITEMS = 8;
const MIN_WIDGET_HEIGHT = 50;
const MAX_WIDGET_HEIGHT = 800;

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function list(value: unknown): unknown[] {
	return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function safeHttpUrl(value: unknown): string | undefined {
	const raw = text(value)?.trim();
	if (!raw) return undefined;
	try {
		const parsed = new URL(raw, window.location.origin);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? raw : undefined;
	} catch {
		return undefined;
	}
}

function safeImageUrl(value: unknown): string | undefined {
	const raw = text(value)?.trim();
	if (raw?.startsWith("data:image/")) return raw;
	return safeHttpUrl(value);
}

function safeAudioUrl(value: unknown): string | undefined {
	const raw = text(value)?.trim();
	if (raw?.startsWith("data:audio/")) return raw;
	return safeHttpUrl(value);
}

function clampWidgetHeight(value: unknown): number {
	const parsed = typeof value === "number" && Number.isFinite(value) ? value : 300;
	return Math.min(MAX_WIDGET_HEIGHT, Math.max(MIN_WIDGET_HEIGHT, Math.round(parsed)));
}

function BlockCard({ block }: { block: Record<string, unknown> }) {
	const title = text(block.title) ?? "卡片";
	const body = text(block.bodyMarkdown);
	const tone = text(block.tone);
	const fields = list(block.fields)
		.map((field) => record(field))
		.filter((field): field is Record<string, unknown> => field !== undefined)
		.slice(0, 12);
	const actions = list(block.actions)
		.map((action) => record(action))
		.filter((action): action is Record<string, unknown> => action !== undefined)
		.slice(0, 6);
	return (
		<section className={`st-rich-card${tone ? ` is-${tone}` : ""}`}>
			<h4 className="st-rich-card-title">{title}</h4>
			{body ? <MessageContent content={body} /> : null}
			{fields.length > 0 ? (
				<dl className="st-rich-fields">
					{fields.map((field, index) => (
						<div className="st-rich-field" key={`${text(field.label) ?? "field"}-${index}`}>
							<dt>{text(field.label) ?? ""}</dt>
							<dd>{text(field.value) ?? ""}</dd>
						</div>
					))}
				</dl>
			) : null}
			{actions.length > 0 ? (
				<div className="st-rich-actions" aria-label="卡片动作（只读）">
					{actions.map((action, index) => (
						<span className="st-rich-action" key={`${text(action.action) ?? "action"}-${index}`}>
							{text(action.label) ?? "动作"}
						</span>
					))}
				</div>
			) : null}
		</section>
	);
}

function BlockDiff({ block }: { block: Record<string, unknown> }) {
	const filePath = text(block.filePath);
	const diff = text(block.diff);
	if (!diff) return <RichFallback kind="diff" reason="缺少 diff 内容" />;
	return (
		<section className="st-rich-diff">
			{filePath ? (
				<div className="st-rich-diff-head">
					<div className="st-rich-diff-path">{filePath}</div>
					<button
						type="button"
						className="st-link-button st-rich-diff-open"
						onClick={() => requestWorkspaceOpen(filePath)}
					>
						在 Workspace 打开
					</button>
				</div>
			) : null}
			<pre>
				<code>
					{diff.split("\n").map((line, index) => {
						const tone = line.startsWith("@@")
							? "is-hunk"
							: line.startsWith("+")
								? "is-add"
								: line.startsWith("-")
									? "is-del"
									: "";
						return (
							<span className={`st-diff-line${tone ? ` ${tone}` : ""}`} key={index}>
								{line === "" ? " " : line}
							</span>
						);
					})}
				</code>
			</pre>
		</section>
	);
}

function BlockChecklist({ block }: { block: Record<string, unknown> }) {
	const title = text(block.title);
	const items = list(block.items)
		.map((item) => record(item))
		.filter((item): item is Record<string, unknown> => item !== undefined)
		.slice(0, 30);
	if (items.length === 0) return <RichFallback kind="checklist" reason="清单为空" />;
	return (
		<section className="st-rich-checklist">
			{title ? <h4 className="st-rich-card-title">{title}</h4> : null}
			<ul>
				{items.map((item, index) => (
					<li key={text(item.id) ?? `item-${index}`} className={item.checked === true ? "is-checked" : ""}>
						<span className="st-rich-check" aria-hidden="true">
							{item.checked === true ? "✓" : "○"}
						</span>
						<span>{text(item.text) ?? ""}</span>
					</li>
				))}
			</ul>
		</section>
	);
}

interface MediaGalleryEntry {
	title?: string;
	media: LightboxImage[];
	hiddenCount: number;
}

function mediaGalleryEntry(block: Record<string, unknown>): MediaGalleryEntry {
	const title = text(block.title);
	const rawItems = list(block.items);
	const items = rawItems
		.map((item) => record(item))
		.filter((item): item is Record<string, unknown> => item !== undefined)
		.slice(0, MAX_MEDIA_ITEMS);
	const media: LightboxImage[] = [];
	for (const item of items) {
		const url = safeImageUrl(item.url);
		if (url === undefined) continue;
		media.push({ url, alt: text(item.alt), caption: text(item.caption) });
	}
	return { title, media, hiddenCount: Math.max(0, rawItems.length - items.length) };
}

function BlockMediaGallery({ block }: { block: Record<string, unknown> }) {
	const [zoomIndex, setZoomIndex] = useState<number | null>(null);
	const { title, media, hiddenCount } = mediaGalleryEntry(block);
	if (media.length === 0) return <RichFallback kind="media_gallery" reason="没有可展示的图片" />;
	return (
		<section className="st-rich-gallery">
			{title ? <h4 className="st-rich-card-title">{title}</h4> : null}
			<div className="st-rich-gallery-grid">
				{media.map((item, index) => (
					<figure className="st-rich-gallery-item" key={`${item.url}-${index}`}>
						<button
							type="button"
							className="st-rich-gallery-open"
							aria-label={`放大查看：${item.alt ?? item.caption ?? `图片 ${index + 1}`}`}
							onClick={() => setZoomIndex(index)}
						>
							<img src={item.url} alt={item.alt ?? item.caption ?? ""} loading="lazy" />
							<span className="st-rich-gallery-zoom" aria-hidden="true">
								⤢
							</span>
						</button>
						{item.caption ? <figcaption>{item.caption}</figcaption> : null}
					</figure>
				))}
			</div>
			{hiddenCount > 0 ? <p className="st-rich-note">还有 {hiddenCount} 张未展示</p> : null}
			<ImageLightbox
				image={zoomIndex === null ? null : (media[zoomIndex] ?? null)}
				images={media}
				index={zoomIndex ?? 0}
				onIndexChange={setZoomIndex}
				onClose={() => setZoomIndex(null)}
			/>
		</section>
	);
}

/** 2027-01-02 bugfix: consecutive 1-item media_gallery blocks render as one gallery grid. */
function BlockMediaGalleryRun({ blocks }: { blocks: Record<string, unknown>[] }) {
	const [zoomIndex, setZoomIndex] = useState<number | null>(null);
	const shots: LightboxImage[] = blocks.map((block) => {
		const entry = mediaGalleryEntry(block);
		const item = entry.media[0]!;
		const caption = entry.title ?? item.caption ?? item.alt;
		return { url: item.url, alt: item.alt ?? caption, caption };
	});
	const single = shots.length === 1;
	return (
		<section className={`st-rich-gallery is-run${single ? " is-single" : ""}`}>
			<div className="st-rich-gallery-grid">
				{shots.map((shot, index) => (
					<figure className="st-rich-gallery-item" key={`${shot.url}-${index}`}>
						<button
							type="button"
							className="st-rich-gallery-open"
							aria-label={`放大查看：${shot.caption ?? shot.alt ?? `图片 ${index + 1}`}`}
							onClick={() => setZoomIndex(index)}
						>
							<img src={shot.url} alt={shot.alt ?? shot.caption ?? ""} loading="lazy" />
							<span className="st-rich-gallery-zoom" aria-hidden="true">
								⤢
							</span>
						</button>
						{shot.caption ? <figcaption title={shot.caption}>{shot.caption}</figcaption> : null}
					</figure>
				))}
			</div>
			<ImageLightbox
				image={zoomIndex === null ? null : (shots[zoomIndex] ?? null)}
				images={shots}
				index={zoomIndex ?? 0}
				onIndexChange={setZoomIndex}
				onClose={() => setZoomIndex(null)}
			/>
		</section>
	);
}

function BlockFile({ block }: { block: Record<string, unknown> }) {
	const fileName = text(block.fileName) ?? "文件";
	const url = safeHttpUrl(block.url);
	const mimeType = text(block.mimeType);
	const fileSize = text(block.fileSize);
	const meta = [mimeType, fileSize].filter((item): item is string => item !== undefined).join(" · ");
	return (
		<section className="st-rich-file">
			{url ? (
				<a href={url} target="_blank" rel="noreferrer">
					{fileName}
				</a>
			) : (
				<span>{fileName}</span>
			)}
			{meta ? <span className="st-rich-file-meta">{meta}</span> : null}
		</section>
	);
}

function BlockAudio({ block }: { block: Record<string, unknown> }) {
	const url = safeAudioUrl(block.url);
	const title = text(block.title);
	const spoken = text(block.text);
	if (!url) {
		return spoken ? <p className="st-rich-audio-text">🔊 {spoken}</p> : <RichFallback kind="audio" reason="缺少音频地址" />;
	}
	return (
		<section className="st-rich-audio">
			{title ? <h4 className="st-rich-card-title">{title}</h4> : null}
			<audio controls preload="none" src={url} />
			{spoken ? <p className="st-rich-audio-text">{spoken}</p> : null}
		</section>
	);
}

function BlockHtmlWidget({ block }: { block: Record<string, unknown> }) {
	const html = text(block.html);
	if (!html) return <RichFallback kind="html_widget" reason="缺少 HTML 内容" />;
	const title = text(block.title) ?? "HTML 小组件";
	return (
		<section className="st-rich-widget">
			<div className="st-rich-widget-title">{title}</div>
			<iframe
				title={title}
				sandbox="allow-scripts"
				srcDoc={html}
				height={clampWidgetHeight(block.height)}
			/>
		</section>
	);
}

type InteractiveType = "select" | "multi-select" | "card-grid" | "confirm";

interface InteractiveOptionView {
	id: string;
	label: string;
	emoji?: string;
	description?: string;
	customInput: boolean;
	customInputPlaceholder?: string;
}

export interface RichBlockResponseInput {
	selectedIds: string[];
	customInput?: string;
}

export type RichBlockRespondHandler = (
	messageId: string,
	blockId: string,
	input: RichBlockResponseInput,
) => Promise<void> | void;

/** F150: one answer inside a grouped decision submit. */
export interface RichBlockGroupAnswerInput {
	blockId: string;
	selectedIds: string[];
	customInput?: string;
}

export type RichBlockGroupRespondHandler = (
	messageId: string,
	groupId: string,
	answers: RichBlockGroupAnswerInput[],
) => Promise<void> | void;

function interactiveOptions(block: Record<string, unknown>): InteractiveOptionView[] {
	return list(block.options)
		.map((option) => record(option))
		.filter((option): option is Record<string, unknown> => option !== undefined)
		.map((option) => ({
			id: text(option.id) ?? "",
			label: text(option.label) ?? "",
			emoji: text(option.emoji),
			description: text(option.description),
			customInput: option.customInput === true,
			customInputPlaceholder: text(option.customInputPlaceholder),
		}))
		.filter((option) => option.id !== "" && option.label !== "")
		.slice(0, MAX_INTERACTIVE_OPTIONS);
}

interface InteractiveQuestionModel {
	blockId: string;
	title?: string;
	description?: string;
	interactiveType: InteractiveType;
	options: InteractiveOptionView[];
	persistedSelected: string[];
	maxSelect?: number;
	disabled: boolean;
}

/** 2027-01-02 bugfix: old blocks may carry the question only inside messageTemplate. */
function titleFromMessageTemplate(template: string | undefined): string | undefined {
	if (!template) return undefined;
	const stripped = template.replaceAll("{selection}", "").replace(/\s+/g, " ").trim();
	const cleaned = stripped.replace(/[\s:：·\-—]+$/u, "").trim();
	return cleaned === "" ? undefined : cleaned;
}

function interactiveQuestionModel(
	block: Record<string, unknown>,
): InteractiveQuestionModel | { fallback: string } {
	const title = text(block.title) ?? titleFromMessageTemplate(text(block.messageTemplate));
	const description = text(block.description);
	const rawType = text(block.interactiveType) ?? "select";
	const interactiveType: InteractiveType | null =
		rawType === "select" || rawType === "multi-select" || rawType === "card-grid" || rawType === "confirm"
			? rawType
			: null;
	const options = interactiveOptions(block);
	const persistedSelected = list(block.selectedIds).filter(
		(id): id is string => typeof id === "string" && options.some((option) => option.id === id),
	);
	const maxSelect =
		typeof block.maxSelect === "number" && Number.isInteger(block.maxSelect) && block.maxSelect > 0
			? block.maxSelect
			: undefined;
	if (list(block.options).length > MAX_INTERACTIVE_OPTIONS) {
		return { fallback: `选项超过 ${MAX_INTERACTIVE_OPTIONS} 个` };
	}
	if (!interactiveType || options.length === 0) {
		return { fallback: options.length === 0 ? "没有可展示的选项" : "未知交互类型" };
	}
	return {
		blockId: String(block.id ?? ""),
		title,
		description,
		interactiveType,
		options,
		persistedSelected,
		maxSelect,
		disabled: block.disabled === true,
	};
}

function InteractiveQuestionView({
	model,
	selected,
	customInput,
	locked,
	onToggle,
	onCustomInputChange,
	children,
}: {
	model: InteractiveQuestionModel;
	selected: string[];
	customInput: string;
	locked: boolean;
	onToggle(optionId: string): void;
	onCustomInputChange(value: string): void;
	children?: ReactNode;
}) {
	const activeOption = model.options.find((option) => selected.includes(option.id));
	const showCustomInput = !locked && activeOption?.customInput === true;
	const renderOption = (option: InteractiveOptionView, index: number) => {
		const isSelected = selected.includes(option.id);
		return (
			<button
				key={option.id || `option-${index}`}
				type="button"
				className={`st-rich-option${isSelected ? " is-selected" : ""}`}
				aria-pressed={isSelected}
				disabled={locked}
				onClick={() => onToggle(option.id)}
			>
				<span className="st-rich-option-label">
					{option.emoji ? <span aria-hidden="true">{option.emoji} </span> : null}
					{option.label}
				</span>
				{option.description ? <small>{option.description}</small> : null}
				{isSelected ? (
					<span className="st-rich-option-check" aria-hidden="true">
						✓
					</span>
				) : null}
			</button>
		);
	};
	return (
		<section className="st-rich-interactive" aria-label={model.title ?? "交互选项"}>
			<h4 className="st-rich-card-title st-rich-interactive-title">{model.title ?? "请选择"}</h4>
			{model.description ? <p className="st-rich-interactive-description">{model.description}</p> : null}
			{model.interactiveType === "confirm" ? (
				<div className="st-rich-confirm-row">
					{(() => {
						const confirmOption = model.options.find((option) => option.id === "__confirm__") ?? model.options[0]!;
						const cancelOption =
							model.options.find((option) => option.id === "__cancel__") ??
							model.options.find((option) => option.id !== confirmOption.id);
						return (
							<>
								{cancelOption ? renderOption(cancelOption, model.options.indexOf(cancelOption)) : null}
								{renderOption(confirmOption, model.options.indexOf(confirmOption))}
							</>
						);
					})()}
				</div>
			) : (
				<div className={`st-rich-options${model.interactiveType === "card-grid" ? " is-grid" : ""}`}>
					{model.options.map(renderOption)}
				</div>
			)}
			{showCustomInput ? (
				<input
					type="text"
					className="st-rich-custom-input"
					value={customInput}
					onChange={(event) => onCustomInputChange(event.target.value)}
					placeholder={activeOption?.customInputPlaceholder ?? "输入你的想法…"}
					aria-label="自定义输入"
					disabled={locked}
				/>
			) : null}
			{children}
		</section>
	);
}

function BlockInteractive({
	block,
	messageId,
	onRespond,
}: {
	block: Record<string, unknown>;
	messageId?: string;
	onRespond?: RichBlockRespondHandler;
}) {
	const model = interactiveQuestionModel(block);
	const [selected, setSelected] = useState<string[]>("fallback" in model ? [] : model.persistedSelected);
	const [customInput, setCustomInput] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [answered, setAnswered] = useState(false);
	const [error, setError] = useState<string>();
	if ("fallback" in model) return <RichFallback kind="interactive" reason={model.fallback} />;

	const interactiveEnabled = messageId !== undefined && onRespond !== undefined;
	const locked = model.disabled || answered || submitting || !interactiveEnabled;
	const activeOption = model.options.find((option) => selected.includes(option.id));
	const customReady = activeOption?.customInput !== true || customInput.trim() !== "";

	const submit = async (ids: string[]) => {
		if (!messageId || !onRespond || ids.length === 0 || locked) return;
		const chosen = model.options.find((option) => ids.includes(option.id));
		const trimmed = chosen?.customInput ? customInput.trim() : "";
		if (chosen?.customInput && trimmed === "") {
			setError("请输入内容后再提交");
			return;
		}
		setSubmitting(true);
		setError(undefined);
		try {
			await onRespond(messageId, model.blockId, {
				selectedIds: ids,
				...(trimmed !== "" ? { customInput: trimmed } : {}),
			});
			setSelected(ids);
			setAnswered(true);
		} catch (submitError) {
			setError(submitError instanceof Error ? submitError.message : "提交失败，请重试");
		} finally {
			setSubmitting(false);
		}
	};

	const toggle = (id: string) => {
		if (locked) return;
		if (model.interactiveType === "multi-select") {
			setSelected((current) => {
				if (current.includes(id)) return current.filter((item) => item !== id);
				if (model.maxSelect !== undefined && current.length >= model.maxSelect) return current;
				return [...current, id];
			});
			return;
		}
		setSelected([id]);
		setCustomInput("");
		setError(undefined);
	};

	const onToggle = (optionId: string) => {
		if (model.interactiveType === "confirm") {
			void submit([optionId]);
			return;
		}
		toggle(optionId);
	};

	return (
		<InteractiveQuestionView
			model={model}
			selected={selected}
			customInput={customInput}
			locked={locked}
			onToggle={onToggle}
			onCustomInputChange={setCustomInput}
		>
			{model.interactiveType !== "confirm" && !locked && selected.length > 0 ? (
				<div className="st-rich-submit-row">
					<button
						type="button"
						className="st-rich-confirm"
						disabled={!onRespond || messageId === undefined || locked || !customReady || selected.length === 0}
						onClick={() => void submit(selected)}
					>
						{submitting
							? "提交中…"
							: model.interactiveType === "multi-select"
								? `确认选择 (${selected.length})`
								: "确认选择"}
					</button>
				</div>
			) : null}
			{!onRespond || !messageId ? <p className="st-rich-note">当前上下文不支持交互提交</p> : null}
			{locked && model.disabled && model.persistedSelected.length > 0 ? (
				<p className="st-rich-note">已提交选择</p>
			) : null}
			{error ? (
				<p className="st-rich-error" role="alert">
					{error}
				</p>
			) : null}
		</InteractiveQuestionView>
	);
}

/** F150: several interactive blocks sharing a groupId — select each, submit once. */
function BlockInteractiveGroup({
	groupId,
	blocks,
	messageId,
	onRespondGroup,
}: {
	groupId: string;
	blocks: Record<string, unknown>[];
	messageId?: string;
	onRespondGroup?: RichBlockGroupRespondHandler;
}) {
	const models = blocks.map(interactiveQuestionModel);
	const fallbackModel = models.find((model): model is { fallback: string } => "fallback" in model);
	const validModels = models.filter((model): model is InteractiveQuestionModel => !("fallback" in model));
	const [answers, setAnswers] = useState<Record<string, { selectedIds: string[]; customInput: string }>>(() => {
		const initial: Record<string, { selectedIds: string[]; customInput: string }> = {};
		for (const model of validModels) {
			initial[model.blockId] = { selectedIds: model.persistedSelected, customInput: "" };
		}
		return initial;
	});
	const [submitting, setSubmitting] = useState(false);
	const [answered, setAnswered] = useState(false);
	const [error, setError] = useState<string>();
	if (fallbackModel) return <RichFallback kind="interactive" reason={fallbackModel.fallback} />;

	const interactiveEnabled = messageId !== undefined && onRespondGroup !== undefined;
	const allDisabled = validModels.length > 0 && validModels.every((model) => model.disabled);
	const locked = allDisabled || answered || submitting || !interactiveEnabled;
	const answerOf = (blockId: string) => answers[blockId] ?? { selectedIds: [], customInput: "" };
	const missingCount = validModels.filter((model) => answerOf(model.blockId).selectedIds.length === 0).length;

	const setAnswer = (blockId: string, next: { selectedIds?: string[]; customInput?: string }) => {
		if (locked) return;
		setAnswers((current) => {
			const previous = current[blockId] ?? { selectedIds: [], customInput: "" };
			return {
				...current,
				[blockId]: {
					selectedIds: next.selectedIds ?? previous.selectedIds,
					customInput: next.customInput ?? previous.customInput,
				},
			};
		});
	};

	const toggleOption = (model: InteractiveQuestionModel, optionId: string) => {
		const current = answerOf(model.blockId);
		if (model.interactiveType === "multi-select") {
			const selectedIds = current.selectedIds.includes(optionId)
				? current.selectedIds.filter((id) => id !== optionId)
				: model.maxSelect !== undefined && current.selectedIds.length >= model.maxSelect
					? current.selectedIds
					: [...current.selectedIds, optionId];
			setAnswer(model.blockId, { selectedIds });
			return;
		}
		setAnswer(model.blockId, { selectedIds: [optionId], customInput: "" });
		setError(undefined);
	};

	const submitGroup = async () => {
		if (!messageId || !onRespondGroup || locked) return;
		if (missingCount > 0) {
			setError(`还有 ${missingCount} 题未选择`);
			return;
		}
		const payload: RichBlockGroupAnswerInput[] = [];
		for (const model of validModels) {
			const answer = answerOf(model.blockId);
			const chosen = model.options.find((option) => answer.selectedIds.includes(option.id));
			const trimmed = chosen?.customInput ? answer.customInput.trim() : "";
			if (chosen?.customInput && trimmed === "") {
				setError(`「${model.title ?? "题目"}」请填写内容后再提交`);
				return;
			}
			payload.push({
				blockId: model.blockId,
				selectedIds: answer.selectedIds,
				...(trimmed !== "" ? { customInput: trimmed } : {}),
			});
		}
		setSubmitting(true);
		setError(undefined);
		try {
			await onRespondGroup(messageId, groupId, payload);
			setAnswered(true);
		} catch (submitError) {
			setError(submitError instanceof Error ? submitError.message : "提交失败，请重试");
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className="st-rich-interactive-group" data-group-id={groupId}>
			{validModels.map((model) => {
				const answer = answerOf(model.blockId);
				return (
					<InteractiveQuestionView
						key={model.blockId}
						model={model}
						selected={answer.selectedIds}
						customInput={answer.customInput}
						locked={locked}
						onToggle={(optionId) => toggleOption(model, optionId)}
						onCustomInputChange={(value) => setAnswer(model.blockId, { customInput: value })}
					/>
				);
			})}
			{!locked ? (
				<div className="st-rich-submit-row st-rich-group-submit-row">
					<button
						type="button"
						className="st-rich-confirm"
						disabled={submitting || missingCount > 0}
						onClick={() => void submitGroup()}
					>
						{submitting ? "提交中…" : missingCount > 0 ? `提交拍板（还有 ${missingCount} 题未选）` : "提交拍板"}
					</button>
				</div>
			) : null}
			{!interactiveEnabled ? <p className="st-rich-note">当前上下文不支持交互提交</p> : null}
			{allDisabled || answered ? <p className="st-rich-note">已提交选择</p> : null}
			{error ? (
				<p className="st-rich-error" role="alert">
					{error}
				</p>
			) : null}
		</div>
	);
}

function RichFallback({ kind, reason }: { kind: string; reason: string }) {
	return (
		<section className="st-rich-fallback">
			<strong>无法展示 {kind} 富块</strong>
			<span>{reason}</span>
		</section>
	);
}

function RichBlockView({
	block,
	messageId,
	onRespond,
}: {
	block: RichBlock;
	messageId?: string;
	onRespond?: RichBlockRespondHandler;
}) {
	const data = block as Record<string, unknown>;
	switch (block.kind) {
		case "card":
			return <BlockCard block={data} />;
		case "diff":
			return <BlockDiff block={data} />;
		case "checklist":
			return <BlockChecklist block={data} />;
		case "media_gallery":
			return <BlockMediaGallery block={data} />;
		case "file":
			return <BlockFile block={data} />;
		case "audio":
			return <BlockAudio block={data} />;
		case "html_widget":
			return <BlockHtmlWidget block={data} />;
		case "interactive":
			return <BlockInteractive block={data} messageId={messageId} onRespond={onRespond} />;
		default:
			return <RichFallback kind={String(block.kind)} reason="未知富块类型" />;
	}
}

function interactiveBlockGroupId(block: RichBlock): string | undefined {
	if (block.kind !== "interactive") return undefined;
	return text((block as Record<string, unknown>).groupId);
}

/** 2027-01-02 bugfix: a media_gallery block that holds exactly one renderable image. */
function isSingleImageGalleryBlock(block: RichBlock): boolean {
	if (block.kind !== "media_gallery") return false;
	const data = block as Record<string, unknown>;
	if (list(data.items).length !== 1) return false;
	return mediaGalleryEntry(data).media.length === 1;
}

export function RichBlocks({
	extra,
	messageId,
	onRespond,
	onRespondGroup,
}: {
	extra?: RichMessageExtra;
	messageId?: string;
	onRespond?: RichBlockRespondHandler;
	onRespondGroup?: RichBlockGroupRespondHandler;
}) {
	const blocks = Array.isArray(extra?.blocks) ? extra.blocks.slice(0, MAX_BLOCKS) : [];
	if (blocks.length === 0) return null;
	const hidden = (extra?.blocks.length ?? 0) - blocks.length;
	const items: Array<
		| { kind: "block"; block: RichBlock }
		| { kind: "group"; groupId: string; blocks: RichBlock[] }
		| { kind: "gallery"; blocks: RichBlock[] }
	> = [];
	const groupIndex = new Map<string, number>();
	for (const block of blocks) {
		const groupId = interactiveBlockGroupId(block);
		if (groupId) {
			const existing = groupIndex.get(groupId);
			if (existing !== undefined) {
				(items[existing] as { kind: "group"; groupId: string; blocks: RichBlock[] }).blocks.push(block);
			} else {
				groupIndex.set(groupId, items.length);
				items.push({ kind: "group", groupId, blocks: [block] });
			}
			continue;
		}
		if (isSingleImageGalleryBlock(block)) {
			const last = items[items.length - 1];
			if (last?.kind === "gallery") {
				last.blocks.push(block);
			} else {
				items.push({ kind: "gallery", blocks: [block] });
			}
			continue;
		}
		items.push({ kind: "block", block });
	}
	return (
		<div className="st-rich-blocks">
			{items.map((item, index) =>
				item.kind === "group" ? (
					<BlockInteractiveGroup
						key={`group:${item.groupId}`}
						groupId={item.groupId}
						blocks={item.blocks.map((block) => block as Record<string, unknown>)}
						messageId={messageId}
						onRespondGroup={onRespondGroup}
					/>
				) : item.kind === "gallery" ? (
					<BlockMediaGalleryRun
						key={`gallery:${item.blocks[0]?.id ?? index}`}
						blocks={item.blocks.map((block) => block as Record<string, unknown>)}
					/>
				) : (
					<RichBlockView
						key={item.block.id || `block-${index}`}
						block={item.block}
						messageId={messageId}
						onRespond={onRespond}
					/>
				),
			)}
			{hidden > 0 ? <p className="st-rich-note">还有 {hidden} 个富块未展示</p> : null}
		</div>
	);
}
