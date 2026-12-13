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

	it("creates once/cron message-wake schedules idempotently", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-schedule";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const fireAt = Date.now() + 60_000;
		const input = {
			kind: "once",
			fireAt,
			threadId,
			targetAgentId: "a1",
			content: "每日站会提醒",
			idempotencyKey: "operator-create-1",
		};
		const created = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify(input),
		});
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as {
			trigger: { triggerId: string; handlerKind: string; owner: unknown; nextFireAt: number };
			replayed: boolean;
		};
		expect(createdBody.replayed).toBe(false);
		expect(createdBody.trigger.handlerKind).toBe("message_wake");
		expect(createdBody.trigger.owner).toEqual({ kind: "operator", userId: auth.userId });
		expect(createdBody.trigger.nextFireAt).toBe(fireAt);

		const replay = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify(input),
		});
		expect(replay.status).toBe(200);
		const replayBody = (await replay.json()) as { trigger: { triggerId: string }; replayed: boolean };
		expect(replayBody.replayed).toBe(true);
		expect(replayBody.trigger.triggerId).toBe(createdBody.trigger.triggerId);

		const conflict = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ ...input, content: "different content" }),
		});
		expect(conflict.status).toBe(409);
		expect(((await conflict.json()) as { error: string }).error).toBe("scheduler_idempotency_conflict");

		const cron = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				kind: "cron",
				expression: "0 9 * * *",
				timezone: "UTC",
				threadId,
				targetAgentId: "a1",
				content: "daily",
				idempotencyKey: "operator-create-cron",
			}),
		});
		expect(cron.status).toBe(201);
		const cronBody = (await cron.json()) as { trigger: { trigger: { kind: string; expression: string } } };
		expect(cronBody.trigger.trigger).toMatchObject({ kind: "cron", expression: "0 9 * * *" });

		const list = await fetch(`${base}/api/scheduler/triggers?owner=operator`, { headers: { cookie: auth.cookie } });
		const listed = (await list.json()) as { triggers: Array<{ triggerId: string; owner: { kind: string } }> };
		expect(listed.triggers.some((item) => item.triggerId === createdBody.trigger.triggerId)).toBe(true);
		expect(listed.triggers.every((item) => item.owner.kind === "operator")).toBe(true);
	});

	it("previews cron slots and rejects invalid schedule input", async () => {
		const base = await start();
		const auth = await login(base);
		const preview = await fetch(`${base}/api/scheduler/preview`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ kind: "cron", expression: "0 9 * * *", timezone: "UTC", count: 3 }),
		});
		expect(preview.status).toBe(200);
		const previewBody = (await preview.json()) as { next: number[] };
		expect(previewBody.next).toHaveLength(3);
		expect(previewBody.next[0]!).toBeLessThan(previewBody.next[1]!);
		expect(previewBody.next[1]!).toBeLessThan(previewBody.next[2]!);
		for (const slot of previewBody.next) {
			const date = new Date(slot);
			expect(date.getUTCHours()).toBe(9);
			expect(date.getUTCMinutes()).toBe(0);
		}

		const invalidCron = await fetch(`${base}/api/scheduler/preview`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ kind: "cron", expression: "* * *", timezone: "UTC" }),
		});
		expect(invalidCron.status).toBe(400);
		expect(((await invalidCron.json()) as { error: string }).error).toBe("scheduler_invalid_cron");

		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-schedule-validation";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const past = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				kind: "once",
				fireAt: Date.now() - 1_000,
				threadId,
				targetAgentId: "a1",
				content: "past",
				idempotencyKey: "operator-past",
			}),
		});
		expect(past.status).toBe(400);
		expect(((await past.json()) as { error: string }).error).toBe("scheduler_invalid_input");

		const missingThread = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				kind: "once",
				fireAt: Date.now() + 60_000,
				threadId: "thread:missing",
				targetAgentId: "a1",
				content: "missing",
				idempotencyKey: "operator-missing",
			}),
		});
		expect(missingThread.status).toBe(404);
		expect(((await missingThread.json()) as { error: string }).error).toBe("scheduler_thread_not_found");

		const missingAgent = await fetch(`${base}/api/scheduler/triggers`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				kind: "once",
				fireAt: Date.now() + 60_000,
				threadId,
				targetAgentId: "missing-agent",
				content: "missing agent",
				idempotencyKey: "operator-missing-agent",
			}),
		});
		expect(missingAgent.status).toBe(400);
		expect(((await missingAgent.json()) as { error: string }).error).toBe("scheduler_agent_unavailable");
	});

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
