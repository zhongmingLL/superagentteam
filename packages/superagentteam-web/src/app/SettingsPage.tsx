import { type CSSProperties, useEffect, useState } from "react";

import { AccountsModal } from "@/components/agent/AccountsModal";
import { AgentEditorModal } from "@/components/agent/AgentEditorModal";
import { Icon } from "@/components/ui/Icon";
import type { AgentView } from "@/domains/agent/api";
import { agentStatusLabel } from "@/domains/agent/labels";
import { useAgentStore } from "@/domains/agent/store";
import { initialForName, toneFor } from "@/lib/identity";
import { useSharedSidebarWidth } from "@/lib/sidebar-width";

type SettingsTab = "accounts" | "agents";

export interface SettingsPageProps {
	initialTab?: SettingsTab;
}

function AgentsSettingsPanel({ onOpenAccounts }: { onOpenAccounts: () => void }) {
	const agents = useAgentStore((state) => state.agents);
	const status = useAgentStore((state) => state.status);
	const error = useAgentStore((state) => state.error);
	const accounts = useAgentStore((state) => state.accounts);
	const accountsStatus = useAgentStore((state) => state.accountsStatus);
	const accountsError = useAgentStore((state) => state.accountsError);
	const loadAccounts = useAgentStore((state) => state.loadAccounts);
	const create = useAgentStore((state) => state.create);
	const update = useAgentStore((state) => state.update);
	const [mode, setMode] = useState<"create" | "edit" | null>(null);
	const [editing, setEditing] = useState<AgentView | undefined>();

	if (mode !== null) {
		return (
			<AgentEditorModal
				open
				variant="page"
				mode={mode}
				agent={editing}
				accounts={accounts}
				accountsStatus={accountsStatus}
				accountsError={accountsError}
				onLoadAccounts={() => void loadAccounts()}
				onOpenAccounts={onOpenAccounts}
				onClose={() => {
					setMode(null);
					setEditing(undefined);
				}}
				onCreate={create}
				onUpdate={update}
				onSaved={() => {
					setMode(null);
					setEditing(undefined);
				}}
			/>
		);
	}

	return (
		<section className="st-settings-panel" aria-labelledby="st-settings-agents-title">
			<header className="st-settings-section-head">
				<div>
					<h2 id="st-settings-agents-title">Agents</h2>
					<p>选择 account 与 model，设置 @ 名字。创建后可回到对话里直接 @。</p>
				</div>
				<button type="button" className="st-button" onClick={() => setMode("create")}>
					新建 Agent
				</button>
			</header>
			{error ? <p className="st-error" role="alert">{error}</p> : null}
			{status === "loading" && agents.length === 0 ? <p className="st-page-note">正在加载 agents…</p> : null}
			{status === "ready" && agents.length === 0 ? (
				<p className="st-page-note">还没有 agent。先创建一个，再回到对话里 @ 它。</p>
			) : null}
			<div className="st-settings-agent-list">
				{agents.map((agent) => (
					<div className="st-settings-agent-row" key={agent.id}>
						<span className={`st-settings-avatar tone-${toneFor(agent.id)}`} aria-hidden="true">
							{initialForName(agent.displayName)}
						</span>
						<div className="st-settings-agent-main">
							<strong>{agent.displayName}</strong>
							<span>
								{agent.id} · {agent.accountRef ?? "未绑定 account"} · {agent.defaultModel ?? "未选 model"}
								{agent.thinkingLevel ? ` · thinking:${agent.thinkingLevel}` : ""}
							</span>
						</div>
						<span className="st-settings-agent-state">{agentStatusLabel(agent.status)}</span>
						<button
							type="button"
							className="st-link-button"
							onClick={() => {
								setEditing(agent);
								setMode("edit");
							}}
						>
							编辑
						</button>
					</div>
				))}
			</div>
		</section>
	);
}

export function SettingsPage({ initialTab = "accounts" }: SettingsPageProps) {
	const [tab, setTab] = useState<SettingsTab>(initialTab);
	const { width: navWidth, startResize: startNavResize, resetWidth: resetNavWidth } = useSharedSidebarWidth();
	const load = useAgentStore((state) => state.load);
	const loadAccounts = useAgentStore((state) => state.loadAccounts);
	const agents = useAgentStore((state) => state.agents);
	const agentsStatus = useAgentStore((state) => state.status);
	const accounts = useAgentStore((state) => state.accounts);
	const accountsStatus = useAgentStore((state) => state.accountsStatus);

	useEffect(() => {
		if (agentsStatus === "idle") void load();
		if (accountsStatus === "idle") void loadAccounts();
	}, [agentsStatus, accountsStatus, load, loadAccounts]);

	return (
		<div className="st-settings-page" style={{ "--st-sidebar-width": `${navWidth}px` } as CSSProperties}>
			<aside className="st-settings-nav" aria-label="Settings navigation">
				<div className="st-settings-brand">
					<h1>Settings</h1>
				</div>
				<button
					type="button"
					className={`st-settings-tab${tab === "accounts" ? " is-active" : ""}`}
					onClick={() => setTab("accounts")}
					aria-current={tab === "accounts" ? "page" : undefined}
				>
					<span className="st-settings-tab-icon">
						<Icon name="wrench" size={15} />
					</span>
					<span className="st-settings-tab-body">
						<span className="st-settings-tab-label">Accounts</span>
						<small>provider、模型与凭据</small>
					</span>
					<span className="st-settings-count">{accounts.length}</span>
				</button>
				<button
					type="button"
					className={`st-settings-tab${tab === "agents" ? " is-active" : ""}`}
					onClick={() => setTab("agents")}
					aria-current={tab === "agents" ? "page" : undefined}
				>
					<span className="st-settings-tab-icon">
						<Icon name="agents" size={15} />
					</span>
					<span className="st-settings-tab-body">
						<span className="st-settings-tab-label">Agents</span>
						<small>成员、模型与 @ 名字</small>
					</span>
					<span className="st-settings-count">{agents.length}</span>
				</button>
				<div
					className="st-settings-nav-resize"
					role="separator"
					aria-label="调整 Settings 栏宽度"
					onMouseDown={startNavResize}
					onDoubleClick={resetNavWidth}
				/>
			</aside>
			<section className="st-settings-content">
				{tab === "accounts" ? (
					<AccountsModal
						open
						variant="page"
						onClose={() => undefined}
						onChanged={() => void loadAccounts()}
					/>
				) : (
					<AgentsSettingsPanel onOpenAccounts={() => setTab("accounts")} />
				)}
			</section>
		</div>
	);
}
