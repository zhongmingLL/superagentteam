import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

interface ThreadBody {
	id: string;
	title: string | null;
	pinnedAt?: number | null;
	favoritedAt?: number | null;
	labels?: string[];
	deletedAt?: number | null;
}

describe("F072 thread settings API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let project: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f072-thread-settings-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		project = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(project);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [] };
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
			runningRevision: "f072",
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
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { csrfToken: string };
		return { cookie, csrfToken: body.csrfToken };
	}

	function writeHeaders(auth: { cookie: string; csrfToken: string }): Record<string, string> {
		return {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
	}

	async function createThread(
		base: string,
		auth: { cookie: string; csrfToken: string },
		key: string,
		title: string,
	): Promise<ThreadBody> {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ projectPath: project, title, idempotencyKey: key }),
		});
		expect(response.status).toBe(201);
		return (await response.json()) as ThreadBody;
	}

	async function listThreads(
		base: string,
		auth: { cookie: string; csrfToken: string },
		deleted = false,
	): Promise<ThreadBody[]> {
		const response = await fetch(`${base}/api/threads${deleted ? "?deleted=true" : ""}`, {
			headers: { cookie: auth.cookie },
		});
		expect(response.status).toBe(200);
		return ((await response.json()) as { threads: ThreadBody[] }).threads;
	}

	it("pins, favorites and labels a thread, with pinned threads ordered first", async () => {
		const base = await start();
		const auth = await login(base);
		const first = await createThread(base, auth, "t1", "First");
		const second = await createThread(base, auth, "t2", "Second");

		const labelResponse = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ name: "重要", color: "#ff8800" }),
		});
		expect(labelResponse.status).toBe(201);
		const label = (await labelResponse.json()) as { id: string; name: string; color: string };

		const patch = await fetch(`${base}/api/threads/${encodeURIComponent(first.id)}`, {
			method: "PATCH",
			headers: writeHeaders(auth),
			body: JSON.stringify({ pinned: true, favorited: true, labels: [label.id] }),
		});
		expect(patch.status).toBe(200);
		const updated = (await patch.json()) as ThreadBody;
		expect(updated.pinnedAt).toBeGreaterThan(0);
		expect(updated.favoritedAt).toBeGreaterThan(0);
		expect(updated.labels).toEqual([label.id]);

		const threads = await listThreads(base, auth);
		expect(threads[0]?.id).toBe(first.id);
		expect(threads[1]?.id).toBe(second.id);
		expect(threads[0]?.labels).toEqual([label.id]);

		const labels = await fetch(`${base}/api/labels`, { headers: { cookie: auth.cookie } });
		expect(((await labels.json()) as { labels: unknown[] }).labels).toHaveLength(1);
	});

	it("creates labels idempotently by name and rejects invalid payloads", async () => {
		const base = await start();
		const auth = await login(base);
		const create = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ name: "bug", color: "#123456" }),
		});
		expect(create.status).toBe(201);

		const duplicate = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ name: "bug", color: "#654321" }),
		});
		expect(duplicate.status).toBe(409);
		expect(((await duplicate.json()) as { error: string }).error).toBe("label_exists");

		const badColor = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ name: "bad", color: "red" }),
		});
		expect(badColor.status).toBe(400);

		const noCsrf = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({ name: "nocsrf", color: "#000000" }),
		});
		expect(noCsrf.status).toBe(403);
	});

	it("soft deletes into trash, lists deleted threads, and restores", async () => {
		const base = await start();
		const auth = await login(base);
		const thread = await createThread(base, auth, "trash", "Trash me");

		const deleted = await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}`, {
			method: "DELETE",
			headers: writeHeaders(auth),
		});
		expect(deleted.status).toBe(200);
		expect(await listThreads(base, auth)).toEqual([]);

		const trash = await listThreads(base, auth, true);
		expect(trash).toHaveLength(1);
		expect(trash[0]?.id).toBe(thread.id);
		expect(trash[0]?.deletedAt).toBeGreaterThan(0);

		const restored = await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}/restore`, {
			method: "POST",
			headers: writeHeaders(auth),
		});
		expect(restored.status).toBe(200);
		const restoredThread = (await restored.json()) as ThreadBody;
		expect(restoredThread.deletedAt).toBeNull();
		expect((await listThreads(base, auth)).map((item) => item.id)).toEqual([thread.id]);
		expect(await listThreads(base, auth, true)).toEqual([]);
	});

	it("rejects invalid settings and unknown labels without partial writes", async () => {
		const base = await start();
		const auth = await login(base);
		const thread = await createThread(base, auth, "invalid", "Invalid");

		const empty = await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}`, {
			method: "PATCH",
			headers: writeHeaders(auth),
			body: JSON.stringify({}),
		});
		expect(empty.status).toBe(400);

		const unknownLabel = await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}`, {
			method: "PATCH",
			headers: writeHeaders(auth),
			body: JSON.stringify({ pinned: true, labels: ["label:missing"] }),
		});
		expect(unknownLabel.status).toBe(422);
		const [listed] = await listThreads(base, auth);
		expect(listed?.pinnedAt).toBeNull();
	});

	it("deletes a label and removes it from threads", async () => {
		const base = await start();
		const auth = await login(base);
		const thread = await createThread(base, auth, "label-delete", "Label delete");
		const created = await fetch(`${base}/api/labels`, {
			method: "POST",
			headers: writeHeaders(auth),
			body: JSON.stringify({ name: "temp", color: "#abcdef" }),
		});
		const label = (await created.json()) as { id: string };
		await fetch(`${base}/api/threads/${encodeURIComponent(thread.id)}`, {
			method: "PATCH",
			headers: writeHeaders(auth),
			body: JSON.stringify({ labels: [label.id] }),
		});

		const removed = await fetch(`${base}/api/labels/${encodeURIComponent(label.id)}`, {
			method: "DELETE",
			headers: writeHeaders(auth),
		});
		expect(removed.status).toBe(200);
		const [listed] = await listThreads(base, auth);
		expect(listed?.labels).toEqual([]);
		const labels = await fetch(`${base}/api/labels`, { headers: { cookie: auth.cookie } });
		expect(((await labels.json()) as { labels: unknown[] }).labels).toEqual([]);
	});
});
