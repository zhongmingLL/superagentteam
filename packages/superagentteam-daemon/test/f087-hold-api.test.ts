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

describe("F087 hold operator API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let seq = 0;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f087-hold-api-"));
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
			runningRevision: "f087-hold-api",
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

	async function waitFor(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
		const start = Date.now();
		while (!predicate()) {
			if (Date.now() - start > timeoutMs) throw new Error("wait_timeout");
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	function arm(threadId: string, userId: string, agentId = "a1") {
		seq += 1;
		const now = Date.now();
		return daemon!.a2aControlPlane!.runtime.holds.arm({
			threadId,
			userId,
			agentId,
			sourceTurnExecutionId: `te-${seq}`,
			sourceMessageId: `msg-${seq}`,
			toolCallId: `tool-${seq}`,
			reason: "CI running",
			nextStep: "read the result",
			afterMs: 5_000,
			waitFor: { subject: "github:o/r#1", expectedSignal: "CI complete", deadlineAt: now + 60_000 },
			now,
		});
	}

	it("lists, reads and cancels an active hold with CSRF", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const armed = arm("t1", auth.userId);

		const list = await fetch(`${base}/api/threads/t1/holds?status=active`, { headers: { cookie: auth.cookie } });
		expect(list.status).toBe(200);
		const listed = (await list.json()) as { holds: Array<{ holdId: string; cancelable: boolean }> };
		expect(listed.holds).toEqual([expect.objectContaining({ holdId: armed.hold.holdId, cancelable: true })]);

		const detail = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			headers: { cookie: auth.cookie },
		});
		expect(detail.status).toBe(200);
		expect(((await detail.json()) as { hold: { status: string } }).hold.status).toBe("active");

		const noCsrf = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			method: "DELETE",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN },
		});
		expect(noCsrf.status).toBe(403);

		const cancel = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(cancel.status).toBe(200);
		expect(((await cancel.json()) as { hold: { status: string } }).hold.status).toBe("cancelled");

		const again = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(again.status).toBe(200);
		expect(((await again.json()) as { hold: { status: string } }).hold.status).toBe("cancelled");
	});

	it("rejects cancel after wake and hides cross-thread holds", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		runtime.threads.create({ id: "t2", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const woken = arm("t1", auth.userId);
		const wokenResult = runtime.holds.wake({
			holdId: woken.hold.holdId,
			triggerId: woken.hold.schedulerTriggerId!,
			runId: "run-woken",
			now: woken.hold.wakeAt,
		});
		expect(wokenResult.outcome).toBe("woken");
		const afterWake = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(woken.hold.holdId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(afterWake.status).toBe(409);
		expect(((await afterWake.json()) as { error: string }).error).toBe("hold_not_cancelable");

		const other = arm("t2", auth.userId);
		const hidden = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(other.hold.holdId)}`, {
			headers: { cookie: auth.cookie },
		});
		expect(hidden.status).toBe(404);
	});

	it("cancels active holds when the thread is deleted", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const armed = arm("t1", auth.userId);

		const deleted = await fetch(`${base}/api/threads/t1`, { method: "DELETE", headers: headers(auth) });
		expect(deleted.status).toBe(200);
		expect(runtime.holds.get(armed.hold.holdId)?.status).toBe("cancelled");
		expect(runtime.holds.get(armed.hold.holdId)?.terminalReason).toBe("thread_deleted");
		expect(runtime.messages.get(`msg:hold:${armed.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("cancelled");
	});

	it("exposes command state and cancels a running command", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		seq += 1;
		const armed = runtime.holds.armCommand({
			threadId: "t1",
			userId: auth.userId,
			agentId: "a1",
			sourceTurnExecutionId: `te-cmd-${seq}`,
			sourceMessageId: `msg-cmd-${seq}`,
			toolCallId: `tool-cmd-${seq}`,
			reason: "long local command",
			nextStep: "read",
			argv: [process.execPath, "-e", "setTimeout(()=>{},5000)"],
			cwd: projectDir,
			timeoutMs: 5_000,
			now: Date.now(),
		});
		expect(runtime.holdCommands!.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => runtime.holdStore.getCommand(armed.command.commandJobId)?.status === "running");

		const detail = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			headers: { cookie: auth.cookie },
		});
		expect(detail.status).toBe(200);
		const body = (await detail.json()) as { hold: { command: { status: string; argv: string[] } } };
		expect(body.hold.command.status).toBe("running");
		expect(body.hold.command.argv[0]).toBe(process.execPath);

		const cancel = await fetch(`${base}/api/threads/t1/holds/${encodeURIComponent(armed.hold.holdId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(cancel.status).toBe(200);
		expect(((await cancel.json()) as { hold: { status: string } }).hold.status).toBe("cancelled");
		await waitFor(() => runtime.holdStore.getCommand(armed.command.commandJobId)?.status === "cancelled");
	});
});
