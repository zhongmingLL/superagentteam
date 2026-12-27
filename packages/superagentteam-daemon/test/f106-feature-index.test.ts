import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	type A2AToolContext,
	A2AToolError,
	A2AToolService,
	type A2AToolServiceDeps,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import {
	FEATURE_INDEX_MAX_QUERY_LENGTH,
	FeatureIndexError,
	normalizeFeatureId,
	readFeatureIndex,
} from "../src/domains/feature-index/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import superagentteamA2AExtension from "../src/pi-worker/a2a-extension.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];
const runtimes: ReturnType<typeof buildA2ARuntime>[] = [];

function agentConfig(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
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
		...overrides,
	};
}

class NeverConnection implements WorkerRpcConnection {
	onEvent(): () => void {
		return () => {};
	}
	async promptAndWait(): Promise<{ aborted: boolean }> {
		throw new Error("unexpected_worker_prompt");
	}
	async finish(): Promise<void> {}
}

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		return { connection: new NeverConnection(), pid: null, piSessionId: null, piSessionFile: null, spawnMs: 1 };
	}
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) {
		await runtime.control?.stop();
		runtime.taskWatcher.stop();
		runtime.taskWait.stop();
		runtime.taskNudge.stop();
	}
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

function write(root: string, relativePath: string, content: string): void {
	const target = join(root, relativePath);
	mkdirSync(join(target, ".."), { recursive: true });
	writeFileSync(target, content, "utf8");
}

function makeProjectFixture(): string {
	const root = mkdtempSync(join(tmpdir(), "f106-project-"));
	dirs.push(root);
	write(
		root,
		"BACKLOG.md",
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			"| F101 | Alpha review helper | implemented — PR #1 merged | 宪宪 | [F101](docs/features/F101-alpha.md) |",
			"| F102 | Beta task flow | in-progress — F102.1 done | 宪宪 | [F102](docs/features/F102-beta.md) |",
			"| F089 | SOP platform | in-progress — F089.1 done | 宪宪 | [F089](docs/features/F089-sop.md) |",
			"",
		].join("\n"),
	);
	write(
		root,
		"docs/features/F101-alpha.md",
		[
			"---",
			"feature_ids: [superagentteam/F101]",
			"related_features: [superagentteam/F089, superagentteam/F102]",
			"topics: [review, alpha]",
			"doc_kind: spec",
			"status: spec",
			'owner: "宪宪 (Ragdoll/DeepSeek Flash)"',
			"updated: 2026-12-20",
			"---",
			"",
			"# F101: Alpha review helper",
			"",
		].join("\n"),
	);
	write(
		root,
		"docs/features/F102-beta.md",
		[
			"---",
			"feature_ids: [F102]",
			"topics: [task]",
			"status: spec",
			'owner: "Owner B"',
			"updated: 2026-12-21",
			"---",
			"",
			"# F102: Beta task flow",
			"",
		].join("\n"),
	);
	write(
		root,
		"docs/features/F089-sop.md",
		[
			"---",
			"feature_ids: [F089]",
			"topics: [sop]",
			"status: in-progress",
			'owner: "宪宪"',
			"updated: 2026-12-20",
			"---",
			"",
			"# F089: SOP platform",
			"",
		].join("\n"),
	);
	write(
		root,
		"docs/features/F089/isolation-note.md",
		["---", 'title: "Isolation mapping note"', "---", "", "# Isolation mapping note", ""].join("\n"),
	);
	write(
		root,
		"docs/plans/0090-f101-plan.md",
		["---", 'title: "F101 plan — alpha"', "status: planned", "feature: F101", "---", "", "# F101 plan", ""].join(
			"\n",
		),
	);
	write(root, "docs/plans/0091-unrelated.md", ["---", "status: planned", "---", "", "# Unrelated", ""].join("\n"));
	return root;
}

function expectFeatureIndexError(fn: () => unknown, code: FeatureIndexError["code"]): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(FeatureIndexError);
		expect((error as FeatureIndexError).code).toBe(code);
	}
}

function expectToolError(fn: () => unknown, code: string): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(A2AToolError);
		expect((error as A2AToolError).code).toBe(code);
	}
}

