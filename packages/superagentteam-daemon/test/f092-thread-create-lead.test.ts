import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "mock", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, roleId: string, sopDefinitionId?: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		...(sopDefinitionId ? { sopDefinitionId } : {}),
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F092.4 thread creation with lead architect", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f092-thread-create-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		mkdirSync(installationRoot);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [
				agentConfig("arch", "architect", "development"),
				agentConfig("coder", "coder", "development"),
				agentConfig("generic", "worker"),
			],
		};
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
			runningRevision: "f092.4-thread-create",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; csrfToken: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		return { cookie, csrfToken: session.csrfToken };
	}

	function headers(auth: { cookie: string; csrfToken: string }): Record<string, string> {
		return { cookie: auth.cookie, "x-csrf-token": auth.csrfToken, "content-type": "application/json" };
	}

	async function postThread(base: string, auth: { cookie: string; csrfToken: string }, body: Record<string, unknown>) {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ projectPath: installationRoot, ...body }),
		});
		return { response, body: (await response.json()) as Record<string, unknown> };
	}

	it("creates a thread with a lead architect binding atomically and replays idempotently", async () => {
		const base = await start();
		const auth = await login(base);
		const payload = {
			title: "F092 thread",
			idempotencyKey: "f092-create-1",
			sopBinding: { sopDefinitionId: "development", roleAssignments: { architect: "arch" } },
		};
		const created = await postThread(base, auth, payload);
		expect(created.response.status).toBe(201);
		const thread = created.body as {
			id: string;
			sopBinding?: {
				sopDefinitionId: string;
				status: string;
				boundBy: string;
				roleAssignments: Record<string, string>;
			};
		};
		expect(thread.sopBinding).toMatchObject({
			sopDefinitionId: "development",
			status: "active",
			roleAssignments: { architect: "arch" },
		});
		expect(thread.sopBinding?.boundBy).toBeTruthy();

		const read = await fetch(`${base}/api/threads/${thread.id}`, { headers: { cookie: auth.cookie } });
		expect(read.status).toBe(200);
		expect(
			((await read.json()) as { sopBinding?: { roleAssignments: Record<string, string> } }).sopBinding,
		).toMatchObject({
			roleAssignments: { architect: "arch" },
		});

		const replay = await postThread(base, auth, payload);
		expect(replay.response.status).toBe(200);
		expect((replay.body as { id: string }).id).toBe(thread.id);

		const conflict = await postThread(base, auth, {
			...payload,
			sopBinding: { sopDefinitionId: "development", roleAssignments: { architect: "arch", coder: "coder" } },
		});
		expect(conflict.response.status).toBe(409);
		expect((conflict.body as { error: string }).error).toBe("idempotency_conflict");
	});

	it("keeps plain thread creation working and rejects invalid SOP bindings", async () => {
		const base = await start();
		const auth = await login(base);

		const plain = await postThread(base, auth, { idempotencyKey: "f092-plain" });
		expect(plain.response.status).toBe(201);
		expect((plain.body as { sopBinding?: unknown }).sopBinding).toBeUndefined();

		const missingLead = await postThread(base, auth, {
			idempotencyKey: "f092-missing-lead",
			sopBinding: { sopDefinitionId: "development", roleAssignments: {} },
		});
		expect(missingLead.response.status).toBe(422);
		expect((missingLead.body as { error: string }).error).toBe("sop_lead_architect_required");

		const wrongRole = await postThread(base, auth, {
			idempotencyKey: "f092-wrong-role",
			sopBinding: { sopDefinitionId: "development", roleAssignments: { architect: "coder" } },
		});
		expect(wrongRole.response.status).toBe(422);

		const unknownSop = await postThread(base, auth, {
			idempotencyKey: "f092-unknown-sop",
			sopBinding: { sopDefinitionId: "missing", roleAssignments: { architect: "arch" } },
		});
		expect(unknownSop.response.status).toBe(422);
		expect((unknownSop.body as { error: string }).error).toBe("sop_definition_unknown");

		const malformed = await postThread(base, auth, {
			idempotencyKey: "f092-malformed",
			sopBinding: "development",
		});
		expect(malformed.response.status).toBe(400);
	});
});
