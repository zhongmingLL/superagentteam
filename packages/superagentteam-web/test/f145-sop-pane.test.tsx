import type { ThreadTrajectoryView, WorkflowSopView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SopPane } from "@/components/workspace/SopPane";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkflowSopApi } from "@/domains/workflow-sop/api";

const AGENT_LABEL = (agentId: string): string =>
	({ "arch-1": "Architect Agent", "coder-1": "Coder Agent", "rev-1": "Reviewer Agent", "acc-1": "Acceptor Agent" })[
		agentId
	] ?? agentId;

const SOP_VIEW: WorkflowSopView = {
	threadId: "t1",
	sop: {
		sopDefinitionId: "development",
		sopVersion: "0.16.0",
		sopRevision: "a".repeat(64),
		status: "active",
		stages: ["kickoff", "impl", "quality_gate", "review", "merge", "completion"],
		gates: ["design_gate", "quality_gate", "review_gate", "merge_gate", "acceptance_gate", "completion_gate"],
		roleAssignments: { architect: "arch-1", coder: "coder-1", reviewer: "rev-1", acceptor: "acc-1" },
	},
	bulletin: {
		stage: "completion",
		version: 3,
		updatedAt: 1_000,
		updatedBy: "acc-1",
		batonHolder: "operator",
		nextSkill: null,
		resumeCapsule: {},
		checks: {
			qualityGatePassed: "attested",
			reviewApproved: "unknown",
			visionGuardDone: "attested",
			branchSynced: "attested",
		},
		featureId: "F145",
	},
	checks: {
		qualityGatePassed: "attested",
		reviewApproved: "unknown",
		visionGuardDone: "attested",
		branchSynced: "attested",
	},
	feature: {
		id: "F145",
		title: "SOP 页面",
		status: "in-progress",
		backlogStatus: null,
		owner: null,
		updated: null,
		docPath: null,
		relatedFeatures: [],
		topics: [],
		plans: [],
		notes: [],
	},
	latestGates: [
		{
			gateId: "design_gate",
			decision: "approved",
			signerAgentId: "arch-1",
			signerRole: "architect",
			exactRevision: "b".repeat(40),
			recordedAt: 1_000,
			messageId: "msg:design",
			evidenceRefs: ["file:docs/features/F145-sop-workspace-page.md"],
		},
		{
			gateId: "review_gate",
			decision: "changes_requested",
			signerAgentId: "rev-1",
			signerRole: "reviewer",
			exactRevision: "c".repeat(40),
			recordedAt: 2_000,
			messageId: "msg:review",
			evidenceRefs: [],
		},
	],
	review: {
		latestRequest: null,
		latestVerdict: {
			requestId: "r1",
			subjectRef: "pr:zhongmingLL/superagentteam#1",
			reviewedHeadSha: "c".repeat(40),
			verdict: "approved",
			findings: [],
			summary: null,
			reviewerAgentId: "rev-1",
			requesterAgentId: "coder-1",
			recordedAt: 3_000,
			messageId: "msg:verdict",
		},
	},
	gateCounts: { design_gate: 3, quality_gate: 2 },
	ruleEvaluation: {
		evaluatedAt: 1_000,
		commandCount: 2,
		rules: [
			{
				ruleId: "rule-pass",
				stage: "impl",
				kind: "hard_rule",
				severity: "blocker",
				predicateType: "command_pattern",
				status: "pass",
				evidence: [],
			},
			{
				ruleId: "rule-violation",
				stage: "impl",
				kind: "hard_rule",
				severity: "blocker",
				predicateType: "command_pattern",
				status: "violation",
				message: "missing test command",
			},
			{
				ruleId: "rule-unknown",
				stage: "merge",
				kind: "hard_rule",
				severity: "warn",
				predicateType: "manual_only",
				status: "unknown",
			},
		],
	},
};

