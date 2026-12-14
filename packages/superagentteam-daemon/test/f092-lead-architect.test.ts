import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCapabilityTier,
	AgentCatalog,
	AgentConfig,
	ThreadSopBinding,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import {
	type AgentModelIdentity,
	resolveAgentModelIdentity,
	resolveCapabilityTier,
	resolveLeadArchitect,
	resolveRoleCandidates,
	type SopAgentPool,
} from "../src/domains/sop-platform/sop-role-selection.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "mock", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(
	id: string,
	roleId: string,
	overrides: Partial<AgentConfig> & { capabilityTier?: AgentCapabilityTier } = {},
): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		sopDefinitionId: "development",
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

function binding(roleAssignments: Record<string, string>): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments,
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

describe("F092.1 SOP lead architect binding API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f092-lead-architect-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		mkdirSync(installationRoot);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [
				agentConfig("arch", "architect"),
				agentConfig("arch2", "architect"),
				agentConfig("coder", "coder"),
				agentConfig("generic", "worker", { sopDefinitionId: undefined, capabilityTier: undefined }),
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
			runningRevision: "f092.1-lead-architect",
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

	it("requires the lead architect on SOP binding and accepts architect-only bindings", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const url = `${base}/api/threads/${threadId}/sop-binding`;

		const empty = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: {} }),
		});
		expect(empty.status).toBe(422);
		expect(((await empty.json()) as { error: string }).error).toBe("sop_lead_architect_required");

		const coderOnly = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: { coder: "coder" } }),
		});
		expect(coderOnly.status).toBe(422);
		expect(((await coderOnly.json()) as { error: string }).error).toBe("sop_lead_architect_required");

		const wrongRole = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: { architect: "coder" } }),
		});
		expect(wrongRole.status).toBe(422);
		expect(((await wrongRole.json()) as { error: string }).error).toBe("sop_role_assignment_invalid");

		const archOnly = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ sopDefinitionId: "development", roleAssignments: { architect: "arch" } }),
		});
		expect(archOnly.status).toBe(200);
		expect(
			((await archOnly.json()) as { sopBinding: { roleAssignments: Record<string, string> } }).sopBinding
				.roleAssignments,
		).toEqual({ architect: "arch" });

		const withCoder = await fetch(url, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { architect: "arch", coder: "coder" },
			}),
		});
		expect(withCoder.status).toBe(200);
	});

	it("creates and updates agent capabilityTier through the agent API", async () => {
		const base = await start();
		const auth = await login(base);

		const created = await fetch(`${base}/api/agents`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				id: "coder-light",
				displayName: "Coder Light",
				mentionPatterns: ["@coder-light"],
				accountRef: "main",
				defaultModel: "m1",
				roleId: "coder",
				sopDefinitionId: "development",
				capabilityTier: "light",
			}),
		});
		expect(created.status).toBe(201);
		expect(((await created.json()) as { agent: AgentConfig }).agent.capabilityTier).toBe("light");

		const updated = await fetch(`${base}/api/agents/coder-light`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ capabilityTier: "strong" }),
		});
		expect(updated.status).toBe(200);
		expect(((await updated.json()) as { agent: AgentConfig }).agent.capabilityTier).toBe("strong");

		const cleared = await fetch(`${base}/api/agents/coder-light`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ capabilityTier: null }),
		});
		expect(cleared.status).toBe(200);
		expect(((await cleared.json()) as { agent: AgentConfig }).agent.capabilityTier).toBeUndefined();

		const invalidCreate = await fetch(`${base}/api/agents`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				id: "coder-bad",
				displayName: "Coder Bad",
				mentionPatterns: ["@coder-bad"],
				accountRef: "main",
				defaultModel: "m1",
				roleId: "coder",
				sopDefinitionId: "development",
				capabilityTier: "ultra",
			}),
		});
		expect(invalidCreate.status).toBe(400);

		const invalidUpdate = await fetch(`${base}/api/agents/coder-light`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ capabilityTier: "ultra" }),
		});
		expect(invalidUpdate.status).toBe(400);
	});
});

