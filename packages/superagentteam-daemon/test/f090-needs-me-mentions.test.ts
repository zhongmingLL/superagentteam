import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildRegistry } from "../src/domains/agents/registry.ts";
import { MentionService } from "../src/domains/mentions/service.ts";
import { MentionStore } from "../src/domains/mentions/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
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

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f090-mentions-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const store = new MentionStore(fd.db);
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	let now = 1_000;
	const service = new MentionService({
		store,
		threads,
		registry,
		clock: () => now,
	});
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", title: "Thread One", now });
	threads.addParticipant("t1", "a1", now);
	return {
		fd,
		threads,
		messages,
		service,
		appendMention: (content: string) => {
			now += 1;
			return messages.append({
				id: `msg:agent:${now}`,
				threadId: "t1",
				from: { kind: "agent", agentId: "a1" },
				content,
				mentionsUser: true,
				now,
			});
		},
		appendOperatorReply: (content: string) => {
			now += 1;
			return messages.append({
				id: `msg:operator:${now}`,
				threadId: "t1",
				from: { kind: "user", userId: "u1" },
				content,
				now,
			});
		},
		now: () => now,
	};
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F090 v2 mention projection", () => {
	it("projects an explicit @operator mention until the operator replies", () => {
		const world = makeWorld();
		const mention = world.appendMention("@operator 这个迁移窗口选周五还是周六？");

		const list = world.service.listNeedsMe("u1");
		expect(list.items).toHaveLength(1);
		expect(list.items[0]!.kind).toBe("mention");
		expect(list.items[0]!.state).toBe("open");
		expect(list.items[0]!.unread).toBe(true);
		expect(list.items[0]!.excerpt).toContain("迁移窗口");
		expect(list.counts).toEqual({ open: 1, unread: 1, settled: 0 });

		world.service.markSeen("u1", mention.id);
		expect(world.service.listNeedsMe("u1").counts.unread).toBe(0);

		const reply = world.appendOperatorReply("周五晚，留足回滚窗口。");
		const settled = world.service.listNeedsMe("u1", { includeSettled: true });
		expect(settled.counts).toEqual({ open: 0, unread: 0, settled: 1 });
		expect(settled.items[0]!.state).toBe("replied");
		expect(settled.items[0]!.replyMessageId).toBe(reply.id);
	});

	it("does not project ordinary messages or another user's thread", () => {
		const world = makeWorld();
		world.messages.append({
			id: "msg:ordinary",
			threadId: "t1",
			from: { kind: "agent", agentId: "a1" },
			content: "ordinary status update",
			now: world.now() + 1,
		});
		const other = makeWorld();
		other.threads.create({ id: "t2", projectPath: "/p2", createdBy: "u2", title: "Other", now: other.now() });
		other.threads.addParticipant("t2", "a1", other.now());
		other.messages.append({
			id: "msg:other",
			threadId: "t2",
			from: { kind: "agent", agentId: "a1" },
			content: "@operator 别人的 thread",
			mentionsUser: true,
			now: other.now() + 1,
		});

		expect(world.service.listNeedsMe("u1").items).toHaveLength(0);
		expect(other.service.listNeedsMe("u1").items).toHaveLength(0);
	});
});