describe("F106 feature index reader", () => {
	it("normalizes F-number variants", () => {
		expect(normalizeFeatureId("F106")).toBe("F106");
		expect(normalizeFeatureId("f106")).toBe("F106");
		expect(normalizeFeatureId("superagentteam/F106")).toBe("F106");
		expect(normalizeFeatureId("F004A")).toBe("F004a");
		expect(normalizeFeatureId("F10")).toBeNull();
		expect(normalizeFeatureId("nope")).toBeNull();
	});

	it("returns an exact feature with backlog status, doc metadata, plans, and notes", () => {
		const root = makeProjectFixture();
		const result = readFeatureIndex(root, { featureId: "superagentteam/f101" });
		expect(result.total).toBe(1);
		expect(result.truncated).toBe(false);
		expect(result.featureId).toBe("F101");
		expect(result.sources).toEqual({ backlog: true, features: true, plans: true });
		expect(result.results[0]).toEqual({
			id: "F101",
			title: "F101: Alpha review helper",
			status: "implemented",
			backlogStatus: "implemented — PR #1 merged",
			owner: "宪宪 (Ragdoll/DeepSeek Flash)",
			updated: "2026-12-20",
			docPath: "docs/features/F101-alpha.md",
			relatedFeatures: ["F089", "F102"],
			topics: ["review", "alpha"],
			plans: [{ path: "docs/plans/0090-f101-plan.md", title: "F101 plan — alpha", status: "planned" }],
			notes: [],
		});

		const sop = readFeatureIndex(root, { query: "superagentteam/f089" });
		expect(sop.total).toBe(1);
		expect(sop.results[0]?.notes).toEqual([
			{ path: "docs/features/F089/isolation-note.md", title: "Isolation mapping note" },
		]);
	});

	it("matches keyword queries by relevance and pure F-numbers by exact id only", () => {
		const root = makeProjectFixture();
		const review = readFeatureIndex(root, { query: "review" });
		expect(review.results.map((entry) => entry.id)).toEqual(["F101"]);

		const isolation = readFeatureIndex(root, { query: "isolation" });
		expect(isolation.results.map((entry) => entry.id)).toEqual(["F089"]);

		const exact = readFeatureIndex(root, { query: "f102" });
		expect(exact.total).toBe(1);
		expect(exact.results[0]?.id).toBe("F102");
	});

	it("filters status by the short status and ignores words inside the backlog detail", () => {
		const root = makeProjectFixture();
		const implemented = readFeatureIndex(root, { status: "implemented" });
		expect(implemented.results.map((entry) => entry.id)).toEqual(["F101"]);

		const inProgress = readFeatureIndex(root, { status: "in-progress" });
		expect(inProgress.results.map((entry) => entry.id)).toEqual(["F102", "F089"]);

		const done = readFeatureIndex(root, { status: "done" });
		expect(done.total).toBe(0);
	});

	it("applies deterministic newest-first ordering and bounds the result window", () => {
		const root = makeProjectFixture();
		const all = readFeatureIndex(root, {});
		expect(all.total).toBe(3);
		expect(all.results.map((entry) => entry.id)).toEqual(["F102", "F101", "F089"]);

		const limited = readFeatureIndex(root, { limit: 1 });
		expect(limited.total).toBe(3);
		expect(limited.truncated).toBe(true);
		expect(limited.results.map((entry) => entry.id)).toEqual(["F102"]);
	});

	it("returns empty sources rather than failing when the project has no SAT docs", () => {
		const root = mkdtempSync(join(tmpdir(), "f106-empty-"));
		dirs.push(root);
		const result = readFeatureIndex(root, { query: "anything" });
		expect(result.total).toBe(0);
		expect(result.results).toEqual([]);
		expect(result.sources).toEqual({ backlog: false, features: false, plans: false });
	});

	it("rejects empty/missing project paths and invalid input", () => {
		const root = makeProjectFixture();
		expectFeatureIndexError(() => readFeatureIndex("  "), "project_path_required");
		expectFeatureIndexError(() => readFeatureIndex(join(root, "missing-dir")), "project_unavailable");
		expectFeatureIndexError(() => readFeatureIndex(root, { featureId: "bad" }), "invalid_input");
		expectFeatureIndexError(() => readFeatureIndex(root, { query: "" }), "invalid_input");
		expectFeatureIndexError(
			() => readFeatureIndex(root, { query: "x".repeat(FEATURE_INDEX_MAX_QUERY_LENGTH + 1) }),
			"invalid_input",
		);
		expectFeatureIndexError(() => readFeatureIndex(root, { limit: 0 }), "invalid_input");
		expectFeatureIndexError(() => readFeatureIndex(root, { limit: 51 }), "invalid_input");
	});

	it("does not follow symlinked docs outside the project root", () => {
		const root = mkdtempSync(join(tmpdir(), "f106-root-"));
		const outside = mkdtempSync(join(tmpdir(), "f106-outside-"));
		dirs.push(root, outside);
		write(outside, "F999-evil.md", ["---", "topics: [evil]", "---", "", "# F999 secret", ""].join("\n"));
		mkdirSync(join(root, "docs", "features"), { recursive: true });
		symlinkSync(join(outside, "F999-evil.md"), join(root, "docs", "features", "F999-evil.md"));
		symlinkSync(join(outside), join(root, "docs", "plans"));

		const result = readFeatureIndex(root, { query: "secret" });
		expect(result.total).toBe(0);
		expect(result.sources.features).toBe(true);
		expect(result.sources.plans).toBe(false);
	});
});

