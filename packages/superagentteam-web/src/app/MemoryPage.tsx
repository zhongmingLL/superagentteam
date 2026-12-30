import type { MemoryEvidenceKind, MemorySearchScope } from "@superagentteam/shared/types";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { MemoryCoverageBar } from "@/components/memory/MemoryCoverageBar";
import { MemoryDetail } from "@/components/memory/MemoryDetail";
import { MemoryResultList } from "@/components/memory/MemoryResultList";
import { MemoryStatusView } from "@/components/memory/MemoryStatusView";
import { Icon } from "@/components/ui/Icon";
import { MEMORY_KINDS, MEMORY_SCOPES } from "@/domains/memory/labels";
import { useMemoryStore } from "@/domains/memory/store";

type MemoryTab = "evidence" | "status";

const CLI_REBUILD_COMMAND = "superagentteam memory index --scope all";

function parseTab(value: string | null): MemoryTab {
	return value === "status" ? "status" : "evidence";
}

function parseScope(value: string | null): MemorySearchScope {
	return value === "docs" || value === "threads" || value === "sessions" ? value : "all";
}

function parseKind(value: string | null): MemoryEvidenceKind | undefined {
	if (!value) return undefined;
	return (MEMORY_KINDS as readonly string[]).includes(value) ? (value as MemoryEvidenceKind) : undefined;
}

function copyText(text: string): void {
	void navigator.clipboard?.writeText(text).catch(() => {});
}

