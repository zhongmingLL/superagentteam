import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent a1",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F118 sessions",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F118 session restore API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f118-session-api-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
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
			runningRevision: "f118-session-api",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; csrfToken: string; userId: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string; userId: string };
		return { cookie, ...session };
	}

	it("unseals a historical session after confirmation and displaces the active session", async () => {
		const base = await start();
		const auth = await login(base);
		const csrfHeaders = {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
		const threadResponse = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: csrfHeaders,
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: "f118-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		const runtime = daemon!.a2aControlPlane!.runtime;
		const first = runtime.sessions.ensureActive({
			threadId: thread.id,
			agentId: "a1",
			userId: auth.userId,
			workingDirectory: projectDir,
			now: 1_000,
		});
		runtime.messages.append({
			id: "m1",
			threadId: thread.id,
			from: { kind: "user", userId: auth.userId },
			content: "first session",
			now: 1_100,
		});
		const sealed = await fetch(`${base}/api/sessions/${encodeURIComponent(first.id)}/seal`, {
			method: "POST",
			headers: csrfHeaders,
			body: JSON.stringify({ reason: "manual" }),
		});
		expect(sealed.status).toBe(200);
		const second = runtime.sessions.ensureActive({
			threadId: thread.id,
			agentId: "a1",
			userId: auth.userId,
			workingDirectory: projectDir,
			now: 2_000,
		});
		expect(second.seq).toBe(1);

		const unsealUrl = `${base}/api/sessions/${encodeURIComponent(first.id)}/unseal`;
		const noCsrf = await fetch(unsealUrl, {
			method: "POST",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: "{}",
		});
		expect(noCsrf.status).toBe(403);

		const confirm = await fetch(unsealUrl, {
			method: "POST",
			headers: csrfHeaders,
			body: "{}",
		});
		expect(confirm.status).toBe(409);
		expect(await confirm.json()).toMatchObject({ error: "active_session_confirmation_required" });

		const wrong = await fetch(unsealUrl, {
			method: "POST",
			headers: csrfHeaders,
			body: JSON.stringify({ expectedActiveSessionId: "sess:wrong" }),
		});
		expect(wrong.status).toBe(409);
		expect(await wrong.json()).toMatchObject({ error: "active_session_changed" });

		const restored = await fetch(unsealUrl, {
			method: "POST",
			headers: csrfHeaders,
			body: JSON.stringify({ expectedActiveSessionId: second.id }),
		});
		expect(restored.status).toBe(200);
		expect(await restored.json()).toMatchObject({
			mode: "restored",
			session: { id: first.id, status: "active" },
			displacedSessionId: second.id,
		});

		const chain = await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}/sessions`, {
			headers: { cookie: auth.cookie },
		});
		const body = (await chain.json()) as {
			sessions: Array<{ id: string; status: string; sealReason: string | null }>;
		};
		expect(body.sessions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: first.id, status: "active", sealReason: null }),
				expect.objectContaining({ id: second.id, status: "sealed", sealReason: "manual_session_switch" }),
			]),
		);
	});

	it("validates, persists, and clears agent sessionStrategy through the agents API", async () => {
		const base = await start();
		const auth = await login(base);
		const csrfHeaders = {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};

		const updated = await fetch(`${base}/api/agents/a1`, {
			method: "PATCH",
			headers: csrfHeaders,
			body: JSON.stringify({
				sessionStrategy: {
					strategy: "hybrid",
					thresholds: { warn: 0.6, action: 0.8 },
					hybrid: { maxCompressions: 2 },
				},
			}),
		});
		expect(updated.status).toBe(200);
		const updatedBody = (await updated.json()) as { agent: { id: string; sessionStrategy?: unknown } };
		expect(updatedBody).toMatchObject({
			agent: {
				id: "a1",
				sessionStrategy: {
					strategy: "hybrid",
					thresholds: { warn: 0.6, action: 0.8 },
					hybrid: { maxCompressions: 2 },
				},
			},
		});

		const invalid = await fetch(`${base}/api/agents/a1`, {
			method: "PATCH",
			headers: csrfHeaders,
			body: JSON.stringify({ sessionStrategy: { strategy: "handoff", thresholds: { warn: 0.95 } } }),
		});
		expect(invalid.status).toBe(400);
		expect(await invalid.json()).toMatchObject({
			error: "invalid_input",
			message: "sessionStrategy.thresholds.warn must be < action",
		});

		const cleared = await fetch(`${base}/api/agents/a1`, {
			method: "PATCH",
			headers: csrfHeaders,
			body: JSON.stringify({ sessionStrategy: null }),
		});
		expect(cleared.status).toBe(200);
		const clearedBody = (await cleared.json()) as { agent: { sessionStrategy?: unknown } };
		expect(clearedBody.agent.sessionStrategy).toBeUndefined();
	});
});
