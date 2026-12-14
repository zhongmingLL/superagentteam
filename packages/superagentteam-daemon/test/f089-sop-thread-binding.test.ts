import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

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

describe("F089.3 thread SOP binding API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f089-sop-binding-"));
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
			runningRevision: "f089-sop-binding",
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

	async function createThread(base: string, auth: { cookie: string; csrfToken: string }): Promise<string> {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ idempotencyKey: `f089-${Date.now()}`, projectPath: installationRoot, title: "SOP" }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	it("binds, reads, and projects a thread SOP binding", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const definition = SOP_DEFINITIONS_BY_ID.development;
		const response = await fetch(`${base}/api/threads/${threadId}/sop-binding`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				expectedRevision: definition.revision,
				roleAssignments: {
					architect: "arch",
					coder: "coder",
					operator: "human:operator",
				},
			}),
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			sopBinding: {
				sopDefinitionId: string;
				sopVersion: string;
				sopRevision: string;
				status: string;
				boundBy: string;
				roleAssignments: Record<string, { agents: string[]; signer: string } | string>;
			};
		};
		expect(body.sopBinding).toMatchObject({
			sopDefinitionId: "development",
			sopVersion: definition.version,
			sopRevision: definition.revision,
			status: "active",
			roleAssignments: {
				architect: { agents: ["arch"], signer: "arch" },
				coder: { agents: ["coder"], signer: "coder" },
				operator: "human:operator",
			},
		});
		expect(body.sopBinding.boundBy).toBeTruthy();

		const read = await fetch(`${base}/api/threads/${threadId}/sop-binding`, { headers: { cookie: auth.cookie } });
		expect(read.status).toBe(200);
		expect(((await read.json()) as { sopBinding: { sopDefinitionId: string } }).sopBinding.sopDefinitionId).toBe(
			"development",
		);

		const thread = await fetch(`${base}/api/threads/${threadId}`, { headers: { cookie: auth.cookie } });
		expect(thread.status).toBe(200);
		expect(((await thread.json()) as { sopBinding: { status: string } }).sopBinding.status).toBe("active");
	});

	it("rejects unknown SOPs, stale revisions, and invalid role assignees", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const url = `${base}/api/threads/${threadId}/sop-binding`;

		const unknown = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "missing" }),
		});
		expect(unknown.status).toBe(422);
		expect(((await unknown.json()) as { error: string }).error).toBe("sop_definition_unknown");

		const stale = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", expectedRevision: "stale" }),
		});
		expect(stale.status).toBe(409);
		expect(((await stale.json()) as { error: string }).error).toBe("sop_revision_mismatch");

		const generic = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: { coder: "generic" } }),
		});
		expect(generic.status).toBe(422);
		expect(((await generic.json()) as { error: string }).error).toBe("sop_role_assignment_invalid");

		const wrongRole = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: { architect: "coder" } }),
		});
		expect(wrongRole.status).toBe(422);
	});

	it("detaches to base-only and can rebind", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const url = `${base}/api/threads/${threadId}/sop-binding`;
		await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development" }),
		});

		const detached = await fetch(url, { method: "DELETE", headers: headers(auth) });
		expect(detached.status).toBe(200);
		const detachedBody = (await detached.json()) as {
			sopBinding: { status: string; rebindReason?: string };
		};
		expect(detachedBody.sopBinding).toMatchObject({ status: "detached", rebindReason: "operator_detached" });

		const rebind = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development" }),
		});
		expect(rebind.status).toBe(200);
		expect(((await rebind.json()) as { sopBinding: { status: string } }).sopBinding.status).toBe("active");
	});
});