const TRAJECTORY: ThreadTrajectoryView = {
	invocations: [
		{
			invocationId: "inv:2",
			status: "completed",
			createdAt: 2_000,
			targetAgentIds: ["rev-1"],
			steps: [],
			agents: [
				{
					agentId: "rev-1",
					status: "completed",
					durationMs: 112_000,
					toolCount: 26,
					errorCount: 0,
					transcript: "pi_session",
					sopTrace: {
						sopDefinitionId: "development",
						sopVersion: "0.16.0",
						sopRevision: "a".repeat(64),
						actingRole: "reviewer",
						agentSopDefinitionId: "development",
						agentSopRoleId: "reviewer",
						promptPlanHash: "p".repeat(64),
						roleBasePromptHash: null,
						roleOverlayHash: null,
						planHash: "q".repeat(64),
						baseSkillIds: [],
						sopSkillIds: [],
						taskSkillIds: [],
						skillContentHashes: {},
						stageHint: "review",
					},
				},
			],
			toolCount: 26,
			messageCount: 1,
			errorCount: 0,
		},
		{
			invocationId: "inv:1",
			status: "completed",
			createdAt: 1_000,
			targetAgentIds: ["coder-1"],
			steps: [],
			agents: [
				{
					agentId: "coder-1",
					status: "completed",
					durationMs: 84_000,
					toolCount: 37,
					errorCount: 1,
					transcript: "pi_session",
					sopTrace: {
						sopDefinitionId: "development",
						sopVersion: "0.16.0",
						sopRevision: "a".repeat(64),
						actingRole: "coder",
						agentSopDefinitionId: "development",
						agentSopRoleId: "coder",
						promptPlanHash: "p".repeat(64),
						roleBasePromptHash: null,
						roleOverlayHash: null,
						planHash: "q".repeat(64),
						baseSkillIds: [],
						sopSkillIds: [],
						taskSkillIds: [],
						skillContentHashes: {},
						stageHint: "impl",
						degraded: "sop_narrative_missing",
					},
				},
			],
			toolCount: 37,
			messageCount: 1,
			errorCount: 1,
		},
	],
	scannedInvocations: 2,
	truncated: true,
	nextCursor: null,
};

const MULTI_FEATURE_FLOW_VIEW: WorkflowSopView = {
	...SOP_VIEW,
	feature: { ...SOP_VIEW.feature!, id: "F019", title: "多币种排序", status: "done" },
	features: [
		{ ...SOP_VIEW.feature!, id: "F018", title: "多币种汇总", status: "done" },
		{ ...SOP_VIEW.feature!, id: "F019", title: "多币种排序", status: "done" },
	],
	roleFlow: {
		totalTurns: 4,
		degradedTurns: 1,
		stages: [
			{ stage: "kickoff", total: 1, roles: [{ role: "architect", count: 1 }] },
			{ stage: "impl", total: 2, roles: [{ role: "coder", count: 2 }] },
			{ stage: "completion", total: 1, roles: [{ role: "acceptor", count: 1 }] },
		],
		roles: [
			{ role: "coder", count: 2 },
			{ role: "acceptor", count: 1 },
			{ role: "architect", count: 1 },
		],
		turns: [
			{
				invocationId: "inv:turn-1",
				agentId: "arch-1",
				role: "architect",
				stageHint: "kickoff",
				sopVersion: "0.16.0",
				startedAt: 1_000,
				durationMs: 60_000,
				degraded: false,
			},
			{
				invocationId: "inv:turn-2",
				agentId: "coder-1",
				role: "coder",
				stageHint: "impl",
				sopVersion: "0.16.0",
				startedAt: 2_000,
				durationMs: 120_000,
				degraded: false,
			},
			{
				invocationId: "inv:turn-3",
				agentId: "coder-1",
				role: "coder",
				stageHint: "impl",
				sopVersion: "0.16.0",
				startedAt: 3_000,
				durationMs: 30_000,
				degraded: true,
			},
			{
				invocationId: "inv:turn-4",
				agentId: "acc-1",
				role: "acceptor",
				stageHint: "completion",
				sopVersion: "0.16.0",
				startedAt: 4_000,
				durationMs: 45_000,
				degraded: false,
			},
		],
	},
	gateDecisionsByFeature: {
		F018: [
			{
				gateId: "design_gate",
				decision: "approved",
				signerAgentId: "arch-1",
				signerRole: "architect",
				exactRevision: "1".repeat(40),
				recordedAt: 10_000,
				messageId: "msg:f018-design",
				evidenceRefs: ["file:docs/features/F018-multi.md"],
				featureId: "F018",
			},
			{
				gateId: "quality_gate",
				decision: "approved",
				signerAgentId: "coder-1",
				signerRole: "coder",
				exactRevision: "2".repeat(40),
				recordedAt: 11_000,
				messageId: "msg:f018-quality",
				evidenceRefs: [],
				featureId: "F018",
			},
		],
		F019: [
			{
				gateId: "design_gate",
				decision: "changes_requested",
				signerAgentId: "arch-1",
				signerRole: "architect",
				exactRevision: "3".repeat(40),
				recordedAt: 20_000,
				messageId: "msg:f019-design",
				evidenceRefs: [],
				featureId: "F019",
			},
		],
	},
	gateCountsByFeature: {
		F018: { design_gate: 1, quality_gate: 1 },
		F019: { design_gate: 2 },
	},
};

