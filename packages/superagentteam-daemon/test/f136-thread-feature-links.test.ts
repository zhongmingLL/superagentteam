import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	MissionHubView,
	MissionHubWorkflowThread,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { readProjectFeatures } from "../src/domains/mission-hub/features.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function developmentBinding() {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments: { architect: "a1", coder: "a1", reviewer: "a2", acceptor: "a2" },
		boundAt: 1,
		boundBy: "u1",
		status: "active" as const,
	};
}

function makeStoreWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f136-store-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f136.db") });
	const threads = new ThreadStore(fd.db);
	threads.create({ id: "t1", projectPath: "/proj/x", createdBy: "u1", now: 1 });
	return { fd, threads };
}

// ------------------------------------------------------------------
// ThreadStore: persistent featureIds
// ------------------------------------------------------------------
describe("F136 ThreadStore featureIds", () => {
	it("persists normalized, deduped, sorted featureIds and clears on empty", () => {
		const w = makeStoreWorld();
		const updated = w.threads.setThreadFeatureIds("t1", ["f002", "superagentteam/F001", "F002", "not-an-id"], 2);
		expect(updated?.featureIds).toEqual(["F001", "F002"]);
		expect(w.threads.get("t1")?.featureIds).toEqual(["F001", "F002"]);

		const cleared = w.threads.setThreadFeatureIds("t1", [], 3);
		expect(cleared?.featureIds ?? []).toEqual([]);
		expect(w.threads.get("t1")?.featureIds ?? []).toEqual([]);
	});

	it("updateSopBulletin accumulates featureId into persistent thread.featureIds", () => {
		const w = makeStoreWorld();
		w.threads.setSopBinding("t1", developmentBinding(), 2);

		const first = w.threads.updateSopBulletin("t1", { stage: "impl", featureId: "F001" }, "a1", 10);
		expect(first.outcome).toBe("updated");
		expect(w.threads.get("t1")?.featureIds).toEqual(["F001"]);

		const second = w.threads.updateSopBulletin("t1", { stage: "review", featureId: "F002" }, "a1", 20);
		expect(second.outcome).toBe("updated");
		if (second.outcome === "updated") expect(second.bulletin.featureId).toBe("F002");
		// Both features stay linked: the bulletin moves on, the thread history does not.
		expect(w.threads.get("t1")?.featureIds).toEqual(["F001", "F002"]);

		const cleared = w.threads.updateSopBulletin("t1", { stage: "merge", featureId: null }, "a1", 30);
		expect(cleared.outcome).toBe("updated");
		if (cleared.outcome === "updated") expect(cleared.bulletin.featureId).toBeNull();
		expect(w.threads.get("t1")?.featureIds).toEqual(["F001", "F002"]);

		// An update without featureId keeps the persistent links untouched.
		const plain = w.threads.updateSopBulletin("t1", { stage: "review" }, "a1", 40);
		expect(plain.outcome).toBe("updated");
		expect(w.threads.get("t1")?.featureIds).toEqual(["F001", "F002"]);
	});
});

// ------------------------------------------------------------------
// Mission Hub grouping: multi-feature threads, multi-thread features, legacy fallback
// ------------------------------------------------------------------
function seedFeatureProject(): string {
	const root = mkdtempSync(join(tmpdir(), "f136-project-"));
	dirs.push(root);
	const write = (path: string, content: string): void => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, content, "utf8");
	};
	write(
		join(root, "BACKLOG.md"),
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			"| F001 | First feature | done | 宪宪 | [F001](docs/features/F001-first.md) |",
			"| F002 | Second feature | in-progress | 宪宪 | [F002](docs/features/F002-second.md) |",
			"| F003 | Third feature | done | 宪宪 | [F003](docs/features/F003-third.md) |",
			"",
		].join("\n"),
	);
	for (const [id, title] of [
		["F001", "First feature"],
		["F002", "Second feature"],
		["F003", "Third feature"],
	]) {
		write(
			join(root, `docs/features/${id}-${title.split(" ")[0].toLowerCase()}.md`),
			`---\ntitle: ${title}\ndoc_kind: spec\nstatus: done\n---\n\n# ${title}\n`,
		);
	}
	return root;
}

function workflowThread(overrides: Partial<MissionHubWorkflowThread>): MissionHubWorkflowThread {
	return {
		threadId: "t",
		title: "t",
		projectPath: "/p",
		stage: "impl",
		stageUpdatedAt: 1,
		batonHolder: null,
		nextSkill: null,
		checks: {
			qualityGatePassed: "unknown",
			reviewApproved: "unknown",
			visionGuardDone: "unknown",
			branchSynced: "unknown",
		},
		featureId: null,
		featureIds: [],
		lastActiveAt: 1,
		unreadCount: 0,
		...overrides,
	};
}

