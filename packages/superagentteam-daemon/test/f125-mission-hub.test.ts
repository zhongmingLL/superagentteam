import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, MissionHubView } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildMissionHubView } from "../src/domains/mission-hub/overview.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function write(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content, "utf8");
}

function seedFeature(root: string, id: string, title: string, status: string): void {
	const backlog = join(root, "BACKLOG.md");
	write(
		backlog,
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			`| ${id} | ${title} | ${status} | 宪宪 | [${id}](docs/features/${id}-feature.md) |`,
			"",
		].join("\n"),
	);
	write(
		join(root, `docs/features/${id}-feature.md`),
		`---\ntitle: ${title}\ndoc_kind: spec\nstatus: ${status}\n---\n\n# ${title}\n`,
	);
}

describe("F125 Mission Hub read-only API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectA: string;
	let projectB: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f125-mission-hub-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectA = join(root, "project-a");
		projectB = join(root, "project-b");
		mkdirSync(installationRoot, { recursive: true });
		mkdirSync(projectA, { recursive: true });
		mkdirSync(projectB, { recursive: true });
		seedFeature(projectA, "F001", "Alpha feature", "in-progress");
		write(
			join(projectA, "BACKLOG.md"),
			[
				"| ID | Name | Status | Owner | Link |",
				"|----|------|--------|-------|------|",
				"| F001 | Alpha feature | in-progress | 宪宪 | [F001](docs/features/F001-feature.md) |",
				"| F002 | Alpha done | done | 宪宪 | [F002](docs/features/F002-feature.md) |",
				"",
			].join("\n"),
		);
		write(
			join(projectA, "docs/features/F002-feature.md"),
			"---\ntitle: Alpha done\ndoc_kind: spec\nstatus: done\n---\n\n# Alpha done\n",
		);
		seedFeature(projectB, "F001", "Beta feature", "in-progress");
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function start(): Promise<string> {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f125-mission-hub",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; userId: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { userId: string };
		return { cookie, userId: session.userId };
	}

	function bindAndBulletin(
		threadId: string,
		bulletin: {
			stage: string;
			batonHolder?: string;
			nextSkill?: string;
			featureId?: string | null;
			checks?: Partial<
				Record<"qualityGatePassed" | "reviewApproved" | "visionGuardDone" | "branchSynced", "attested" | "unknown">
			>;
		},
		now: number,
	): void {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const definition = SOP_DEFINITIONS_BY_ID.development;
		runtime.threads.setSopBinding(
			threadId,
			{
				sopDefinitionId: definition.id,
				sopVersion: definition.version,
				sopRevision: definition.revision,
				roleAssignments: { architect: "a1", coder: "a1", reviewer: "a2", acceptor: "a2" },
				boundAt: now,
				boundBy: "u1",
				status: "active",
			},
			now,
		);
		const result = runtime.threads.updateSopBulletin(threadId, bulletin, "a1", now);
		expect(result.outcome).toBe("updated");
	}

	it("returns an owner-scoped project/feature/workflow/attention overview", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;

		runtime.threads.create({
			id: "t-a1",
			projectPath: projectA,
			title: "Alpha workflow",
			createdBy: auth.userId,
			now: 3_000,
		});
		runtime.threads.create({
			id: "t-a2",
			projectPath: projectA,
			title: "Alpha unlinked",
			createdBy: auth.userId,
			now: 2_500,
		});
		runtime.threads.create({
			id: "t-a3",
			projectPath: projectA,
			title: "Alpha chat",
			createdBy: auth.userId,
			now: 2_000,
		});
		runtime.threads.create({
			id: "t-b1",
			projectPath: projectB,
			title: "Beta workflow",
			createdBy: auth.userId,
			now: 1_000,
		});
		runtime.threads.create({
			id: "t-other",
			projectPath: projectA,
			title: "Other user",
			createdBy: "other-user",
			now: 9_000,
		});
		runtime.threads.create({
			id: "t-deleted",
			projectPath: projectA,
			title: "Deleted",
			createdBy: auth.userId,
			now: 8_000,
		});
		runtime.threads.softDelete("t-deleted", 9_000);

		bindAndBulletin(
			"t-a1",
			{
				stage: "impl",
				batonHolder: "a1",
				nextSkill: "superagentteam-tdd",
				featureId: "F001",
				checks: { qualityGatePassed: "attested", branchSynced: "attested" },
			},
			3_100,
		);
		bindAndBulletin("t-a2", { stage: "review", batonHolder: "a2" }, 2_600);
		bindAndBulletin("t-b1", { stage: "kickoff", featureId: "F001" }, 1_100);

		await runtime.approvals.request(
			{
				subjectRef: "deploy:alpha",
				title: "Approve Alpha deploy",
				summary: "Deploy alpha",
				impact: "Alpha only",
				requestKind: "action",
				actionKind: "write",
			},
			{
				userId: auth.userId,
				agentId: "a1",
				threadId: "t-a1",
				turnExecutionId: "turn:x",
				toolCallId: "call:x",
				triggerMessageId: null,
			},
		);
		const blocked = runtime.tasks.create(
			"t-a3",
			{ title: "Blocked task", ownerAgentId: "a1" },
			{ userId: auth.userId },
		);
		runtime.tasks.update(blocked.id, { status: "blocked" }, { userId: auth.userId });
		runtime.tasks.create("t-a1", { title: "Open task", ownerAgentId: "a2" }, { userId: auth.userId });

		const response = await fetch(`${base}/api/mission-hub`, { headers: { cookie: auth.cookie } });
		expect(response.status).toBe(200);
		const view = (await response.json()) as MissionHubView;

		expect(view.summary).toMatchObject({
			projects: 2,
			threads: 4,
			workflowThreads: 3,
			approvals: { open: 1, unread: 1 },
			tasks: { open: 2, blocked: 1 },
		});
		expect(view.projects.map((project) => project.name)).toEqual(["project-a", "project-b"]);
		const alpha = view.projects[0]!;
		expect(alpha).toMatchObject({ threadCount: 3, workflowThreadCount: 2 });
		expect(alpha.lastActiveAt).toBeGreaterThanOrEqual(3_000);
		expect(alpha.featureCounts).toMatchObject({ total: 2, shown: 2, active: 1, done: 1, unknown: 0 });
		expect(alpha.featureError).toBeNull();
		const f001 = alpha.features.find((feature) => feature.id === "F001")!;
		expect(f001.title).toBe("Alpha feature");
		expect(f001.threads.map((thread) => thread.threadId)).toEqual(["t-a1"]);
		expect(f001.threads[0]).toMatchObject({
			stage: "impl",
			batonHolder: "a1",
			nextSkill: "superagentteam-tdd",
			checks: {
				qualityGatePassed: "attested",
				reviewApproved: "unknown",
				visionGuardDone: "unknown",
				branchSynced: "attested",
			},
		});
		expect(alpha.unlinkedWorkflowThreads.map((thread) => thread.threadId)).toEqual(["t-a2"]);
		expect(alpha.recentThreads.map((thread) => thread.threadId)).toEqual(["t-a1", "t-a2", "t-a3"]);
		expect(
			alpha.recentThreads.some((thread) => thread.threadId === "t-other" || thread.threadId === "t-deleted"),
		).toBe(false);

		const beta = view.projects[1]!;
		expect(beta.threadCount).toBe(1);
		expect(beta.features).toHaveLength(1);
		expect(beta.features[0]).toMatchObject({ id: "F001", title: "Beta feature" });
		expect(beta.features[0]!.threads.map((thread) => thread.threadId)).toEqual(["t-b1"]);

		expect(view.attention.approvals).toHaveLength(1);
		expect(view.attention.approvals[0]).toMatchObject({ title: "Approve Alpha deploy", threadId: "t-a1" });
		expect(view.attention.blockedTasks).toHaveLength(1);
		expect(view.attention.blockedTasks[0]).toMatchObject({
			title: "Blocked task",
			threadId: "t-a3",
			threadTitle: "Alpha chat",
		});
	});

	it("degrades feature index failures without failing the overview", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const missing = join(root, "missing-project");
		runtime.threads.create({
			id: "t-m",
			projectPath: missing,
			title: "Missing project",
			createdBy: auth.userId,
			now: 1_000,
		});
		runtime.threads.create({
			id: "t-mw",
			projectPath: missing,
			title: "Missing project workflow",
			createdBy: auth.userId,
			now: 1_100,
		});
		bindAndBulletin("t-mw", { stage: "impl", featureId: "F001" }, 1_200);

		const response = await fetch(`${base}/api/mission-hub`, { headers: { cookie: auth.cookie } });
		expect(response.status).toBe(200);
		const view = (await response.json()) as MissionHubView;
		expect(view.projects).toHaveLength(1);
		expect(view.projects[0]).toMatchObject({
			name: "missing-project",
			workflowThreadCount: 1,
			featureError: expect.any(String),
		});
		expect(view.projects[0]!.features).toEqual([]);
		expect(view.projects[0]!.unlinkedWorkflowThreads.map((thread) => thread.threadId)).toEqual(["t-mw"]);
		expect(view.projects[0]!.unlinkedWorkflowThreads[0]).toMatchObject({
			stage: "impl",
			featureId: "F001",
		});
		expect(view.projects[0]!.recentThreads.map((thread) => thread.threadId)).toEqual(["t-mw", "t-m"]);
	});

	it("requires authentication", async () => {
		const base = await start();
		const response = await fetch(`${base}/api/mission-hub`);
		expect(response.status).toBe(401);
	});

	it("bounds projects, threads, features, and attention with an honest truncated flag", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const projectC = join(root, "project-c");
		mkdirSync(projectC, { recursive: true });
		seedFeature(projectC, "F001", "Gamma feature", "in-progress");

		runtime.threads.create({ id: "t-a1", projectPath: projectA, title: "A1", createdBy: auth.userId, now: 3_000 });
		runtime.threads.create({ id: "t-a2", projectPath: projectA, title: "A2", createdBy: auth.userId, now: 2_900 });
		runtime.threads.create({ id: "t-b1", projectPath: projectB, title: "B1", createdBy: auth.userId, now: 2_000 });
		runtime.threads.create({ id: "t-c1", projectPath: projectC, title: "C1", createdBy: auth.userId, now: 1_000 });
		bindAndBulletin("t-a1", { stage: "impl", featureId: "F001" }, 3_100);

		for (const title of ["Approve one", "Approve two"]) {
			await runtime.approvals.request(
				{
					subjectRef: `deploy:${title}`,
					title,
					summary: title,
					impact: title,
					requestKind: "action",
					actionKind: "write",
				},
				{
					userId: auth.userId,
					agentId: "a1",
					threadId: "t-a1",
					turnExecutionId: `turn:${title}`,
					toolCallId: `call:${title}`,
					triggerMessageId: null,
				},
			);
		}
		for (const title of ["Blocked one", "Blocked two"]) {
			const task = runtime.tasks.create("t-a2", { title }, { userId: auth.userId });
			runtime.tasks.update(task.id, { status: "blocked" }, { userId: auth.userId });
		}

		const view = buildMissionHubView(
			{
				threads: runtime.threads,
				tasks: runtime.tasks,
				approvals: runtime.approvals,
				mentions: runtime.mentions,
				clock: () => 9_000,
				limits: { projects: 1, threads: 4, featuresPerProject: 1, attention: 1, recentThreadsPerProject: 1 },
			},
			auth.userId,
		);
		expect(view.generatedAt).toBe(9_000);
		expect(view.truncated).toBe(true);
		expect(view.summary.projects).toBe(3);
		expect(view.summary.threads).toBe(4);
		expect(view.projects).toHaveLength(1);
		const alpha = view.projects[0]!;
		expect(alpha.name).toBe("project-a");
		expect(alpha.recentThreads).toHaveLength(1);
		expect(alpha.featureCounts).toMatchObject({ total: 2, shown: 1, active: 1 });
		expect(alpha.featureTruncated).toBe(true);
		// F001 is linked to t-a1 and must survive the 1-feature bound even though the index sorts F002 first.
		expect(alpha.features.map((feature) => feature.id)).toEqual(["F001"]);
		expect(view.attention.approvals).toHaveLength(1);
		expect(view.attention.blockedTasks).toHaveLength(1);
		expect(view.summary.approvals.open).toBe(2);
		expect(view.summary.tasks.blocked).toBe(2);
	});

	it("returns an empty overview for a user with no threads and isolates other users", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({
			id: "t-other",
			projectPath: projectA,
			title: "Other",
			createdBy: "other-user",
			now: 1_000,
		});
		const view = buildMissionHubView(
			{
				threads: runtime.threads,
				tasks: runtime.tasks,
				approvals: runtime.approvals,
				mentions: runtime.mentions,
				clock: () => 1_000,
			},
			auth.userId,
		);
		expect(view).toMatchObject({
			projects: [],
			truncated: false,
			attention: { approvals: [], blockedTasks: [] },
			summary: {
				projects: 0,
				threads: 0,
				workflowThreads: 0,
				features: { total: 0, shown: 0, active: 0, done: 0, unknown: 0 },
				approvals: { open: 0, unread: 0 },
				mentions: { open: 0, unread: 0 },
				tasks: { open: 0, blocked: 0 },
			},
		});
	});
});