function makeApi(view: WorkflowSopView = SOP_VIEW): WorkflowSopApi {
	return { get: vi.fn(async () => view) };
}

function makeTrajectoryApi(view: ThreadTrajectoryView = TRAJECTORY): TrajectoryApi {
	return {
		get: vi.fn(async () => view),
		detail: vi.fn(async () => {
			throw new Error("unused");
		}),
	} as unknown as TrajectoryApi;
}

describe("F145 SopPane — workspace SOP page", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("renders binding, roles, current stage, feature and the six-stage graph with gate decisions", async () => {
		render(<SopPane threadId="t1" api={makeApi()} trajectoryApi={makeTrajectoryApi()} agentLabel={AGENT_LABEL} />);
		const scope = await screen.findByTestId("sop-scope");
		expect(screen.getByText("development@0.16.0")).toBeInTheDocument();
		expect(scope).toHaveTextContent("架构师");
		expect(scope).toHaveTextContent("arch-1");
		expect(screen.getByTestId("sop-scope")).toHaveTextContent("completion");
		expect(screen.getByTestId("sop-scope")).toHaveTextContent("operator");
		expect(screen.getByTestId("sop-feature")).toHaveTextContent("F145");

		const graph = screen.getByTestId("sop-graph");
		expect(graph).toHaveTextContent("6 stages · 6 gates");
		expect(screen.getByTestId("sop-stage-kickoff")).toHaveTextContent("立项与设计门");
		expect(screen.getByTestId("sop-stage-completion")).toHaveTextContent("Feature close");
		expect(screen.getByTestId("sop-stage-completion")).toHaveTextContent("当前");
		expect(screen.getByTestId("sop-gate-design_gate")).toHaveTextContent("approved");
		expect(screen.getByTestId("sop-gate-review_gate")).toHaveTextContent("changes_requested");
		// gates with no decision show 待签
		expect(screen.getByTestId("sop-gate-merge_gate")).toHaveTextContent("待签");
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("5 次决策");
	});

	it("expands a gate decision with evidence and opens the signing message", async () => {
		const onOpenMessage = vi.fn();
		render(
			<SopPane
				threadId="t1"
				api={makeApi()}
				trajectoryApi={makeTrajectoryApi()}
				agentLabel={AGENT_LABEL}
				onOpenMessage={onOpenMessage}
			/>,
		);
		fireEvent.click(await screen.findByTestId("sop-gate-design_gate"));
		const detail = screen.getByTestId("sop-gate-detail-design_gate");
		expect(detail).toHaveTextContent("Architect Agent");
		expect(detail).toHaveTextContent("file:docs/features/F145-sop-workspace-page.md");
		fireEvent.click(screen.getByRole("button", { name: "查看签核消息" }));
		expect(onOpenMessage).toHaveBeenCalledWith("msg:design");
	});

	it("lists recent turns, jumps to the trajectory pane, and summarizes roles/degraded/truncation", async () => {
		const onOpenTrajectory = vi.fn();
		render(
			<SopPane
				threadId="t1"
				api={makeApi()}
				trajectoryApi={makeTrajectoryApi()}
				agentLabel={AGENT_LABEL}
				onOpenTrajectory={onOpenTrajectory}
			/>,
		);
		const turn = await screen.findByTestId("sop-turn-inv:2");
		expect(turn).toHaveTextContent("检视");
		expect(turn).toHaveTextContent("review");
		expect(turn).toHaveTextContent("26t");
		fireEvent.click(turn);
		expect(onOpenTrajectory).toHaveBeenCalledWith("inv:2");

		expect(screen.getByTestId("sop-turns")).toHaveTextContent("1 degraded");
		expect(screen.getByTestId("sop-role-summary")).toHaveTextContent("检视 1");
		expect(screen.getByTestId("sop-role-summary")).toHaveTextContent("编码 1");
		expect(screen.getByTestId("sop-turns")).toHaveTextContent("仅加载最近 2 轮");
	});

	it("renders every linked feature (not only the current one) and the all-time stage role flow", async () => {
		render(
			<SopPane
				threadId="t1"
				api={makeApi(MULTI_FEATURE_FLOW_VIEW)}
				trajectoryApi={makeTrajectoryApi()}
				agentLabel={AGENT_LABEL}
			/>,
		);
		const featureRow = await screen.findByTestId("sop-feature");
		expect(featureRow).toHaveTextContent("全部");
		expect(featureRow).toHaveTextContent("F018");
		expect(featureRow).toHaveTextContent("F019 · 当前");
		expect(screen.getByTestId("sop-feature-title")).toHaveTextContent("F019");
		expect(screen.getByTestId("sop-feature-title")).toHaveTextContent("多币种排序");

		const turns = screen.getByTestId("sop-turns");
		expect(turns).toHaveTextContent("全 thread 4 轮");
		expect(turns).toHaveTextContent("1 degraded");
		expect(screen.getByTestId("sop-role-flow-kickoff")).toHaveTextContent("架构师 ×1");
		expect(screen.getByTestId("sop-role-flow-impl")).toHaveTextContent("编码 ×2");
		expect(screen.getByTestId("sop-role-flow-completion")).toHaveTextContent("验收 ×1");
		expect(screen.getByTestId("sop-role-summary")).toHaveTextContent("共 4 轮");
		expect(screen.getByTestId("sop-role-summary")).toHaveTextContent("编码 2");
		// Stage role chips belong to the thread-level 全部 view only (turns are not attributed per feature).
		expect(screen.getByTestId("sop-stage-kickoff")).not.toHaveTextContent("×1");
		fireEvent.click(screen.getByTestId("sop-feature-tab-all"));
		expect(screen.getByTestId("sop-stage-kickoff")).toHaveTextContent("架构师");
		expect(screen.getByTestId("sop-stage-kickoff")).toHaveTextContent("×1");
	});

	it("switches the trajectory graph per feature (F018 / F019) with a 全部 thread view", async () => {
		render(
			<SopPane
				threadId="t1"
				api={makeApi(MULTI_FEATURE_FLOW_VIEW)}
				trajectoryApi={makeTrajectoryApi()}
				agentLabel={AGENT_LABEL}
			/>,
		);
		await screen.findByTestId("sop-graph");
		// default selection = 当前 feature (F019)
		expect(screen.getByTestId("sop-feature-tab-F019")).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByTestId("sop-gate-design_gate")).toHaveTextContent("changes_requested");
		expect(screen.getByTestId("sop-gate-quality_gate")).toHaveTextContent("待签");
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("F019 2 次决策");
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("thread 共 5 次");

		fireEvent.click(screen.getByTestId("sop-feature-tab-F018"));
		expect(screen.getByTestId("sop-feature-tab-F018")).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByTestId("sop-feature-title")).toHaveTextContent("多币种汇总");
		expect(screen.getByTestId("sop-gate-design_gate")).toHaveTextContent("approved");
		expect(screen.getByTestId("sop-gate-quality_gate")).toHaveTextContent("approved");
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("F018 2 次决策");
		// F019-only gates do not leak into the F018 graph (F019 design = changes_requested)
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("design 1");

		fireEvent.click(screen.getByTestId("sop-feature-tab-all"));
		expect(screen.getByTestId("sop-feature-tab-all")).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByTestId("sop-gate-design_gate")).toHaveTextContent("approved");
		expect(screen.getByTestId("sop-gate-review_gate")).toHaveTextContent("changes_requested");
		expect(screen.getByTestId("sop-gate-counts")).toHaveTextContent("5 次决策");
	});

	it("lists all turns chronologically and folds/unfolds the 全部轮次 list", async () => {
		const onOpenTrajectory = vi.fn();
		render(
			<SopPane
				threadId="t1"
				api={makeApi(MULTI_FEATURE_FLOW_VIEW)}
				trajectoryApi={makeTrajectoryApi()}
				agentLabel={AGENT_LABEL}
				onOpenTrajectory={onOpenTrajectory}
			/>,
		);
		const turnsSection = await screen.findByTestId("sop-turns");
		expect(turnsSection).toHaveTextContent("全部轮次");
		expect(turnsSection).toHaveTextContent("全 thread 4 轮 · 按时间");
		const rows = screen.getByTestId("sop-turn-list").querySelectorAll(".st-sop-turn");
		expect(rows).toHaveLength(4);
		expect(rows[0]).toHaveTextContent("架构师");
		expect(rows[0]).toHaveTextContent("kickoff");
		expect(rows[3]).toHaveTextContent("验收");
		expect(screen.getByTestId("sop-turn-inv:turn-3")).toHaveClass("is-warn");
		fireEvent.click(screen.getByTestId("sop-turn-inv:turn-2"));
		expect(onOpenTrajectory).toHaveBeenCalledWith("inv:turn-2");

		fireEvent.click(screen.getByRole("button", { name: /收起/ }));
		expect(screen.queryByTestId("sop-turn-list")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /展开 4 轮/ }));
		expect(screen.getByTestId("sop-turn-list")).toBeInTheDocument();
	});

	it("shows checks, advisory rule evaluation, violations and the latest review verdict", async () => {
		render(<SopPane threadId="t1" api={makeApi()} trajectoryApi={makeTrajectoryApi()} agentLabel={AGENT_LABEL} />);
		const health = await screen.findByTestId("sop-health");
		expect(health).toHaveTextContent("qualityGatePassed");
		expect(health).toHaveTextContent("attested");
		expect(health).toHaveTextContent("unknown");
		expect(health).toHaveTextContent("pass 1");
		expect(health).toHaveTextContent("violation 1");
		expect(health).toHaveTextContent("unknown 1");
		expect(health).toHaveTextContent("rule-violation");
		expect(screen.getByTestId("sop-review")).toHaveTextContent("approved");
		expect(screen.getByTestId("sop-review")).toHaveTextContent("Reviewer Agent");
	});

	it("renders a base-only empty state when the thread has no SOP binding", async () => {
		const baseOnly: WorkflowSopView = {
			threadId: "t1",
			sop: null,
			bulletin: null,
			checks: {
				qualityGatePassed: "unknown",
				reviewApproved: "unknown",
				visionGuardDone: "unknown",
				branchSynced: "unknown",
			},
			feature: null,
			latestGates: [],
			review: { latestRequest: null, latestVerdict: null },
		};
		render(<SopPane threadId="t1" api={makeApi(baseOnly)} trajectoryApi={makeTrajectoryApi()} />);
		const empty = await screen.findByTestId("sop-empty");
		expect(empty).toHaveTextContent("未绑定 SOP");
		expect(screen.queryByTestId("sop-graph")).toBeNull();
	});

	it("shows an error when the workflow API fails", async () => {
		const api: WorkflowSopApi = {
			get: vi.fn(async () => {
				throw new Error("boom");
			}),
		};
		render(<SopPane threadId="t1" api={api} trajectoryApi={makeTrajectoryApi()} />);
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("boom"));
	});
});