describe("F136 Mission Hub grouping", () => {
	it("links every feature in thread.featureIds and keeps the legacy bulletin-only fallback", () => {
		const root = seedFeatureProject();
		const shared = workflowThread({ threadId: "t-shared", featureIds: ["F001", "F002"], featureId: "F002" });
		const single = workflowThread({ threadId: "t-single", featureIds: ["F001"], featureId: "F001" });
		const legacy = workflowThread({ threadId: "t-legacy", featureIds: [], featureId: "F003" });
		const result = readProjectFeatures(root, [shared, single, legacy], 50);
		const byId = new Map(result.features.map((feature) => [feature.id, feature]));
		expect(
			byId
				.get("F001")
				?.threads.map((thread) => thread.threadId)
				.sort(),
		).toEqual(["t-shared", "t-single"]);
		expect(byId.get("F002")?.threads.map((thread) => thread.threadId)).toEqual(["t-shared"]);
		expect(byId.get("F003")?.threads.map((thread) => thread.threadId)).toEqual(["t-legacy"]);
	});
});

// ------------------------------------------------------------------
// Daemon: PATCH /api/threads/:id featureIds + /api/mission-hub
// ------------------------------------------------------------------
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

describe("F136 daemon thread featureIds API + mission hub", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let project: string;
	let daemon: DaemonHandle | null;

	it("PATCH sets featureIds and Mission Hub shows the shared thread under every linked feature", async () => {
		root = mkdtempSync(join(tmpdir(), "f136-daemon-"));
		dirs.push(root);
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		project = seedFeatureProject();
		mkdirSync(installationRoot, { recursive: true });
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));

		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f136-thread-feature-links",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		const base = new URL(daemon.healthUrl).origin;

		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { userId: string; csrfToken: string };
		const headers = {
			cookie,
			"x-csrf-token": session.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};

		const runtime = daemon.a2aControlPlane!.runtime;
		for (const [id, now] of [
			["t-shared", 1_000],
			["t-legacy", 2_000],
			["t-unlinked", 3_000],
		] as const) {
			runtime.threads.create({ id, projectPath: project, title: id, createdBy: session.userId, now });
			runtime.threads.setSopBinding(id, developmentBinding(), now + 1);
		}

		// PATCH featureIds: normalized, deduped, sorted.
		const patch = await fetch(`${base}/api/threads/t-shared`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ featureIds: ["superagentteam/F002", "f001", "F001"] }),
		});
		expect(patch.status).toBe(200);
		const patched = (await patch.json()) as { featureIds?: string[] };
		expect(patched.featureIds).toEqual(["F001", "F002"]);
		expect(runtime.threads.get("t-shared")?.featureIds).toEqual(["F001", "F002"]);

		// Invalid featureIds are rejected; existing set is untouched.
		const bad = await fetch(`${base}/api/threads/t-shared`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ featureIds: ["not-a-feature"] }),
		});
		expect(bad.status).toBe(400);
		expect(runtime.threads.get("t-shared")?.featureIds).toEqual(["F001", "F002"]);

		const tooMany = await fetch(`${base}/api/threads/t-shared`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				featureIds: Array.from({ length: 51 }, (_, index) => `F${String(index + 1).padStart(3, "0")}`),
			}),
		});
		expect(tooMany.status).toBe(400);

		// Bulletin featureId accumulates into the persistent featureIds (t-legacy → F001).
		const bulletin = runtime.threads.updateSopBulletin("t-legacy", { stage: "impl", featureId: "F001" }, "a1", 2_100);
		expect(bulletin.outcome).toBe("updated");

		const response = await fetch(`${base}/api/mission-hub`, { headers: { cookie } });
		expect(response.status).toBe(200);
		const view = (await response.json()) as MissionHubView;
		const alpha = view.projects.find((entry) => entry.projectPath === project)!;
		const f001 = alpha.features.find((feature) => feature.id === "F001")!;
		const f002 = alpha.features.find((feature) => feature.id === "F002")!;
		expect(f001.threads.map((thread) => thread.threadId).sort()).toEqual(["t-legacy", "t-shared"]);
		expect(f002.threads.map((thread) => thread.threadId)).toEqual(["t-shared"]);
		expect(f002.threads[0]?.featureIds).toEqual(["F001", "F002"]);
		expect(alpha.unlinkedWorkflowThreads.map((thread) => thread.threadId)).toEqual(["t-unlinked"]);

		await daemon.stop();
		daemon = null;
	});
});
