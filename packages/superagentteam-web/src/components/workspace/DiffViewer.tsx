import { useEffect, useMemo, useState } from "react";

import { type DiffLine, parseUnifiedDiff, toSplitRows } from "@/lib/diff-parse";

export interface DiffViewerProps {
	diff: string;
	filePath?: string;
	className?: string;
}

type Mode = "unified" | "split";

function toneClass(kind: DiffLine["kind"]): string {
	return kind === "add" ? "is-add" : kind === "del" ? "is-del" : "";
}

export function DiffViewer({ diff, filePath, className }: DiffViewerProps) {
	const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);
	const [mode, setMode] = useState<Mode>("split");

	useEffect(() => {
		if (typeof window.matchMedia !== "function") return;
		const media = window.matchMedia("(max-width: 900px)");
		const apply = (): void => {
			if (media.matches) setMode("unified");
		};
		apply();
		media.addEventListener("change", apply);
		return () => media.removeEventListener("change", apply);
	}, []);

	if (parsed.hunks.length === 0) {
		return (
			<pre className="st-diff-viewer-fallback">
				<code>{diff}</code>
			</pre>
		);
	}

	return (
		<section className={`st-diff-viewer${className ? ` ${className}` : ""}`} aria-label="Diff 预览">
			<header className="st-diff-viewer-head">
				{filePath ? <span className="st-diff-viewer-path">{filePath}</span> : <span />}
				<div className="st-diff-viewer-modes" role="tablist" aria-label="Diff 视图">
					<button
						type="button"
						role="tab"
						aria-selected={mode === "unified"}
						className={mode === "unified" ? "is-active" : ""}
						onClick={() => setMode("unified")}
					>
						Unified
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={mode === "split"}
						className={mode === "split" ? "is-active" : ""}
						onClick={() => setMode("split")}
					>
						Side-by-side
					</button>
				</div>
			</header>
			{parsed.hunks.map((hunk, hunkIndex) => (
				<div className="st-diff-hunk" key={hunkIndex}>
					<div className="st-diff-hunk-header">{hunk.header}</div>
					{mode === "unified" ? (
						<div className="st-diff-unified">
							{hunk.lines.map((line, index) => (
								<div className={`st-diff-row ${toneClass(line.kind)}`} key={index}>
									<span className="st-diff-ln">{line.oldLine ?? ""}</span>
									<span className="st-diff-ln">{line.newLine ?? ""}</span>
									<span className="st-diff-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}</span>
									<span className="st-diff-text">{line.text === "" ? " " : line.text}</span>
								</div>
							))}
						</div>
					) : (
						<div className="st-diff-split">
							{toSplitRows(hunk.lines).map((row, index) => (
								<div className="st-diff-split-row" key={index}>
									<div className={`st-diff-split-side ${row.left ? toneClass(row.left.kind) : "is-empty"}`}>
										<span className="st-diff-ln">{row.left?.oldLine ?? ""}</span>
										<span className="st-diff-text">{row.left?.text ?? ""}</span>
									</div>
									<div className={`st-diff-split-side ${row.right ? toneClass(row.right.kind) : "is-empty"}`}>
										<span className="st-diff-ln">{row.right?.newLine ?? ""}</span>
										<span className="st-diff-text">{row.right?.text ?? ""}</span>
									</div>
								</div>
							))}
						</div>
					)}
				</div>
			))}
		</section>
	);
}
