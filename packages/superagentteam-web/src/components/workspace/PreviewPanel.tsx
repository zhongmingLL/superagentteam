import { type FormEvent, useEffect, useState } from "react";

import { parsePreviewInput } from "@/domains/preview/url";
import { useWorkspaceStore } from "@/domains/workspace/store";

export function PreviewPanel() {
	const threadId = useWorkspaceStore((state) => state.threadId);
	const target = useWorkspaceStore((state) => state.previewTarget);
	const openPreview = useWorkspaceStore((state) => state.openPreview);
	const [input, setInput] = useState(target?.url ?? "");
	const [error, setError] = useState<string | null>(null);
	const [reloadKey, setReloadKey] = useState(0);
	const [narrow, setNarrow] = useState(false);

	useEffect(() => {
		if (!target) return;
		setInput(target.url);
		setError(null);
		setReloadKey(0);
	}, [target]);

	const submit = (event: FormEvent): void => {
		event.preventDefault();
		if (!threadId) return;
		const parsed = parsePreviewInput(input);
		if (!parsed.ok) {
			setError(parsed.error);
			return;
		}
		setError(null);
		openPreview(threadId, parsed.target);
	};

	return (
		<section className="st-preview-panel" aria-label="页面预览">
			<form className="st-preview-toolbar" onSubmit={submit}>
				<input
					className="st-preview-input"
					value={input}
					onChange={(event) => setInput(event.target.value)}
					placeholder="端口或 http://localhost:5173/"
					aria-label="预览地址"
				/>
				<button type="submit" className="st-preview-button">
					打开
				</button>
				{target ? (
					<>
						<button
							type="button"
							className="st-preview-button"
							onClick={() => setReloadKey((key) => key + 1)}
						>
							刷新
						</button>
						<a className="st-preview-button" href={target.url} target="_blank" rel="noreferrer">
							新窗口
						</a>
						<button
							type="button"
							className={`st-preview-button${narrow ? " is-active" : ""}`}
							aria-pressed={narrow}
							onClick={() => setNarrow((value) => !value)}
						>
							{narrow ? "宽屏" : "窄屏"}
						</button>
					</>
				) : null}
			</form>
			{error ? (
				<p className="st-preview-error" role="alert">
					{error}
				</p>
			) : null}
			{target ? (
				<>
					<div className={`st-preview-stage${narrow ? " is-narrow" : ""}`}>
						<iframe
							key={`${target.nonce}:${reloadKey}`}
							className="st-preview-frame"
							src={target.url}
							title={`页面预览 ${target.url}`}
							sandbox="allow-scripts allow-forms allow-popups allow-downloads allow-same-origin"
							referrerPolicy="no-referrer"
						/>
					</div>
					<p className="st-preview-hint">
						只允许 localhost / 127.0.0.1 的开发端口；页面空白时可能是目标拒绝 iframe 嵌入或尚未启动，可点「新窗口」打开。
					</p>
				</>
			) : (
				<div className="st-preview-empty">
					<h3>页面预览</h3>
					<p>
						输入正在运行的 localhost 端口或 URL（例如 5173 / http://localhost:5173/），或由 agent 调用{" "}
						<code>superagentteam_preview_open</code> 打开。
					</p>
					<p>只允许 localhost / 127.0.0.1 的开发端口；SuperAgentTeam/Clowder 服务端口会被拒绝。</p>
				</div>
			)}
		</section>
	);
}