describe("F092.1 SOP role selection helpers", () => {
	const accounts: ReadonlyMap<string, AccountConfig> = new Map([
		["acct-a", { ref: "acct-a", provider: "provider-a", apiKeyRef: "A", models: ["m-light", "m-strong"] }],
		["acct-b", { ref: "acct-b", provider: "provider-b", apiKeyRef: "B", models: ["m-review"] }],
	]);
	const agents: ReadonlyMap<string, AgentConfig> = new Map([
		["arch", agentConfig("arch", "architect", { accountRef: "acct-a", defaultModel: "m-strong" })],
		["arch2", agentConfig("arch2", "architect", { accountRef: "acct-b", defaultModel: "m-review" })],
		[
			"coder-light",
			agentConfig("coder-light", "coder", {
				accountRef: "acct-a",
				defaultModel: "m-light",
				capabilityTier: "light",
			}),
		],
		[
			"coder-strong",
			agentConfig("coder-strong", "coder", {
				accountRef: "acct-a",
				defaultModel: "m-strong",
				capabilityTier: "strong",
			}),
		],
		[
			"coder-disabled",
			agentConfig("coder-disabled", "coder", {
				accountRef: "acct-a",
				defaultModel: "m-light",
				enabled: false,
			}),
		],
		["worker", agentConfig("worker", "worker", { sopDefinitionId: undefined })],
	]);
	const pool: SopAgentPool = { agents, accounts };

	it("resolves the lead architect and fails closed when missing or invalid", () => {
		const ok = resolveLeadArchitect(binding({ architect: "arch" }), pool);
		expect(ok.ok).toBe(true);
		if (ok.ok) expect(ok.agent.id).toBe("arch");

		expect(resolveLeadArchitect(binding({}), pool)).toMatchObject({ ok: false, code: "sop_lead_architect_missing" });
		expect(resolveLeadArchitect(binding({ architect: "coder-light" }), pool)).toMatchObject({
			ok: false,
			code: "sop_lead_architect_invalid",
		});
	});

	it("resolves catalog candidates for a role, excluding disabled and non-SOP agents", () => {
		const result = resolveRoleCandidates(binding({ architect: "arch" }), "coder", pool);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(result.source).toBe("catalog");
			expect(result.agents.map((agent) => agent.id)).toEqual(["coder-light", "coder-strong"]);
		}

		const architects = resolveRoleCandidates(binding({ architect: "arch" }), "architect", pool);
		expect(architects.ok).toBe(true);
		if (architects.ok) expect(architects.agents.map((agent) => agent.id)).toEqual(["arch", "arch2"]);
	});

	it("honors explicit role pins and rejects invalid pins or unknown roles", () => {
		const pinned = resolveRoleCandidates(binding({ architect: "arch", coder: "coder-strong" }), "coder", pool);
		expect(pinned.ok).toBe(true);
		if (pinned.ok) {
			expect(pinned.source).toBe("pin");
			expect(pinned.agents.map((agent) => agent.id)).toEqual(["coder-strong"]);
		}

		expect(
			resolveRoleCandidates(binding({ architect: "arch", coder: "coder-disabled" }), "coder", pool),
		).toMatchObject({ ok: false, code: "sop_role_pin_invalid" });
		expect(resolveRoleCandidates(binding({ architect: "arch" }), "not-a-role", pool)).toMatchObject({
			ok: false,
			code: "sop_role_unknown",
		});
	});

	it("resolves provider/model identity and capability tier defaults", () => {
		const identity: AgentModelIdentity | null = resolveAgentModelIdentity(agents.get("coder-light")!, accounts);
		expect(identity).toEqual({ provider: "provider-a", model: "m-light" });
		expect(resolveAgentModelIdentity(agentConfig("x", "coder", { accountRef: "missing" }), accounts)).toBeNull();

		expect(resolveCapabilityTier(agents.get("coder-light")!)).toBe("light");
		expect(resolveCapabilityTier(agents.get("coder-strong")!)).toBe("strong");
		expect(resolveCapabilityTier(agents.get("worker")!)).toBe("standard");
	});
});
