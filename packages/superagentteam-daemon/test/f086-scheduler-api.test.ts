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

describe("F086 scheduler operator API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f086-scheduler-api-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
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
			runningRevision: "f086-scheduler-api",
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
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { csrfToken: string; userId: string };
		return { cookie, csrfToken: body.csrfToken, userId: body.userId };
	}

	function headers(auth: { cookie: string; csrfToken: string }): Record<string, string> {
		return {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
	}

	it("lists, pauses, resumes and cancels an operator trigger", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const registered = runtime.schedulerStore.register({
			triggerId: "api-trigger",
			trigger: { kind: "once", fireAt: Date.now() + 3_600_000 },
			handlerKind: "message_wake",
			payload: { threadId: "t1", targetAgentId: "a1", content: "api wake" },
			owner: { kind: "operator", userId: auth.userId },
			now: Date.now(),
		});
		expect(registered.outcome).toBe("created");

		const list = await fetch(`${base}/api/scheduler/triggers`, { headers: { cookie: auth.cookie } });
		expect(list.status).toBe(200);
		const listed = (await list.json()) as { triggers: Array<{ triggerId: string }> };
		expect(listed.triggers.map((item) => item.triggerId)).toContain("api-trigger");

		const pause = await fetch(`${base}/api/scheduler/triggers/api-trigger/pause`, {
			method: "POST",
			headers: headers(auth),
		});
		expect(pause.status).toBe(200);
		expect(((await pause.json()) as { trigger: { status: string } }).trigger.status).toBe("paused");

		const resume = await fetch(`${base}/api/scheduler/triggers/api-trigger/resume`, {
			method: "POST",
			headers: headers(auth),
		});
		expect(resume.status).toBe(200);
		expect(((await resume.json()) as { trigger: { status: string } }).trigger.status).toBe("active");

		const cancel = await fetch(`${base}/api/scheduler/triggers/api-trigger`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(cancel.status).toBe(200);
		expect(((await cancel.json()) as { trigger: { status: string } }).trigger.status).toBe("cancelled");

		const detail = await fetch(`${base}/api/scheduler/triggers/api-trigger`, {
			headers: { cookie: auth.cookie },
		});
		expect(detail.status).toBe(200);
		const detailBody = (await detail.json()) as { trigger: { status: string }; runs: unknown[] };
		expect(detailBody.trigger.status).toBe("cancelled");
		expect(detailBody.runs).toEqual([]);
	});
});
