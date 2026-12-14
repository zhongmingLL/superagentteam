import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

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

type BindingResponse = {
	sopBinding: {
		roleAssignments: Record<string, { agents: string[]; signer: string } | string>;
	};
};

describe("F092.1 multi-agent SOP role slots", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f092-role-slots-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		mkdirSync(installationRoot);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [
				agentConfig("arch", "architect", "development"),
				agentConfig("arch2", "architect", "development"),
				agentConfig("coder", "coder", "development"),
				agentConfig("coder2", "coder", "development"),
				agentConfig("reviewer", "reviewer", "development"),
				agentConfig("reviewer2", "reviewer", "development"),
				agentConfig("acceptor", "acceptor", "development"),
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
			runningRevision: "f092-role-slots",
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
			body: JSON.stringify({ idempotencyKey: `f092-${Date.now()}`, projectPath: installationRoot, title: "F092" }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	async function putBinding(
		base: string,
		auth: { cookie: string; csrfToken: string },
		threadId: string,
		body: unknown,
	) {
		const response = await fetch(`${base}/api/threads/${threadId}/sop-binding`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify(body),
		});
		return { response, body: (await response.json()) as BindingResponse | { error: string; message?: string } };
	}

	it("normalizes legacy single-agent strings into canonical slots", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const { response, body } = await putBinding(base, auth, threadId, {
			sopDefinitionId: "development",
			roleAssignments: {
				architect: "arch",
				coder: "coder",
				operator: "human:operator",
			},
		});
		expect(response.status).toBe(200);
		expect((body as BindingResponse).sopBinding.roleAssignments).toEqual({
			architect: { agents: ["arch"], signer: "arch" },
			coder: { agents: ["coder"], signer: "coder" },
			operator: "human:operator",
		});
	});

	it("binds multiple agents per role with explicit signers", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const { response, body } = await putBinding(base, auth, threadId, {
			sopDefinitionId: "development",
			roleAssignments: {
				architect: { agents: ["arch", "arch2"], signer: "arch" },
				coder: { agents: ["coder", "coder2"], signer: "coder" },
				reviewer: { agents: ["reviewer", "reviewer2"], signer: "reviewer2" },
				acceptor: "acceptor",
			},
		});
		expect(response.status).toBe(200);
		expect((body as BindingResponse).sopBinding.roleAssignments).toEqual({
			architect: { agents: ["arch", "arch2"], signer: "arch" },
			coder: { agents: ["coder", "coder2"], signer: "coder" },
			reviewer: { agents: ["reviewer", "reviewer2"], signer: "reviewer2" },
			acceptor: { agents: ["acceptor"], signer: "acceptor" },
		});
	});

	it("auto-signs a single-agent slot and dedupes repeated agents", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const { response, body } = await putBinding(base, auth, threadId, {
			sopDefinitionId: "development",
			roleAssignments: {
				coder: { agents: ["coder", "coder"] },
				acceptor: { agents: ["acceptor"] },
			},
		});
		expect(response.status).toBe(200);
		expect((body as BindingResponse).sopBinding.roleAssignments).toEqual({
			coder: { agents: ["coder"], signer: "coder" },
			acceptor: { agents: ["acceptor"], signer: "acceptor" },
		});
	});

	it("rejects multi-agent slots without a signer or with a signer outside the slot", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);

		const missingSigner = await putBinding(base, auth, threadId, {
			sopDefinitionId: "development",
			roleAssignments: { coder: { agents: ["coder", "coder2"] } },
		});
		expect(missingSigner.response.status).toBe(422);
		expect((missingSigner.body as { error: string }).error).toBe("sop_role_assignment_invalid");

		const outsideSigner = await putBinding(base, auth, threadId, {
			sopDefinitionId: "development",
			roleAssignments: { coder: { agents: ["coder", "coder2"], signer: "arch" } },
		});
		expect(outsideSigner.response.status).toBe(422);
		expect((outsideSigner.body as { error: string }).error).toBe("sop_role_assignment_invalid");
	});

	it("rejects agents bound to another role, empty slots, and malformed slots", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const url = `${base}/api/threads/${threadId}/sop-binding`;

		const wrongRole = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { coder: { agents: ["coder", "arch"], signer: "coder" } },
			}),
		});
		expect(wrongRole.status).toBe(422);

		const humanAsRole = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { coder: "human:operator" },
			}),
		});
		expect(humanAsRole.status).toBe(422);

		const agentAsAuthority = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { operator: "arch" },
			}),
		});
		expect(agentAsAuthority.status).toBe(422);

		const emptyAgents = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { coder: { agents: [] } },
			}),
		});
		expect(emptyAgents.status).toBe(400);

		const badSignerType = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { coder: { agents: ["coder"], signer: 1 } },
			}),
		});
		expect(badSignerType.status).toBe(400);
	});

	it("reads a persisted legacy binding as canonical slots and drops an invalid multi-agent slot", () => {
		const dir = mkdtempSync(join(tmpdir(), "f092-store-"));
		const database = new F018Database({ path: join(dir, "f092.db") });
		try {
			const store = new ThreadStore(database.db);
			store.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			const legacy = {
				sopDefinitionId: "development",
				sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
				sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
				roleAssignments: { coder: "coder", operator: "human:operator" },
				boundAt: 1,
				boundBy: "u1",
				status: "active",
			} as unknown as ThreadSopBinding;
			store.setSopBinding("t1", legacy, 2);
			expect(store.get("t1")?.sopBinding?.roleAssignments).toEqual({
				coder: { agents: ["coder"], signer: "coder" },
				operator: "human:operator",
			});

			const invalid = {
				...legacy,
				roleAssignments: { coder: { agents: ["coder", "coder2"] } },
			} as unknown as ThreadSopBinding;
			store.setSopBinding("t1", invalid, 3);
			expect(store.get("t1")?.sopBinding).toBeUndefined();
		} finally {
			database.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