describe("F106 feat_index tool surface", () => {
	it("registers the read-only tool on the A2A surface, credential allowlist, and L0 guideline", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_feat_index");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("feat_index");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_feat_index");
		expect(spec).toBeDefined();
		expect(spec!.description).toContain("Read-only");
		expect(spec!.description).toContain("BACKLOG.md");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_feat_index"))).toBe(true);
		const schema = spec!.inputSchema as { properties: Record<string, { type?: string }> };
		expect(schema.properties.featureId.type).toBe("string");
		expect(schema.properties.query.type).toBe("string");
		expect(schema.properties.status.type).toBe("string");
		expect(schema.properties.limit.type).toBe("integer");
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_feat_index");
	});

	it("validates tool input and maps missing projectPath to typed errors", () => {
		const root = makeProjectFixture();
		const thread = {
			id: "t1",
			projectPath: root,
			title: null,
			createdBy: "u1",
			participants: [],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
		};
		let currentThread: typeof thread | null = thread;
		const service = new A2AToolService({
			threads: { get: (id: string) => (id === "t1" ? currentThread : null) },
		} as unknown as A2AToolServiceDeps);
		const ctx: A2AToolContext = {
			threadId: "t1",
			userId: "u1",
			callerAgentId: "a1",
			callerTurnExecutionId: "te-1",
			piExtToolCallId: "call-1",
			triggerMessageId: "m1",
			a2aDepth: 0,
			now: 1,
		};
		const result = service.featIndex(ctx, { featureId: "F101" });
		expect(result.results[0]?.id).toBe("F101");
		expectToolError(() => service.featIndex(ctx, { featureId: "bad" }), "invalid_input");
		expectToolError(() => service.featIndex(ctx, { limit: 99 }), "invalid_input");

		currentThread = { ...thread, projectPath: "   " };
		expectToolError(() => service.featIndex(ctx, {}), "thread_project_path_required");

		currentThread = { ...thread, projectPath: join(root, "missing-dir") };
		expectToolError(() => service.featIndex(ctx, {}), "feature_index_unavailable");

		currentThread = null;
		expectToolError(() => service.featIndex(ctx, {}), "thread_not_found");
	});

	it("executes through the control/extension path", async () => {
		const projectRoot = makeProjectFixture();
		const dir = mkdtempSync(join(tmpdir(), "f106-control-"));
		dirs.push(dir);
		const fd = new F018Database({ path: join(dir, "f106.db") });
		const registry = buildRegistry({ version: 1, agents: [agentConfig("a1")] }, [ACCOUNT]);
		const socketPath = join(dir, "a2a.sock");
		const runtime = buildA2ARuntime({
			db: fd.db,
			registry,
			spawn: new NeverSpawnPort(),
			clock: () => 1_000,
			processStartedAt: 1,
			controlSocketPath: socketPath,
		});
		runtimes.push(runtime);
		runtime.threads.create({ id: "t1", projectPath: projectRoot, createdBy: "u1", now: 1 });
		runtime.messages.append({
			id: "msg-user-1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "find feature",
			now: 2,
		});

		const session = runtime.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: projectRoot,
			now: 1,
		});
		runtime.records.create({
			invocationId: "inv-1",
			threadId: "t1",
			userId: "u1",
			sourceRecordId: "src-1",
			userMessageId: null,
			targetAgentIds: ["a1"],
			now: 2,
		});
		runtime.turns.createRunning({
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			executionKind: "ordinary",
			causal: { triggerMessageId: "msg-user-1", a2aDepth: 0 },
			startedAt: 3,
		});
		const minted = runtime.credentials.create({
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			agentId: "a1",
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
			now: 3,
		});
		runtime.workerStore.ensure({
			workerId: "w-1",
			poolKey: { projectPath: projectRoot, accountRef: "main", provider: "pi", model: "m1" },
			now: 4,
			leaseTtlMs: 300_000,
		});
		runtime.workerStore.markOnline("w-1", 4242, 4);
		runtime.bindings.bind({ agentSessionId: session.id, workerId: "w-1", now: 4 });

		await runtime.control!.start();
		type ExecutableTool = {
			execute: (
				toolCallId: string,
				params: Record<string, unknown>,
				signal?: AbortSignal,
			) => Promise<{ details: Record<string, unknown> }>;
		};
		vi.stubEnv("SUPERAGENTTEAM_CONTROL_SOCKET", socketPath);
		vi.stubEnv("SUPERAGENTTEAM_CONTROL_TOKEN", minted.token);
		vi.stubEnv("SUPERAGENTTEAM_WORKER_ID", "w-1");
		const tools = new Map<string, ExecutableTool>();
		superagentteamA2AExtension({
			on: () => {},
			registerTool: (tool) => {
				tools.set(tool.name, tool as ExecutableTool);
			},
		});
		const executed = await tools.get("superagentteam_feat_index")!.execute("call-feat", { query: "review" });
		const result = executed.details.result as {
			total: number;
			results: Array<{ id: string; status: string | null }>;
		};
		expect(result.total).toBe(1);
		expect(result.results[0]).toEqual(expect.objectContaining({ id: "F101", status: "implemented" }));
	});
});
