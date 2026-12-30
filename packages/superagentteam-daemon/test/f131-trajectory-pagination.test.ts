import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InvocationRecord } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import type { ApiRouteContext } from "../src/api/routes/context.ts";
import { createTrajectoryRoutes } from "../src/api/routes/trajectory.ts";
import type { A2ARuntime } from "../src/app/a2a-runtime.ts";
import { type InvocationListCursor, InvocationRecordStore } from "../src/domains/invocation/records/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { decodeTrajectoryCursor, encodeTrajectoryCursor } from "../src/domains/trajectory/pagination.ts";
import { projectThreadTrajectory } from "../src/domains/trajectory/project.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorld(threadId = "t1") {
	const dir = mkdtempSync(join(tmpdir(), "f131-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f018.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, title, created_by, last_active_at, created_at, updated_at) VALUES (?, '/p', 'F131', 'u1', 1, 1, 1)",
		)
		.run(threadId);
	const threads = new ThreadStore(db.db);
	const records = new InvocationRecordStore(db.db);
	return { db, threads, records, threadId };
}

function addInvocation(
	records: InvocationRecordStore,
	threadId: string,
	index: number,
	createdAt: number,
): InvocationRecord {
	const invocationId = `inv:${threadId}:msg:${String(index).padStart(3, "0")}`;
	const created = records.create({
		invocationId,
		threadId,
		userId: "u1",
		sourceRecordId: `msg:${index}`,
		userMessageId: null,
		targetAgentIds: ["a1"],
		now: createdAt,
	});
	expect(created.outcome).toBe("created");
	return created.record;
}

function expectedOrder(records: readonly InvocationRecord[]): string[] {
	return [...records]
		.sort(
			(left, right) =>
				right.createdAt - left.createdAt ||
				(left.invocationId < right.invocationId ? 1 : left.invocationId > right.invocationId ? -1 : 0),
		)
		.map((record) => record.invocationId);
}

function fakeResponse(): { res: ServerResponse; state: { status: number; body: string } } {
	const state = { status: 0, body: "" };
	const res = {
		writeHead(status: number) {
			state.status = status;
			return res;
		},
		end(payload?: string) {
			state.body = payload ?? "";
		},
	} as unknown as ServerResponse;
	return { res, state };
}

function makeRoutes(world: ReturnType<typeof makeWorld>) {
	const runtime = {
		threads: world.threads,
		records: world.records,
		turns: { listByInvocation: () => [] },
		attempts: { listByInvocation: () => [] },
		sessions: { get: () => undefined },
		messages: { get: () => undefined },
		telemetry: { startSpan: () => undefined },
	} as unknown as A2ARuntime;
	return createTrajectoryRoutes({ runtime, dataDir: join(tmpdir(), "f131-unused") });
}

function callRoute(
	routes: ReturnType<typeof createTrajectoryRoutes>,
	path: string,
	userId = "u1",
): { status: number; body: Record<string, unknown> } {
	const url = new URL(`http://localhost${path}`);
	const { res, state } = fakeResponse();
	const request = { method: "GET" } as IncomingMessage;
	const context = { session: { userId }, origin: undefined } as unknown as ApiRouteContext;
	expect(routes.handle(request, res, url, context)).toBe(true);
	return { status: state.status, body: state.body ? (JSON.parse(state.body) as Record<string, unknown>) : {} };
}

