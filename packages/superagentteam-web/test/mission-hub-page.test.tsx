import type { MissionHubView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MissionHubPage } from "@/app/MissionHubPage";
import { NavRail } from "@/components/layout/NavRail";
import { useMissionHubStore } from "@/domains/mission-hub/store";

const NOW = Date.now();

const view: MissionHubView = {
	generatedAt: NOW,
	truncated: false,
	summary: {
		projects: 2,
		threads: 4,
		workflowThreads: 3,
		features: { total: 3, shown: 3, active: 2, done: 1, unknown: 0 },
		approvals: { open: 1, unread: 1 },
		mentions: { open: 0, unread: 0 },
		tasks: { open: 2, blocked: 1 },
	},
	attention: {
		approvals: [
			{
				approvalId: "ap1",
				title: "Approve Alpha deploy",
				risk: "high",
				requestKind: "action",
				threadId: "t-a1",
				threadTitle: "Alpha workflow",
				createdAt: NOW - 60_000,
				revision: 1,
				unread: true,
			},
		],
		blockedTasks: [
			{
				taskId: "task-b1",
				title: "Blocked task",
				threadId: "t-a3",
				threadTitle: "Alpha chat",
				ownerAgentId: "a1",
				updatedAt: NOW - 120_000,
			},
		],
	},
	projects: [
		{
			projectPath: "/work/project-a",
			name: "project-a",
			threadCount: 3,
			workflowThreadCount: 2,
			lastActiveAt: NOW - 10_000,
			featureCounts: { total: 2, shown: 2, active: 1, done: 1, unknown: 0 },
			featureTruncated: false,
			featureError: null,
			features: [
				{
					id: "F001",
					title: "Alpha feature",
					status: "in-progress",
					backlogStatus: "in-progress",
					owner: "宪宪",
					updated: "2026-12-27",
					docPath: "docs/features/F001-feature.md",
					relatedFeatures: ["F002"],
					threads: [
						{
							threadId: "t-a1",
							title: "Alpha workflow",
							projectPath: "/work/project-a",
							stage: "impl",
							stageUpdatedAt: NOW - 30_000,
							batonHolder: "a1",
							nextSkill: "superagentteam-tdd",
							checks: {
								qualityGatePassed: "attested",
								reviewApproved: "unknown",
								visionGuardDone: "unknown",
								branchSynced: "attested",
							},
							featureId: "F001",
							featureIds: ["F001"],
							lastActiveAt: NOW - 10_000,
							unreadCount: 1,
						},
					],
				},
				{
					id: "F002",
					title: "Alpha done",
					status: "done",
					backlogStatus: "done",
					owner: "宪宪",
					updated: "2026-12-20",
					docPath: "docs/features/F002-feature.md",
					relatedFeatures: [],
					threads: [],
				},
			],
			unlinkedWorkflowThreads: [
				{
					threadId: "t-a2",
					title: "Alpha unlinked",
					projectPath: "/work/project-a",
					stage: "review",
					stageUpdatedAt: NOW - 40_000,
					batonHolder: "a2",
					nextSkill: null,
					checks: {
						qualityGatePassed: "attested",
						reviewApproved: "attested",
						visionGuardDone: "unknown",
						branchSynced: "unknown",
					},
					featureId: null,
					featureIds: [],
					lastActiveAt: NOW - 20_000,
					unreadCount: 0,
				},
			],
			recentThreads: [
				{
					threadId: "t-a1",
					title: "Alpha workflow",
					lastActiveAt: NOW - 10_000,
					unreadCount: 1,
					stage: "impl",
					batonHolder: "a1",
				},
				{
					threadId: "t-a3",
					title: "Alpha chat",
					lastActiveAt: NOW - 30_000,
					unreadCount: 0,
					stage: null,
					batonHolder: null,
				},
			],
		},
		{
			projectPath: "/work/project-b",
			name: "project-b",
			threadCount: 1,
			workflowThreadCount: 1,
			lastActiveAt: NOW - 50_000,
			featureCounts: { total: 1, shown: 1, active: 1, done: 0, unknown: 0 },
			featureTruncated: false,
			featureError: null,
			features: [
				{
					id: "F001",
					title: "Beta feature",
					status: "in-progress",
					backlogStatus: "in-progress",
					owner: null,
					updated: null,
					docPath: null,
					relatedFeatures: [],
					threads: [
						{
							threadId: "t-b1",
							title: "Beta workflow",
							projectPath: "/work/project-b",
							stage: "kickoff",
							stageUpdatedAt: NOW - 60_000,
							batonHolder: "a1",
							nextSkill: null,
							checks: {
								qualityGatePassed: "unknown",
								reviewApproved: "unknown",
								visionGuardDone: "unknown",
								branchSynced: "unknown",
							},
							featureId: "F001",
							featureIds: ["F001"],
							lastActiveAt: NOW - 50_000,
							unreadCount: 0,
						},
					],
				},
			],
			unlinkedWorkflowThreads: [],
			recentThreads: [
				{
					threadId: "t-b1",
					title: "Beta workflow",
					lastActiveAt: NOW - 50_000,
					unreadCount: 0,
					stage: "kickoff",
					batonHolder: "a1",
				},
			],
		},
	],
};

function setStore(overrides: Partial<ReturnType<typeof useMissionHubStore.getState>> = {}) {
	useMissionHubStore.setState({
		view,
		status: "ready",
		error: undefined,
		load: vi.fn(async () => true),
		refresh: vi.fn(async () => {}),
		...overrides,
	});
}

beforeEach(() => {
	vi.restoreAllMocks();
	setStore();
});