/** F110: read-only Memory Hub page (evidence search + recent + drill-down + index status). */
export function MemoryPage() {
	const [searchParams, setSearchParams] = useSearchParams();
	const tab = parseTab(searchParams.get("tab"));
	const query = searchParams.get("q") ?? "";
	const scope = parseScope(searchParams.get("scope"));
	const kind = parseKind(searchParams.get("kind"));
	const anchor = searchParams.get("anchor");
	// F133: `?project=<root>` selects an external project memory DB; absent = home DB.
	const project = searchParams.get("project") ?? "";

	const status = useMemoryStore((state) => state.status);
	const statusState = useMemoryStore((state) => state.statusState);
	const statusError = useMemoryStore((state) => state.statusError);
	const projects = useMemoryStore((state) => state.projects ?? []);
	const results = useMemoryStore((state) => state.results);
	const resultsMode = useMemoryStore((state) => state.resultsMode);
	const resultsState = useMemoryStore((state) => state.resultsState);
	const resultsError = useMemoryStore((state) => state.resultsError);
	const resultsDegraded = useMemoryStore((state) => state.resultsDegraded);
	const detail = useMemoryStore((state) => state.detail);
	const detailState = useMemoryStore((state) => state.detailState);
	const detailError = useMemoryStore((state) => state.detailError);
	const loadStatus = useMemoryStore((state) => state.loadStatus);
	const loadProjects = useMemoryStore((state) => state.loadProjects);
	const loadResults = useMemoryStore((state) => state.loadResults);
	const loadDetail = useMemoryStore((state) => state.loadDetail);
	const clearDetail = useMemoryStore((state) => state.clearDetail);
	const refresh = useMemoryStore((state) => state.refresh);

	const [queryInput, setQueryInput] = useState(query);

	useEffect(() => {
		setQueryInput(query);
	}, [query]);

	useEffect(() => {
		void loadProjects?.();
	}, [loadProjects]);

	useEffect(() => {
		void loadStatus(project || undefined);
	}, [loadStatus, project]);

	useEffect(() => {
		void loadResults({
			q: query,
			scope,
			...(kind ? { kind } : {}),
			...(project ? { projectPath: project } : {}),
		});
	}, [kind, loadResults, project, query, scope]);

	useEffect(() => {
		if (anchor) void (project ? loadDetail(anchor, project) : loadDetail(anchor));
		else clearDetail();
	}, [anchor, clearDetail, loadDetail, project]);

	const updateParams = useCallback(
		(patch: Record<string, string | null>) => {
			setSearchParams(
				(prev) => {
					const next = new URLSearchParams(prev);
					for (const [key, value] of Object.entries(patch)) {
						if (value === null || value === "") next.delete(key);
						else next.set(key, value);
					}
					return next;
				},
				{ replace: true },
			);
		},
		[setSearchParams],
	);

	const applyQuery = (nextQuery: string) => {
		const trimmed = nextQuery.trim();
		updateParams({ q: trimmed === "" ? null : trimmed, anchor: null });
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		applyQuery(queryInput);
	};

	const clearQuery = () => {
		setQueryInput("");
		updateParams({ q: null, anchor: null });
	};

	const switchTab = (next: MemoryTab) => {
		updateParams({ tab: next === "status" ? "status" : null });
	};

	const selectScope = (next: MemorySearchScope) => {
		updateParams({ scope: next === "all" ? null : next, anchor: null });
	};

	const selectKind = (next: string) => {
		updateParams({ kind: next === "" ? null : next, anchor: null });
	};

	const selectProject = (next: string) => {
		updateParams({ project: next === "" ? null : next, anchor: null });
	};

	const selectAnchor = (next: string) => {
		updateParams({ anchor: next });
	};

	const handleScopeFromCoverage = (next: MemorySearchScope) => {
		if (tab !== "evidence") {
			updateParams({ tab: null, scope: next === "all" ? null : next, anchor: null });
			return;
		}
		selectScope(next);
	};

	const handleRefresh = () => {
		void refresh(
			{ q: query, scope, ...(kind ? { kind } : {}), ...(project ? { projectPath: project } : {}) },
			anchor,
			project || null,
		);
	};

	const absent = status !== null && !status.available;
	const summary =
		resultsMode === "search"
			? `共 ${results.length} 条结果 · FTS trigram（短查询 lexical fallback）${resultsDegraded ? " · 已降级" : ""}`
			: `最近更新 · 共 ${results.length} 条`;

	return (
		<main className="st-tasks-page st-memory-page" data-testid="memory-page">
			<header className="st-tasks-page-head">
				<div>
					<h1>Memory</h1>
					<p>
						项目与团队的证据记忆：docs、thread 消息、封存 session 的只读索引。真相在原文；memory.db
						可删可重建。
					</p>
				</div>
				<div className="st-memory-actions">
					<select
						className="st-memory-project-select"
						aria-label="记忆项目"
						value={project}
						onChange={(event) => selectProject(event.target.value)}
					>
						<option value="">Home — {projects.find((item) => item.isHome)?.displayName ?? "home"}</option>
						{projects
							.filter((item) => !item.isHome)
							.map((item) => (
								<option key={item.collectionId} value={item.root} title={item.root}>
									{item.displayName}
								</option>
							))}
					</select>
					<button
						type="button"
						className="st-button st-button-secondary"
						onClick={handleRefresh}
						disabled={statusState === "loading" || resultsState === "loading"}
					>
						刷新
					</button>
				</div>
			</header>

			<div className="st-scheduled-tabs st-memory-tabs" role="tablist" aria-label="Memory 视图">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "evidence"}
					className={tab === "evidence" ? "is-active" : ""}
					onClick={() => switchTab("evidence")}
				>
					证据检索
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "status"}
					className={tab === "status" ? "is-active" : ""}
					onClick={() => switchTab("status")}
				>
					索引状态
				</button>
			</div>

			{tab === "status" ? (
				<MemoryStatusView status={status} state={statusState} error={statusError} />
			) : (
				<>
					<MemoryCoverageBar
						status={status}
						statusState={statusState}
						onScopeSelect={handleScopeFromCoverage}
						onOpenStatus={() => switchTab("status")}
					/>
					{absent ? (
						<section className="st-memory-panel" data-testid="memory-absent">
							<div className="st-memory-panel-body">
								<h2 className="st-memory-detail-title">还没有可检索的 memory 索引</h2>
								<p className="st-memory-detail-hint">
									daemon 启动后会自动增量建立索引；也可以运行 CLI 完整重建，然后点右上角「刷新」。
								</p>
								<div className="st-memory-code">
									<code>{CLI_REBUILD_COMMAND}</code>
									<button
										type="button"
										className="st-button st-button-secondary"
										onClick={() => copyText(CLI_REBUILD_COMMAND)}
									>
										复制命令
									</button>
								</div>
							</div>
						</section>
					) : (
						<>
							<form className="st-memory-toolbar" onSubmit={handleSubmit} role="search">
								<div className="st-memory-search">
									<Icon name="search" size={14} className="st-memory-search-icon" />
									<input
										type="search"
										aria-label="搜索证据"
										placeholder="搜索标题、正文、路径或会话…（Enter 搜索，清空回到最近）"
										value={queryInput}
										onChange={(event) => setQueryInput(event.target.value)}
									/>
									{queryInput !== "" ? (
										<button
											type="button"
											className="st-memory-search-clear"
											aria-label="清空搜索"
											onClick={clearQuery}
										>
											×
										</button>
									) : null}
								</div>
								<div className="st-scheduled-tabs st-memory-scope" role="tablist" aria-label="检索范围">
									{MEMORY_SCOPES.map((item) => (
										<button
											key={item.value}
											type="button"
											role="tab"
											aria-selected={scope === item.value}
											className={scope === item.value ? "is-active" : ""}
											onClick={() => selectScope(item.value)}
										>
											{item.label}
										</button>
									))}
								</div>
								<select
									aria-label="证据类型"
									value={kind ?? ""}
									onChange={(event) => selectKind(event.target.value)}
								>
									<option value="">全部类型</option>
									{MEMORY_KINDS.map((item) => (
										<option key={item} value={item}>
											{item}
										</option>
									))}
								</select>
							</form>

							<p className="st-tasks-page-summary" data-testid="memory-summary">
								{summary}
							</p>

							{resultsError ? (
								<p className="st-tasks-error" role="alert">
									{resultsError}
								</p>
							) : null}
							{resultsState === "loading" && results.length === 0 ? (
								<p className="st-tasks-page-empty">加载中…</p>
							) : null}
							{resultsState === "ready" && results.length === 0 ? (
								<div className="st-memory-empty" data-testid="memory-empty">
									{resultsMode === "search" ? (
										<>
											<p>在已索引范围内没有命中。</p>
											<p className="st-memory-detail-hint">
												这不表示原文不存在——可能尚未索引、已删除，或换一个关键词。
											</p>
											<button
												type="button"
												className="st-button st-button-secondary"
												onClick={clearQuery}
											>
												清空搜索
											</button>
										</>
									) : (
										<>
											<p>索引里还没有证据。</p>
											<p className="st-memory-detail-hint">
												可运行 <code>{CLI_REBUILD_COMMAND}</code> 后刷新。
											</p>
										</>
									)}
								</div>
							) : null}
							{results.length > 0 || anchor ? (
								<div className="st-memory-split">
									{results.length > 0 ? (
										<MemoryResultList
											items={results}
											selectedAnchor={anchor}
											onSelect={selectAnchor}
										/>
									) : (
										<div />
									)}
									<MemoryDetail
										anchor={anchor}
										detail={detail}
										state={detailState}
										error={detailError}
									/>
								</div>
							) : null}
						</>
					)}
				</>
			)}
		</main>
	);
}