describe("F131 trajectory cursor pagination", () => {
	it("round-trips the opaque cursor and rejects malformed values", () => {
		const cursor = { createdAt: 1_234, invocationId: "inv:thread:1:msg:2" };
		expect(decodeTrajectoryCursor(encodeTrajectoryCursor(cursor))).toEqual(cursor);
		const bad = [
			"",
			"not-a-cursor",
			Buffer.from("{}").toString("base64url"),
			Buffer.from("[]").toString("base64url"),
			Buffer.from("[1]").toString("base64url"),
			Buffer.from('[-1,"x"]').toString("base64url"),
			Buffer.from('[1.5,"x"]').toString("base64url"),
			Buffer.from('[1,""]').toString("base64url"),
			Buffer.from("[1,2]").toString("base64url"),
			"x".repeat(2_000),
		];
		for (const value of bad) expect(decodeTrajectoryCursor(value), value).toBeNull();
	});

	it("pages the real store deterministically with (created_at, invocation_id) keyset", () => {
		const world = makeWorld();
		// Ties at createdAt 200 must still page without duplicates or gaps.
		const created = [100, 200, 200, 200, 300, 400, 500].map((createdAt, index) =>
			addInvocation(world.records, world.threadId, index, createdAt),
		);
		const order = expectedOrder(created);
		expect(world.records.listByThread(world.threadId, 20).map((record) => record.invocationId)).toEqual(order);

		const seen: string[] = [];
		let before: InvocationListCursor | undefined;
		for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
			const page = world.records.listByThread(world.threadId, 2, before);
			seen.push(...page.map((record) => record.invocationId));
			if (page.length < 2) break;
			const last = page.at(-1)!;
			before = { createdAt: last.createdAt, invocationId: last.invocationId };
		}
		expect(seen).toEqual(order);
		expect(new Set(seen).size).toBe(created.length);
	});

	it("returns nextCursor across pages and reaches the oldest invocation", () => {
		const world = makeWorld();
		// 55 invocations with ties (2 per createdAt bucket).
		const created = Array.from({ length: 55 }, (_, index) =>
			addInvocation(world.records, world.threadId, index, 1_000 + Math.floor(index / 2)),
		);
		const order = expectedOrder(created);
		const routes = makeRoutes(world);

		const pages: Array<{ ids: string[]; nextCursor: string | null; truncated: boolean }> = [];
		let before: string | null = null;
		for (let guard = 0; guard < 10; guard += 1) {
			const query = new URLSearchParams({ threadId: world.threadId, limit: "20" });
			if (before) query.set("before", before);
			const result = callRoute(routes, `/api/thread-trajectory?${query.toString()}`);
			expect(result.status).toBe(200);
			const invocations = result.body.invocations as Array<{ invocationId: string }>;
			const nextCursor = (result.body.nextCursor as string | null | undefined) ?? null;
			pages.push({
				ids: invocations.map((invocation) => invocation.invocationId),
				nextCursor,
				truncated: result.body.truncated as boolean,
			});
			if (!nextCursor) break;
			before = nextCursor;
		}

		expect(pages.map((page) => page.ids.length)).toEqual([20, 20, 15]);
		expect(pages.map((page) => page.truncated)).toEqual([true, true, false]);
		expect(pages[2]?.nextCursor).toBeNull();
		expect(pages.flatMap((page) => page.ids)).toEqual(order);
	});

	it("does not flag truncated when the thread has exactly limit invocations", () => {
		const world = makeWorld();
		for (let index = 0; index < 20; index += 1) {
			addInvocation(world.records, world.threadId, index, 1_000 + index);
		}
		const routes = makeRoutes(world);
		const result = callRoute(
			routes,
			`/api/thread-trajectory?threadId=${encodeURIComponent(world.threadId)}&limit=20`,
		);
		expect(result.status).toBe(200);
		expect((result.body.invocations as unknown[]).length).toBe(20);
		expect(result.body.truncated).toBe(false);
		expect(result.body.nextCursor ?? null).toBeNull();
	});

	it("rejects invalid cursors and out-of-range limits", () => {
		const world = makeWorld();
		addInvocation(world.records, world.threadId, 1, 1_000);
		const routes = makeRoutes(world);
		const badCursor = callRoute(
			routes,
			`/api/thread-trajectory?threadId=${encodeURIComponent(world.threadId)}&before=%21%21`,
		);
		expect(badCursor.status).toBe(400);
		expect(badCursor.body.error).toBe("invalid_input");
		expect(
			callRoute(routes, `/api/thread-trajectory?threadId=${encodeURIComponent(world.threadId)}&limit=51`).status,
		).toBe(400);
		expect(
			callRoute(routes, `/api/thread-trajectory?threadId=${encodeURIComponent(world.threadId)}&limit=0`).status,
		).toBe(400);
	});

	it("keeps projectThreadTrajectory truncated semantics for legacy callers", () => {
		const record = {
			invocationId: "inv:1",
			threadId: "t1",
			userId: "u1",
			sourceRecordId: "msg:1",
			userMessageId: null,
			targetAgentIds: ["a1"],
			status: "completed",
			successfulAgentIds: ["a1"],
			usageByAgent: {},
			usageRecordedAt: null,
			retryCount: 0,
			terminalReason: null,
			createdAt: 1,
			startedAt: 1,
			endedAt: 2,
		} satisfies InvocationRecord;
		const input = {
			records: [record],
			turnsByInvocation: new Map(),
			attemptsByInvocation: new Map(),
			messagesById: new Map(),
		};
		expect(projectThreadTrajectory(input, 1).truncated).toBe(true);
		expect(projectThreadTrajectory(input, 1).nextCursor).toBeUndefined();
		const last = projectThreadTrajectory(input, 1, null);
		expect(last.truncated).toBe(false);
		expect(last.nextCursor).toBeNull();
		const more = projectThreadTrajectory(input, 1, "cursor-1");
		expect(more.truncated).toBe(true);
		expect(more.nextCursor).toBe("cursor-1");
	});
});