function renderPage() {
	return render(
		<MemoryRouter initialEntries={["/mission-hub"]}>
			<MissionHubPage />
		</MemoryRouter>,
	);
}

describe("F125 MissionHubPage", () => {
	it("renders summary, attention, project features, and expands linked workflow threads", async () => {
		const load = vi.fn(async () => true);
		setStore({ load });
		renderPage();
		await waitFor(() => expect(load).toHaveBeenCalled());

		expect(screen.getByRole("heading", { name: "Mission Hub" })).toBeInTheDocument();
		expect(screen.getByTestId("mission-hub-summary-projects")).toHaveTextContent("2");
		expect(screen.getByTestId("mission-hub-summary-workflows")).toHaveTextContent("3");
		expect(screen.getByTestId("mission-hub-summary-approvals")).toHaveTextContent("1");
		expect(screen.getByTestId("mission-hub-summary-blocked")).toHaveTextContent("1");
		expect(screen.getByTestId("mission-hub-approval-ap1")).toHaveTextContent("Approve Alpha deploy");
		expect(screen.getByTestId("mission-hub-approval-ap1")).toHaveTextContent("高风险");
		expect(screen.getByTestId("mission-hub-blocked-task-b1")).toHaveTextContent("Blocked task");

		expect(screen.getByTestId("mission-hub-project-project-a")).toBeInTheDocument();
		expect(screen.getByTestId("mission-hub-project-project-b")).toBeInTheDocument();
		const featureRow = screen.getByTestId("mission-hub-feature-project-a-F001");
		expect(featureRow).toHaveTextContent("Alpha feature");
		expect(featureRow).toHaveTextContent("进行中");
		expect(featureRow).toHaveTextContent("实现");
		expect(featureRow).toHaveTextContent("a1");

		fireEvent.click(featureRow);
		expect(screen.getByTestId("mission-hub-feature-detail-project-a-F001")).toHaveTextContent(
			"docs/features/F001-feature.md",
		);
		expect(screen.getByTestId("mission-hub-feature-thread-t-a1")).toHaveAttribute("href", "/thread/t-a1");
		expect(screen.getByTestId("mission-hub-feature-detail-project-a-F001")).toHaveTextContent("质量门 已签");
		expect(screen.getByTestId("mission-hub-feature-detail-project-a-F001")).toHaveTextContent("评审 未签");

		expect(screen.getByTestId("mission-hub-unlinked-t-a2")).toHaveAttribute("href", "/thread/t-a2");
		expect(screen.getByTestId("mission-hub-recent-t-a3")).toHaveAttribute("href", "/thread/t-a3");
	});

	it("filters to one project tab and back to all projects", () => {
		renderPage();
		fireEvent.click(screen.getByTestId("mission-hub-project-tab-project-b"));
		expect(screen.queryByTestId("mission-hub-project-project-a")).not.toBeInTheDocument();
		expect(screen.getByTestId("mission-hub-project-project-b")).toBeInTheDocument();
		expect(screen.getByTestId("mission-hub-feature-project-b-F001")).toHaveTextContent("Beta feature");

		fireEvent.click(screen.getByTestId("mission-hub-project-tab-all"));
		expect(screen.getByTestId("mission-hub-project-project-a")).toBeInTheDocument();
		expect(screen.getByTestId("mission-hub-project-project-b")).toBeInTheDocument();
	});

	it("shows honest empty and partial states", () => {
		setStore({
			view: {
				generatedAt: NOW,
				truncated: false,
				summary: {
					projects: 1,
					threads: 1,
					workflowThreads: 0,
					features: { total: 0, shown: 0, active: 0, done: 0, unknown: 0 },
					approvals: { open: 0, unread: 0 },
					mentions: { open: 0, unread: 0 },
					tasks: { open: 0, blocked: 0 },
				},
				attention: { approvals: [], blockedTasks: [] },
				projects: [
					{
						projectPath: "/work/missing",
						name: "missing",
						threadCount: 1,
						workflowThreadCount: 0,
						lastActiveAt: NOW,
						featureCounts: { total: 0, shown: 0, active: 0, done: 0, unknown: 0 },
						featureTruncated: false,
						featureError: "projectPath unavailable: missing",
						features: [],
						unlinkedWorkflowThreads: [],
						recentThreads: [
							{
								threadId: "t-m",
								title: "Missing project",
								lastActiveAt: NOW,
								unreadCount: 0,
								stage: null,
								batonHolder: null,
							},
						],
					},
				],
			},
		});
		renderPage();
		expect(screen.getByTestId("mission-hub-attention-empty")).toHaveTextContent("没有待处理");
		expect(screen.getByTestId("mission-hub-project-missing")).toHaveTextContent("projectPath unavailable");
		expect(screen.getByTestId("mission-hub-recent-t-m")).toHaveAttribute("href", "/thread/t-m");
	});

	it("shows an error state with retry", async () => {
		const load = vi.fn(async () => true);
		setStore({ view: null, status: "error", error: "daemon offline", load });
		renderPage();
		expect(screen.getByTestId("mission-hub-error")).toHaveTextContent("daemon offline");
		fireEvent.click(screen.getByRole("button", { name: "重试" }));
		await waitFor(() => expect(load).toHaveBeenCalled());
	});

	it("exposes the Mission Hub entry in NavRail", () => {
		render(
			<MemoryRouter initialEntries={["/mission-hub"]}>
				<NavRail theme="light" onToggleTheme={() => {}} />
			</MemoryRouter>,
		);
		const link = screen.getByRole("link", { name: "Mission Hub" });
		expect(link).toHaveAttribute("href", "/mission-hub");
		expect(link).toHaveAttribute("aria-current", "page");
	});
});
