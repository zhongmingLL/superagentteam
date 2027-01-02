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
		roleDescription: "F150 grouped interactive response",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

const Q1_BLOCK = {
	id: "q1",
	kind: "interactive",
	v: 1,
	groupId: "decide",
	interactiveType: "select",
	messageTemplate: "Q1 拍板：{selection}",
	options: [
		{ id: "a", label: "1A" },
		{ id: "b", label: "1B" },
	],
};

const Q2_BLOCK = {
	id: "q2",
	kind: "interactive",
	v: 1,
	groupId: "decide",
	interactiveType: "select",
	messageTemplate: "Q2 拍板：{selection}",
	options: [
		{ id: "x", label: "2A" },
		{ id: "y", label: "2B", customInput: true },
	],
};

describe("F150 rich-block group respond API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let base: string;
	let headers: Record<string, string>;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "f150-group-respond-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f150-group-respond",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string; userId: string };
		headers = {
			cookie,
			"x-csrf-token": session.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function createThread(): Promise<string> {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: `thread-${Math.random()}` }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	async function postRichBlocks(threadId: string, blocks: Record<string, unknown>[]): Promise<string> {
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId,
				content: "两个待拍板问题 @a1",
				idempotencyKey: `rich-${Math.random()}`,
				extra: { rich: { v: 1, blocks } },
			}),
		});
		expect(response.status).toBe(202);
		return ((await response.json()) as { userMessageId: string }).userMessageId;
	}

	function groupUrl(messageId: string, groupId = "decide"): string {
		return `${base}/api/messages/${encodeURIComponent(messageId)}/rich-block-groups/${encodeURIComponent(groupId)}/respond`;
	}

	async function listMessages(threadId: string) {
		return (
			(await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, { headers }).then((item) =>
				item.json(),
			)) as {
				messages: Array<{
					id: string;
					content: string;
					extra?: { rich?: { blocks: Array<Record<string, unknown>> } };
				}>;
			}
		).messages;
	}

	it("submits the whole group as ONE user message and disables every block in it", async () => {
		const threadId = await createThread();
		const messageId = await postRichBlocks(threadId, [Q1_BLOCK, Q2_BLOCK]);
		const before = await listMessages(threadId);

		const response = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["a"] },
					{ blockId: "q2", selectedIds: ["y"], customInput: "自填 2A" },
				],
			}),
		});
		expect(response.status).toBe(202);
		const receipt = (await response.json()) as {
			status: string;
			userMessageId: string;
			targetAgentIds: string[];
			blockState: string;
			blocks: Array<{ id: string; disabled: boolean; selectedIds: string[] }>;
		};
		expect(receipt.status).toBe("queued");
		expect(receipt.targetAgentIds).toEqual(["a1"]);
		expect(receipt.blockState).toBe("persisted");
		expect(receipt.blocks).toEqual([
			{ id: "q1", disabled: true, selectedIds: ["a"] },
			{ id: "q2", disabled: true, selectedIds: ["y"] },
		]);

		const after = await listMessages(threadId);
		// ONE new user message (not two) carrying both answers, joined by newline.
		expect(after.length).toBe(before.length + 1);
		const queued = after.find((message) => message.id === receipt.userMessageId)!;
		expect(queued.content).toBe("Q1 拍板：1A\n2B：自填 2A");
		const original = after.find((message) => message.id === messageId)!;
		expect(original.extra?.rich?.blocks[0]).toMatchObject({ id: "q1", disabled: true, selectedIds: ["a"] });
		expect(original.extra?.rich?.blocks[1]).toMatchObject({ id: "q2", disabled: true, selectedIds: ["y"] });

		const again = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["b"] },
					{ blockId: "q2", selectedIds: ["x"] },
				],
			}),
		});
		expect(again.status).toBe(409);
		expect(((await again.json()) as { error: string }).error).toBe("block_disabled");
	});

	it("rejects missing, duplicate, foreign or malformed answers and unknown groups", async () => {
		const threadId = await createThread();
		const messageId = await postRichBlocks(threadId, [Q1_BLOCK, Q2_BLOCK]);

		const missing = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({ answers: [{ blockId: "q1", selectedIds: ["a"] }] }),
		});
		expect(missing.status).toBe(422);
		expect(((await missing.json()) as { error: string }).error).toBe("selection_invalid");

		const duplicate = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["a"] },
					{ blockId: "q1", selectedIds: ["b"] },
				],
			}),
		});
		expect(duplicate.status).toBe(422);

		const foreign = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["a"] },
					{ blockId: "q2", selectedIds: ["x"] },
					{ blockId: "nope", selectedIds: ["a"] },
				],
			}),
		});
		expect(foreign.status).toBe(422);

		const malformed = await fetch(groupUrl(messageId), {
			method: "POST",
			headers,
			body: JSON.stringify({ answers: "q1" }),
		});
		expect(malformed.status).toBe(400);

		const unknownGroup = await fetch(groupUrl(messageId, "missing"), {
			method: "POST",
			headers,
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["a"] },
					{ blockId: "q2", selectedIds: ["x"] },
				],
			}),
		});
		expect(unknownGroup.status).toBe(404);

		const noCsrf = await fetch(groupUrl(messageId), {
			method: "POST",
			headers: { cookie: headers.cookie!, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({
				answers: [
					{ blockId: "q1", selectedIds: ["a"] },
					{ blockId: "q2", selectedIds: ["x"] },
				],
			}),
		});
		expect(noCsrf.status).toBe(403);
	});
});
