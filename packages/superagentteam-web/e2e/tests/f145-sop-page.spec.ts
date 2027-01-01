import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

function sopView(threadId: string) {
	return {
		threadId,
		sop: {
			sopDefinitionId: "development",
			sopVersion: "0.16.0",
			sopRevision: "a".repeat(64),
			status: "active",
			stages: ["kickoff", "impl", "quality_gate", "review", "merge", "completion"],
			gates: ["design_gate", "quality_gate", "review_gate", "merge_gate", "acceptance_gate", "completion_gate"],
			roleAssignments: {
				architect: "a2a-agent-a",
				coder: "a2a-agent-b",
				reviewer: "a2a-agent-c",
				acceptor: "a2a-agent-a",
			},
		},
		bulletin: {
			stage: "review",
			version: 3,
			updatedAt: 1_000,
			updatedBy: "a2a-agent-c",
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
			title: "SOP workspace page",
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
		features: [
			{
				id: "F018",
				title: "Earlier linked feature",
				status: "done",
				backlogStatus: "done",
				owner: null,
				updated: null,
				docPath: null,
				relatedFeatures: [],
				topics: [],
				plans: [],
				notes: [],
			},
			{
				id: "F145",
				title: "SOP workspace page",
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
		],
		roleFlow: {
			totalTurns: 4,
			degradedTurns: 0,
			stages: [
				{ stage: "kickoff", total: 1, roles: [{ role: "architect", count: 1 }] },
				{
					stage: "impl",
					total: 2,
					roles: [
						{ role: "coder", count: 1 },
						{ role: "reviewer", count: 1 },
					],
				},
				{ stage: "review", total: 1, roles: [{ role: "reviewer", count: 1 }] },
			],
			roles: [
				{ role: "coder", count: 2 },
				{ role: "architect", count: 1 },
				{ role: "reviewer", count: 1 },
			],
			turns: [
				{
					invocationId: "inv:sop-1",
					agentId: "a2a-agent-b",
					role: "coder",
					stageHint: "impl",
					sopVersion: "0.16.0",
					startedAt: 1_000,
					durationMs: 84_000,
					degraded: false,
				},
				{
					invocationId: "inv:sop-2",
					agentId: "a2a-agent-c",
					role: "reviewer",
					stageHint: "review",
					sopVersion: "0.16.0",
					startedAt: 2_000,
					durationMs: 112_000,
					degraded: false,
				},
			],
		},
		gateDecisionsByFeature: {
			F018: [
				{
					gateId: "design_gate",
					decision: "approved",
					signerAgentId: "a2a-agent-a",
					signerRole: "architect",
					exactRevision: "d".repeat(40),
					recordedAt: 500,
					messageId: "msg:f018-design-gate",
					evidenceRefs: ["file:docs/features/F018-earlier.md"],
					featureId: "F018",
				},
				{
					gateId: "quality_gate",
					decision: "approved",
					signerAgentId: "a2a-agent-b",
					signerRole: "coder",
					exactRevision: "e".repeat(40),
					recordedAt: 600,
					messageId: "msg:f018-quality-gate",
					evidenceRefs: [],
					featureId: "F018",
				},
			],
			F145: [
				{
					gateId: "design_gate",
					decision: "approved",
					signerAgentId: "a2a-agent-a",
					signerRole: "architect",
					exactRevision: "b".repeat(40),
					recordedAt: 1_000,
					messageId: "msg:design-gate",
					evidenceRefs: ["file:docs/features/F145-sop-workspace-page.md"],
					featureId: "F145",
				},
				{
					gateId: "quality_gate",
					decision: "changes_requested",
					signerAgentId: "a2a-agent-b",
					signerRole: "coder",
					exactRevision: "c".repeat(40),
					recordedAt: 2_000,
					messageId: "msg:quality-gate",
					evidenceRefs: [],
					featureId: "F145",
				},
			],
		},
		gateCountsByFeature: {
			F018: { design_gate: 1, quality_gate: 1 },
			F145: { design_gate: 2, quality_gate: 3, review_gate: 1 },
		},
		latestGates: [
			{
				gateId: "design_gate",
				decision: "approved",
				signerAgentId: "a2a-agent-a",
				signerRole: "architect",
				exactRevision: "b".repeat(40),
				recordedAt: 1_000,
				messageId: "msg:design-gate",
				evidenceRefs: ["file:docs/features/F145-sop-workspace-page.md"],
			},
			{
				gateId: "quality_gate",
				decision: "changes_requested",
				signerAgentId: "a2a-agent-b",
				signerRole: "coder",
				exactRevision: "c".repeat(40),
				recordedAt: 2_000,
				messageId: "msg:quality-gate",
				evidenceRefs: [],
			},
		],
		review: {
			latestRequest: null,
			latestVerdict: null,
		},
		gateCounts: { design_gate: 3, quality_gate: 4, review_gate: 1 },
	};
}

function trajectoryView() {
	const trace = (role: string, stageHint: string) => ({
		sopDefinitionId: "development",
		sopVersion: "0.16.0",
		sopRevision: "a".repeat(64),
		actingRole: role,
		agentSopDefinitionId: "development",
		agentSopRoleId: role,
		promptPlanHash: "p".repeat(64),
		roleBasePromptHash: null,
		roleOverlayHash: null,
		planHash: "q".repeat(64),
		baseSkillIds: [],
		sopSkillIds: [],
		taskSkillIds: [],
		skillContentHashes: {},
		stageHint,
	});
	return {
		invocations: [
			{
				invocationId: "inv:sop-2",
				status: "completed",
				createdAt: 2_000,
				targetAgentIds: ["a2a-agent-c"],
				steps: [],
				agents: [
					{
						agentId: "a2a-agent-c",
						status: "completed",
						sessionId: "pi-session:sop-2",
						sessionSeq: 1,
						durationMs: 112_000,
						toolCount: 26,
						errorCount: 0,
						transcript: "pi_session",
						sopTrace: trace("reviewer", "review"),
					},
				],
				toolCount: 26,
				messageCount: 1,
				errorCount: 0,
			},
			{
				invocationId: "inv:sop-1",
				status: "completed",
				createdAt: 1_000,
				targetAgentIds: ["a2a-agent-b"],
				steps: [],
				agents: [
					{
						agentId: "a2a-agent-b",
						status: "completed",
						sessionId: "pi-session:sop-1",
						sessionSeq: 0,
						durationMs: 84_000,
						toolCount: 37,
						errorCount: 1,
						transcript: "pi_session",
						sopTrace: trace("coder", "impl"),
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
}

test("F145 SOP workspace page: stage graph, gate detail, turns jump to trajectory", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F095 Tasks E2E/ }).first();
	await expect(threadLink).toBeVisible();
	const threadId = decodeURIComponent((await threadLink.getAttribute("href"))!.split("/thread/")[1]!);

	await page.route(/\/api\/threads\/[^/]+\/workflow-sop$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(sopView(threadId)),
		});
	});
	await page.route(/\/api\/thread-trajectory(\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(trajectoryView()),
		});
	});
	await page.route(/\/api\/invocation-trajectory(\?.*)?$/, async (route) => {
		const invocation = trajectoryView().invocations[0]!;
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				invocation,
				agents: invocation.agents.map((agent) => ({ ...agent, steps: [] })),
			}),
		});
	});

	await threadLink.click();
	await page.getByTestId("tasks-topbar").click();
	await page.getByRole("button", { name: "打开功能页" }).click();
	await page.getByRole("button", { name: /^SOP/ }).click();

	const pane = page.locator("section[aria-label='SOP']");
	await expect(pane).toBeVisible();
	await expect(pane.getByTestId("sop-scope")).toContainText("架构师");
	await expect(pane.getByTestId("sop-feature")).toContainText("全部");
	await expect(pane.getByTestId("sop-feature")).toContainText("F018");
	await expect(pane.getByTestId("sop-feature")).toContainText("F145 · 当前");
	await expect(pane.getByTestId("sop-feature-title")).toContainText("SOP workspace page");
	await expect(pane.getByTestId("sop-stage-kickoff")).toContainText("立项与设计门");
	await expect(pane.getByTestId("sop-stage-review")).toContainText("当前");
	await expect(pane.getByTestId("sop-gate-design_gate")).toContainText("approved");
	await expect(pane.getByTestId("sop-gate-quality_gate")).toContainText("changes_requested");
	await expect(pane.getByTestId("sop-gate-merge_gate")).toContainText("待签");
	await expect(pane.getByTestId("sop-gate-counts")).toContainText("6 次决策");
	await expect(pane.getByTestId("sop-gate-counts")).toContainText("thread 共 8 次");

	// feature switcher: F018 shows its own gate decisions
	await pane.getByTestId("sop-feature-tab-F018").click();
	await expect(pane.getByTestId("sop-feature-tab-F018")).toHaveAttribute("aria-pressed", "true");
	await expect(pane.getByTestId("sop-feature-title")).toContainText("Earlier linked feature");
	await expect(pane.getByTestId("sop-gate-quality_gate")).toContainText("approved");
	await expect(pane.getByTestId("sop-gate-counts")).toContainText("F018 2 次决策");
	await pane.getByTestId("sop-feature-tab-F145").click();
	await expect(pane.getByTestId("sop-gate-quality_gate")).toContainText("changes_requested");
	const shotDir = resolve(process.cwd(), "../../docs/design/F145");
	mkdirSync(shotDir, { recursive: true });
	await page.screenshot({ path: resolve(shotDir, "f145-sop-page-1440.png") });

	// gate detail + jump to the signing message
	await pane.getByTestId("sop-gate-design_gate").click();
	const detail = pane.getByTestId("sop-gate-detail-design_gate");
	await expect(detail).toContainText("file:docs/features/F145-sop-workspace-page.md");
	await pane.getByRole("button", { name: "查看签核消息" }).click();
	await expect(page).toHaveURL(/message=msg%3Adesign-gate/);

	// role flow → click a turn → trajectory surface focused on that invocation
	const turn = pane.getByTestId("sop-turn-inv:sop-2");
	await expect(turn).toContainText("检视");
	await expect(pane.getByTestId("sop-role-flow-kickoff")).toContainText("架构师 ×1");
	await expect(pane.getByTestId("sop-role-flow-impl")).toContainText("编码 ×1");
	await expect(pane.getByTestId("sop-role-summary")).toContainText("共 4 轮");
	await expect(pane.getByTestId("sop-role-summary")).toContainText("检视 1");
	await expect(pane.getByTestId("sop-turns")).toContainText("全部轮次");
	await expect(pane.getByTestId("sop-turns")).toContainText("全 thread 2 轮 · 按时间");
	await turn.click();
	await expect(page.getByRole("tablist", { name: "工作区视图" }).getByRole("tab", { name: "轨迹" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail).toContainText("A2A Agent C");
	await expect(rail).toContainText("inv:sop-2");
	await expect(page.getByTestId("trajectory-sop")).toContainText("reviewer");
});

test("F145 SOP workspace page: base-only thread shows the empty state", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.route(/\/api\/threads\/[^/]+\/workflow-sop$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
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
				gateCounts: {},
			}),
		});
	});
	await page.route(/\/api\/thread-trajectory(\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ invocations: [], scannedInvocations: 0, truncated: false, nextCursor: null }),
		});
	});

	await page.goto("/");
	await page
		.getByRole("link", { name: /F095 Tasks E2E/ })
		.first()
		.click();
	await page.getByTestId("tasks-topbar").click();
	await page.getByRole("button", { name: "打开功能页" }).click();
	await page.getByRole("button", { name: /^SOP/ }).click();

	const pane = page.locator("section[aria-label='SOP']");
	await expect(pane.getByTestId("sop-empty")).toContainText("未绑定 SOP");
	await expect(pane.getByTestId("sop-graph")).toHaveCount(0);
});
