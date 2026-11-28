import type { ThreadArtifact, ThreadArtifactType, ThreadArtifactsView } from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { artifactsApi, type ArtifactsApi } from "@/domains/artifacts/api";
import { formatRelative } from "@/lib/time";

type Filter = "all" | ThreadArtifactType;

const FILTERS: Array<{ value: Filter; label: string }> = [
	{ value: "all", label: "全部" },
	{ value: "image", label: "图片" },
	{ value: "file", label: "文件" },
	{ value: "audio", label: "语音" },
	{ value: "code", label: "代码" },
	{ value: "text", label: "文本" },
];

const TYPE_LABEL: Record<ThreadArtifactType, string> = {
	image: "图片",
	file: "文件",
	audio: "语音",
	code: "代码",
	text: "文本",
};

const TYPE_ICON: Record<ThreadArtifactType, "image" | "file" | "audio" | "code"> = {
	image: "image",
	file: "file",
	audio: "audio",
	code: "code",
	text: "file",
};

function safeUrl(value: string | undefined): string | undefined {
	if (!value) return undefined;
	try {
		const parsed = new URL(value, window.location.origin);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : undefined;
	} catch {
		return undefined;
	}
}

function formatBytes(size: number | undefined): string | undefined {
	if (size === undefined) return undefined;
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载产物失败";
}

export interface ArtifactsPaneProps {
	threadId: string;
	api?: ArtifactsApi;
	refreshSignal?: number;
}

export function ArtifactsPane({ threadId, api = artifactsApi, refreshSignal = 0 }: ArtifactsPaneProps) {
	const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
	const [view, setView] = useState<ThreadArtifactsView | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [filter, setFilter] = useState<Filter>("all");
	const [query, setQuery] = useState("");
	const [selectedId, setSelectedId] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;
		setStatus("loading");
		api
			.list(threadId)
			.then((result) => {
				if (!alive) return;
				setView(result);
				setStatus("ready");
				setError(undefined);
			})
			.catch((loadError: unknown) => {
				if (!alive) return;
				setStatus("error");
				setError(errorMessage(loadError));
			});
		return () => {
			alive = false;
		};
	}, [api, threadId, refreshSignal]);

	const artifacts = view?.artifacts ?? [];
	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return artifacts.filter((artifact) => {
			if (filter !== "all" && artifact.type !== filter) return false;
			if (needle === "") return true;
			return [artifact.name, artifact.fileName ?? "", artifact.languageHint ?? ""]
				.join(" ")
				.toLowerCase()
				.includes(needle);
		});
	}, [artifacts, filter, query]);
	const selected = artifacts.find((artifact) => artifact.id === selectedId) ?? null;

	const countFor = (value: Filter): number =>
		value === "all" ? artifacts.length : artifacts.filter((artifact) => artifact.type === value).length;

	return (
		<div className="st-artifacts-pane">
			<div className="st-artifacts-list">
				<div className="st-artifacts-toolbar">
					<input
						type="search"
						className="st-artifacts-search"
						placeholder="搜索产物名…"
						aria-label="搜索产物"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				<div className="st-artifact-filters" role="tablist" aria-label="产物类型">
					{FILTERS.map((item) => (
						<button
							key={item.value}
							type="button"
							role="tab"
							aria-selected={filter === item.value}
							className={`st-artifact-filter${filter === item.value ? " is-active" : ""}`}
							onClick={() => setFilter(item.value)}
						>
							{item.label} {countFor(item.value)}
						</button>
					))}
				</div>
				<div className="st-artifact-rows">
					{status === "loading" ? <p className="st-workspace-note">加载产物…</p> : null}
					{status === "error" ? (
						<p className="st-workspace-error" role="alert">
							{error}
						</p>
					) : null}
					{status === "ready" && filtered.length === 0 ? (
						<p className="st-workspace-note">没有匹配的产物</p>
					) : null}
					{filtered.map((artifact) => (
						<button
							key={artifact.id}
							type="button"
							className={`st-artifact-row${selectedId === artifact.id ? " is-selected" : ""}`}
							onClick={() => setSelectedId(artifact.id)}
						>
							<Icon name={TYPE_ICON[artifact.type]} size={14} />
							<span className="st-artifact-row-main">
								<span className="st-artifact-row-name">{artifact.name}</span>
								<span className="st-artifact-row-meta">
									{TYPE_LABEL[artifact.type]} · {formatRelative(artifact.createdAt)}
								</span>
							</span>
						</button>
					))}
					{view?.truncated ? <p className="st-workspace-note">仅扫描最近 500 条消息</p> : null}
				</div>
			</div>
			<section className="st-artifact-detail" aria-label="产物预览">
				<header className="st-workspace-viewer-head">
					<span className="st-workspace-viewer-path">{selected?.name ?? "产物"}</span>
					{selected ? <span className="st-workspace-viewer-size">{TYPE_LABEL[selected.type]}</span> : null}
				</header>
				<div className="st-workspace-viewer-body">
					{selected ? <ArtifactDetail artifact={selected} /> : <p className="st-workspace-empty">选择一个产物查看</p>}
				</div>
			</section>
		</div>
	);
}

function ArtifactDetail({ artifact }: { artifact: ThreadArtifact }) {
	const url = safeUrl(artifact.url);
	const meta = [artifact.mimeType, formatBytes(artifact.fileSize), artifact.languageHint]
		.filter((item): item is string => item !== undefined && item !== "")
		.join(" · ");
	const jumpToSource = () => {
		const target = document.querySelector(
			`[data-message-id="${artifact.sourceMessageId.replaceAll('"', '\\"')}"]`,
		);
		if (target && typeof target.scrollIntoView === "function") {
			target.scrollIntoView({ behavior: "smooth", block: "center" });
		}
	};
	return (
		<div className="st-artifact-detail-body">
			{artifact.type === "image" ? (
				url ? (
					<img className="st-workspace-image" src={url} alt={artifact.name} />
				) : (
					<p className="st-workspace-error">图片地址不可用</p>
				)
			) : null}
			{artifact.type === "audio" ? (
				url ? <audio className="st-workspace-audio" controls src={url} /> : <p className="st-workspace-error">音频地址不可用</p>
			) : null}
			{artifact.type === "file" ? (
				url ? (
					<a className="st-artifact-file-link" href={url} target="_blank" rel="noreferrer">
						{artifact.fileName ?? artifact.name}
					</a>
				) : (
					<span>{artifact.name}</span>
				)
			) : null}
			{artifact.type === "code" && artifact.text ? (
				<pre className="st-artifact-code">
					<code>
						{artifact.text.split("\n").map((line, index) => {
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
			) : null}
			{artifact.type === "text" && artifact.text ? (
				<pre className="st-artifact-code">
					<code>{artifact.text}</code>
				</pre>
			) : null}
			{meta ? <p className="st-workspace-note">{meta}</p> : null}
			<div className="st-artifact-source">
				<span className="st-workspace-note">来源消息</span>
				<button type="button" className="st-link-button" onClick={jumpToSource}>
					跳回原消息
				</button>
			</div>
		</div>
	);
}
