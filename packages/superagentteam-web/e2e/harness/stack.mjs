#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const harnessDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(harnessDir, "../../../..");
const cli = join(repoRoot, "packages", "superagentteam-daemon", "dist", "cli.js");
const webPort = Number(process.env.SUPERAGENTTEAM_E2E_WEB_PORT ?? "3007");
const daemonPort = Number(process.env.SUPERAGENTTEAM_E2E_DAEMON_PORT ?? "3016");
const ssePort = Number(process.env.SUPERAGENTTEAM_E2E_SSE_PORT ?? "3099");
const dataDir = mkdtempSync(join(tmpdir(), "superagentteam-f064-"));
let stopping = false;
let sseServer;

function cliArgs(args) {
	return [cli, "--data-dir", dataDir, ...args];
}

function runCli(args, options = {}) {
	return execFileSync(process.execPath, cliArgs(args), {
		cwd: repoRoot,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		...options,
	});
}

function jsonCli(args) {
	return JSON.parse(runCli(["--json", ...args]));
}

function openDb() {
	return new DatabaseSync(join(dataDir, "f018.db"));
}

function insertMessage(
	db,
	{
		threadId,
		seq,
		authorKind = "user",
		authorId,
		body,
		createdAt,
		replyTo = null,
		extra = null,
		toolEvents = null,
		lifecycle = null,
		mentionsUser = false,
	},
) {
	db.prepare(
		`INSERT INTO messages (id, thread_id, seq, author_kind, author_id, body_md, reply_to, tool_events_json, lifecycle_json, extra_json, mentions_user, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
	).run(
		`msg:${threadId}:${seq}`,
		threadId,
		seq,
		authorKind,
		authorId,
		body,
		replyTo,
		toolEvents === null ? null : JSON.stringify(toolEvents),
		lifecycle === null ? null : JSON.stringify(lifecycle),
		extra === null ? null : JSON.stringify(extra),
		mentionsUser ? 1 : 0,
		createdAt,
		createdAt,
	);
}

function updateThreadActivity(db, threadId, timestamp) {
	db.prepare("UPDATE threads SET last_active_at = ?, updated_at = ? WHERE id = ?").run(timestamp, timestamp, threadId);
}

function seedMessages(threadId, createdBy, bodies) {
	const db = openDb();
	const base = Date.now() - 120_000;
	bodies.forEach((body, index) => {
		const seq = index + 1;
		const timestamp = base + seq * 1_000;
		insertMessage(db, { threadId, seq, authorId: createdBy, body, createdAt: timestamp });
	});
	updateThreadActivity(db, threadId, base + bodies.length * 1_000);
	db.close();
}

function seedReceiptThread(thread) {
	const db = openDb();
	const base = Date.now() - 120_000;
	const userMessageId = `msg:${thread.id}:1`;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "请给我一条消息回执",
		createdAt: base,
		extra: { targetAgentIds: ["f064-agent"] },
		lifecycle: {
			kind: "input",
			dispatchRefs: [
				{
					target: { kind: "agent", id: "f064-agent" },
					queueEntryId: "queue:f088:1",
					attempt: 1,
					phase: "settled",
					turnExecutionId: "turn:f088:1",
					at: base + 61_000,
				},
			],
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 2,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "收到，这是回执回复。",
		createdAt: base + 62_000,
		replyTo: userMessageId,
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:f088:1",
			turnExecutionId: "turn:f088:1",
			target: { kind: "agent", id: "f064-agent" },
			status: "completed",
			startedAt: base + 61_500,
			endedAt: base + 62_000,
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 3,
		authorId: thread.createdBy,
		body: "引用回执再试一次",
		createdAt: base + 63_000,
		replyTo: userMessageId,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 4,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "把这条消息交给同一位 agent 处理",
		createdAt: base + 64_000,
		extra: { targetAgentIds: ["f064-agent"], producerTurnExecutionId: "turn:f088:1" },
		lifecycle: {
			kind: "input",
			dispatchRefs: [
				{
					target: { kind: "agent", id: "f064-agent" },
					queueEntryId: "queue:f088:2",
					attempt: 1,
					phase: "settled",
					turnExecutionId: "turn:f088:2",
					at: base + 64_100,
				},
			],
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 5,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "收到，这是交接后的回复。",
		createdAt: base + 65_000,
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:f088:2",
			turnExecutionId: "turn:f088:2",
			target: { kind: "agent", id: "f064-agent" },
			status: "completed",
			startedAt: base + 64_500,
			endedAt: base + 65_000,
		},
	});
	updateThreadActivity(db, thread.id, base + 63_000);
	db.close();
}

function seedApprovalThread(thread) {
	const db = openDb();
	const now = Date.now();
	const triggerId = `msg:${thread.id}:1`;
	const settledCardId = `msg:${thread.id}:2`;
	const settledReceiptId = `msg:${thread.id}:3`;
	const openCardId = `msg:${thread.id}:4`;
	const rejectCardId = `msg:${thread.id}:8`;
	const schedulerCardId = `msg:${thread.id}:9`;
	const schedulerReceiptId = `msg:${thread.id}:10`;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "请审批这次发布，先看方案再决定。",
		createdAt: now - 10 * 60_000,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 2,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "审批请求：昨天的发布\n\n确认昨天构建已通过验收。\n\n批准后的影响：仅记录决定，不自动执行。",
		createdAt: now - 9 * 60_000,
		extra: { approval: { v: 1, approvalId: "appr:f090-settled" } },
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 3,
		authorKind: "system",
		authorId: "approval",
		body: "审批结果：已批准「昨天的发布」。这只是 operator 的决定，不代表动作已执行；请 requester 自行核对后执行。",
		createdAt: now - 8 * 60_000,
		extra: {
			targetAgentIds: ["f064-agent"],
			approvalDecision: {
				v: 1,
				approvalId: "appr:f090-settled",
				resolution: "accepted",
				terminalAt: now - 8 * 60_000,
				terminalBy: thread.createdBy,
			},
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 4,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "审批请求：发布 F090 到生产\n\n部署 F090 到生产环境。\n\n批准后的影响：生产环境会收到新构建，不做数据库迁移。",
		createdAt: now - 6 * 60_000,
		extra: { approval: { v: 1, approvalId: "appr:f090-open" } },
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 5,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "@operator 这条已经回复过了，用于验证已处理态。",
		createdAt: now - 5 * 60_000,
		mentionsUser: true,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 6,
		authorKind: "user",
		authorId: thread.createdBy,
		body: "收到，这条已经处理。",
		createdAt: now - 4 * 60_000,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 7,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "@operator 发布窗口选周五还是周六？我倾向周五，但回滚窗口会更短。",
		createdAt: now - 3 * 60_000,
		mentionsUser: true,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 8,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "审批请求：拒绝流程测试\n\n验证拒绝必须填写理由。\n\n批准后的影响：仅记录决定，不自动执行。",
		createdAt: now - 2 * 60_000,
		extra: { approval: { v: 1, approvalId: "appr:f090-reject" } },
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 9,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "审批请求：每日 CI 汇总\n\n每天汇总 CI 失败项。\n\n批准后的影响：将创建一个定时消息。",
		createdAt: now - 90_000,
		extra: { approval: { v: 1, approvalId: "appr:f090-scheduler" } },
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 10,
		authorKind: "system",
		authorId: "approval",
		body: "审批结果：已批准「定时任务提案：每日 CI 汇总」。决定已记录；系统将执行定时任务变更，结果会随后写入本 thread。",
		createdAt: now - 80_000,
		extra: {
			approvalDecision: {
				v: 1,
				approvalId: "appr:f090-scheduler",
				resolution: "accepted",
				terminalAt: now - 80_000,
				terminalBy: thread.createdBy,
			},
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 11,
		authorKind: "system",
		authorId: "approval",
		body: "审批执行结果：定时任务变更已完成（sched:demo）。",
		createdAt: now - 79_000,
		extra: {
			approvalMaterialization: {
				v: 1,
				approvalId: "appr:f090-scheduler",
				state: "succeeded",
				ref: "sched:demo",
				at: now - 79_000,
			},
		},
	});
	db.prepare(
		`INSERT INTO approval_requests (
			approval_id, producer_id, owner_user_id, requester_agent_id, source_thread_id, source_message_id,
			source_turn_execution_id, card_message_id, card_message_seq, request_tool_call_id, subject_ref,
			title, summary, impact, request_kind, action_kind, risk, plan_md, target_refs_json,
			resolution, closed_reason, terminal_at, terminal_by, decision_reason, decision_operation_id,
			receipt_message_id, revision, expires_at, created_at, updated_at
		) VALUES (?, 'approval.request', ?, 'f064-agent', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'action', 'write', 'medium', NULL, '[]', ?, NULL, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`,
	).run(
		"appr:f090-settled",
		thread.createdBy,
		thread.id,
		triggerId,
		settledCardId,
		2,
		"tool:f090-settled",
		"release:yesterday",
		"昨天的发布",
		"确认昨天构建已通过验收。",
		"仅记录决定，不自动执行。",
		"accepted",
		now - 8 * 60_000,
		thread.createdBy,
		settledReceiptId,
		2,
		now + 7 * 24 * 60 * 60_000,
		now - 9 * 60_000,
		now - 8 * 60_000,
	);
	db.prepare(
		`INSERT INTO approval_requests (
			approval_id, producer_id, owner_user_id, requester_agent_id, source_thread_id, source_message_id,
			source_turn_execution_id, card_message_id, card_message_seq, request_tool_call_id, subject_ref,
			title, summary, impact, request_kind, action_kind, risk, plan_md, target_refs_json,
			resolution, closed_reason, terminal_at, terminal_by, decision_reason, decision_operation_id,
			receipt_message_id, revision, expires_at, created_at, updated_at
		) VALUES (?, 'approval.request', ?, 'f064-agent', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'action', 'write', 'medium', ?, '[]', 'open', NULL, NULL, NULL, NULL, NULL, NULL, 1, ?, ?, ?)`,
	).run(
		"appr:f090-open",
		thread.createdBy,
		thread.id,
		triggerId,
		openCardId,
		4,
		"tool:f090-open",
		"release:f090",
		"发布 F090 到生产",
		"部署 F090 到生产环境。",
		"生产环境会收到新构建，不做数据库迁移。",
		"Step 1: build\nStep 2: deploy\nStep 3: verify",
		now + 7 * 24 * 60 * 60_000,
		now - 6 * 60_000,
		now - 6 * 60_000,
	);
	db.prepare(
		`INSERT INTO approval_requests (
			approval_id, producer_id, owner_user_id, requester_agent_id, source_thread_id, source_message_id,
			source_turn_execution_id, card_message_id, card_message_seq, request_tool_call_id, subject_ref,
			title, summary, impact, request_kind, action_kind, risk, plan_md, target_refs_json,
			resolution, closed_reason, terminal_at, terminal_by, decision_reason, decision_operation_id,
			receipt_message_id, revision, expires_at, created_at, updated_at
		) VALUES (?, 'approval.request', ?, 'f064-agent', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'action', 'write', 'medium', NULL, '[]', 'open', NULL, NULL, NULL, NULL, NULL, NULL, 1, ?, ?, ?)`,
	).run(
		"appr:f090-reject",
		thread.createdBy,
		thread.id,
		triggerId,
		rejectCardId,
		8,
		"tool:f090-reject",
		"release:reject",
		"拒绝流程测试",
		"验证拒绝必须填写理由。",
		"仅记录决定，不自动执行。",
		now + 7 * 24 * 60 * 60_000,
		now - 2 * 60_000,
		now - 2 * 60_000,
	);
	db.prepare(
		`INSERT INTO approval_requests (
			approval_id, producer_id, owner_user_id, requester_agent_id, source_thread_id, source_message_id,
			source_turn_execution_id, card_message_id, card_message_seq, request_tool_call_id, subject_ref,
			title, summary, impact, request_kind, action_kind, risk, plan_md, target_refs_json, proposal_json,
			resolution, closed_reason, terminal_at, terminal_by, decision_reason, decision_operation_id,
			receipt_message_id, revision, expires_at, created_at, updated_at,
			materialization_state, materialization_error, materialized_ref, materialized_at
		) VALUES (?, 'approval.request', ?, 'f064-agent', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'action', 'write', 'medium', ?, '[]', ?, 'accepted', NULL, ?, ?, NULL, NULL, ?, 2, ?, ?, ?, 'succeeded', NULL, 'sched:demo', ?)`,
	).run(
		"appr:f090-scheduler",
		thread.createdBy,
		thread.id,
		triggerId,
		schedulerCardId,
		9,
		"tool:f090-scheduler",
		"scheduler:demo",
		"定时任务提案：每日 CI 汇总",
		"每天汇总 CI 失败项。",
		"将创建一个定时消息。",
		"- action: create\n- trigger: cron `0 9 * * *` (Asia/Shanghai)",
		JSON.stringify({
			kind: "scheduler",
			action: "create",
			threadId: thread.id,
			targetAgentId: "f064-agent",
			content: "每日 CI 汇总",
			trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
			nextFires: [now + 86_400_000],
		}),
		now - 80_000,
		thread.createdBy,
		schedulerReceiptId,
		now + 7 * 24 * 60 * 60_000,
		now - 90_000,
		now - 79_000,
		now - 79_000,
	);
	db.prepare("INSERT INTO thread_participants (thread_id, agent_id, joined_at) VALUES (?, 'f064-agent', ?)").run(
		thread.id,
		now - 10 * 60_000,
	);
	updateThreadActivity(db, thread.id, now - 6 * 60_000);
	db.close();
}

function seedWorkspaceFixture(dir) {
	mkdirSync(join(dir, "docs"), { recursive: true });
	mkdirSync(join(dir, "src"), { recursive: true });
	mkdirSync(join(dir, "many"), { recursive: true });
	mkdirSync(join(dir, "node_modules"), { recursive: true });
	mkdirSync(join(dir, ".git"), { recursive: true });
	writeFileSync(join(dir, "README.md"), "# Workspace Hello\n\nMarkdown from F057 fixture.\n");
	writeFileSync(join(dir, "docs", "guide.md"), "# Guide\n\nGuide body.\n");
	writeFileSync(join(dir, "docs", "links.md"), "[Guide](guide.md)\n");
	writeFileSync(
		join(dir, "docs", "long.md"),
		`# Long\n\n${Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join("\n")}\n`,
	);
	for (let index = 1; index <= 60; index += 1) {
		writeFileSync(join(dir, "many", `file-${String(index).padStart(2, "0")}.md`), `# File ${index}\n`);
	}
	writeFileSync(join(dir, "src", "app.ts"), "export const x = 1;\nexport const y = 2;");
	writeFileSync(
		join(dir, "src", "indented.ts"),
		`export function indented() {\n    const value = "${"x".repeat(160)}";\n    return value;\n}\n`,
	);
	writeFileSync(
		join(dir, "image.png"),
		Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAB2klEQVR4nAXBIQ6AIABAUe/EBbwAzcJGZCSbRoLBSKSwEX5wJJpGNorRC3gBD8AJfG8QklEiJUpiJYtkk3hJlGTJKWmSR/JKPkmXDGJinJATasJOLBPbhJ+IE3ninGgTz8Q78U30iUFoRo3UKI3VLJpN4zVRkzWnpmkezav5NF0zCMNokAZlsIbFsBm8IRqy4TQ0w2N4DZ+hGwYxM87IGTVjZ5aZbcbPxJk8c860mWfmnflm+swgVsYVuaJW7Mqysq34lbiSV86VtvKsvCvfSl8ZhGN0SIdyWMfi2BzeER3ZcTqa43G8js/RHYPYGXfkjtqxO8vOtuN34k7eOXfazrPz7nw7fWcQntEjPcpjPYtn83hP9GTP6Wmex/N6Pk/3DCIwBmRABWxgCWwBH4iBHDgDLfAE3sAX6IFBJMaETKiETSyJLeETMZETZ6IlnsSb+BI9MYiD8UAeqAN7sBxsB/4gHuSD86AdPAfvwXfQDwZRGAuyoAq2sBS2gi/EQi6chVZ4Cm/hK/TCIC7GC3mhLuzFcrFd+It4kS/Oi3bxXLwX30W/GERlrMiKqtjKUtkqvhIruXJWWuWpvJWv0iuDuBlv5I26sTfLzXbjb+JNvjlv2s1z8958N/3mB4pGuuB9k+O5AAAAAElFTkSuQmCC",
			"base64",
		),
	);
	writeFileSync(join(dir, "big.txt"), "x".repeat(700_000));
	writeFileSync(join(dir, "node_modules", "secret.js"), "module.exports = 1;\n");
	writeFileSync(join(dir, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
}

function seedArtifactsThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 30_000;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "Artifacts fixture",
		createdAt,
		extra: {
			rich: {
				v: 1,
				blocks: [
					{
						id: "artifact-file",
						kind: "file",
						v: 1,
						fileName: "报告.pdf",
						url: "https://example.com/report.pdf",
						mimeType: "application/pdf",
						fileSize: 2048,
					},
					{
						id: "artifact-gallery",
						kind: "media_gallery",
						v: 1,
						items: [{ url: "https://example.com/pixel.png", alt: "图 A" }],
					},
					{
						id: "artifact-audio",
						kind: "audio",
						v: 1,
						url: "https://example.com/voice.mp3",
						title: "语音 A",
						mimeType: "audio/mpeg",
					},
					{
						id: "artifact-diff",
						kind: "diff",
						v: 1,
						filePath: "src/app.ts",
						diff: "@@ -1 +1 @@\n-old\n+new",
						languageHint: "ts",
					},
				],
			},
		},
	});
	updateThreadActivity(db, thread.id, createdAt);
	db.close();
}

function seedGlobalArtifactsThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 20_000;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "Global artifact source",
		createdAt,
		extra: {
			rich: {
				v: 1,
				blocks: [
					{
						id: "global-file",
						kind: "file",
						v: 1,
						fileName: "global.md",
						url: "/uploads/global.md",
						mimeType: "text/markdown",
						fileSize: 128,
					},
					{
						id: "global-diff",
						kind: "diff",
						v: 1,
						filePath: "docs/SOP.md",
						diff: "@@ -1 +1 @@\n-old\n+new",
					},
				],
			},
		},
	});
	updateThreadActivity(db, thread.id, createdAt);
	db.close();
}

function seedTrajectoryThread(thread) {
	const db = openDb();
	const t0 = Date.now() - 60_000;
	const userMessageId = `msg:${thread.id}:1`;
	const responseMessageId = `msg:${thread.id}:2`;
	const agentSessionId = `sess:${thread.id}:f064-agent:0`;
	const piSessionId = "pi-session:f059-trajectory";
	const piDir = join(dataDir, "pi-sessions");
	mkdirSync(piDir, { recursive: true });
	const piFile = join(piDir, "f059-trajectory.jsonl");
	const piLines = [
		{
			type: "message",
			timestamp: new Date(t0 + 100).toISOString(),
			message: {
				role: "system",
				timestamp: t0 + 100,
				content: "",
				sections: {
					preamble: "F082 PI_PREAMBLE",
					rules: "F082 PI_RULES",
					addendum: "SAT L0 — F082 E2E 系统提示词",
				},
				toolsAdded: [
					{
						name: "read",
						description: "Read file contents.",
						parameters: { type: "object", properties: { path: { type: "string" } } },
					},
					{
						name: "superagentteam_list_agents",
						description: "List enabled agents (v1).",
						parameters: { type: "object", properties: {} },
					},
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 500).toISOString(),
			message: {
				role: "system",
				timestamp: t0 + 500,
				content: "",
				sections: { rules: "F082 PI_RULES_V2" },
				toolsRemoved: [{ name: "superagentteam_list_agents" }],
				toolsAdded: [
					{
						name: "superagentteam_list_agents",
						description: "List enabled agents in the workspace (v2).",
						parameters: { type: "object", properties: { query: { type: "string" } } },
					},
					{
						name: "superagentteam_hold_ball",
						description: "Hold the ball with a bounded wait.",
						parameters: { type: "object", properties: { reason: { type: "string" } } },
					},
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 400).toISOString(),
			message: {
				role: "assistant",
				timestamp: t0 + 400,
				provider: "openai",
				model: "gpt-4.1-mini",
				durationMs: 120,
				usage: { input: 30, output: 10, reasoning: 4, totalTokens: 44, cost: { total: 0.0004 } },
				content: [
					{ type: "thinking", thinking: "先确认目录" },
					{ type: "text", text: "我先看下目录。" },
					{
						type: "toolCall",
						id: "call:f064-bash",
						name: "bash",
						arguments: { command: "ls /home/ming/agent/codeteam-f037" },
					},
					{
						type: "toolCall",
						id: "call:f064-bash-2",
						name: "bash",
						arguments: { command: "pwd" },
					},
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 500).toISOString(),
			message: {
				role: "toolResult",
				timestamp: t0 + 500,
				toolCallId: "call:f064-bash",
				toolName: "bash",
				content: [{ type: "text", text: "AGENTS.md\nBACKLOG.md\nREADME.md" }],
				isError: false,
				durationMs: 12,
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 550).toISOString(),
			message: {
				role: "toolResult",
				timestamp: t0 + 550,
				toolCallId: "call:f064-bash-2",
				toolName: "bash",
				content: [{ type: "text", text: "/home/ming/agent/codeteam-f037" }],
				isError: false,
				durationMs: 2,
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 600).toISOString(),
			message: {
				role: "assistant",
				timestamp: t0 + 600,
				content: [
					{ type: "text", text: "目录看完了。" },
					{
						type: "toolCall",
						id: "call:f064-post",
						name: "superagentteam_post_message",
						arguments: { target: "agentB", content: "hi" },
					},
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 700).toISOString(),
			message: {
				role: "toolResult",
				timestamp: t0 + 700,
				toolCallId: "call:f064-post",
				toolName: "superagentteam_post_message",
				content: [{ type: "text", text: "posted" }],
				isError: false,
				durationMs: 5,
			},
		},
		{
			type: "message",
			timestamp: new Date(t0 + 800).toISOString(),
			message: {
				role: "assistant",
				timestamp: t0 + 800,
				content: [{ type: "text", text: "已完成" }],
			},
		},
	];
	writeFileSync(piFile, `${piLines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "看一下这个改动",
		createdAt: t0,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 2,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "已完成",
		createdAt: t0 + 1_000,
		toolEvents: [
			{
				toolCallId: "call:f064-bash",
				name: "bash",
				status: "completed",
				at: t0 + 400,
				endedAt: t0 + 412,
				args: { command: "ls /home/ming/agent/codeteam-f037" },
				result: { content: [{ type: "text", text: "AGENTS.md\nBACKLOG.md\nREADME.md" }] },
			},
			{
				toolCallId: "call:f064-post",
				name: "superagentteam_post_message",
				status: "completed",
				at: t0 + 600,
				endedAt: t0 + 605,
				args: { target: "agentB", content: "hi" },
				result: { ok: true },
			},
			{
				toolCallId: "call:f064-bash-2",
				name: "bash",
				status: "completed",
				at: t0 + 420,
				endedAt: t0 + 422,
				args: { command: "pwd" },
				result: { content: [{ type: "text", text: "/home/ming/agent/codeteam-f037" }] },
			},
		],
	});
	db.prepare(
		`INSERT INTO agent_sessions (id, thread_id, agent_id, user_id, seq, status, pi_session_id, pi_session_file, working_directory, message_count, consecutive_resume_failures, seal_reason, created_at, updated_at, sealed_at)
		 VALUES (?, ?, 'f064-agent', ?, 0, 'active', ?, ?, ?, 590, 0, NULL, ?, ?, NULL)`,
	).run(agentSessionId, thread.id, thread.createdBy, piSessionId, piFile, repoRoot, t0, t0);
	db.prepare(
		`INSERT INTO invocation_records (invocation_id, thread_id, user_id, source_record_id, user_message_id, target_agent_ids_json, status, successful_agent_ids_json, created_at, started_at, ended_at)
		 VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?)`,
	).run(
		"inv:f064",
		thread.id,
		thread.createdBy,
		"source:f064",
		userMessageId,
		JSON.stringify(["f064-agent"]),
		JSON.stringify(["f064-agent"]),
		t0,
		t0 + 200,
		t0 + 1_000,
	);
	db.prepare(
		`INSERT INTO turn_executions (turn_execution_id, parent_invocation_id, thread_id, user_id, agent_id, execution_kind, causal_json, status, terminal_reason, started_at, ended_at)
		 VALUES (?, ?, ?, ?, 'f064-agent', 'ordinary', '{}', 'completed', 'done', ?, ?)`,
	).run("turn:f064", "inv:f064", thread.id, thread.createdBy, t0 + 300, t0 + 950);
	db.prepare(
		`INSERT INTO invocation_attempts (attempt_id, parent_invocation_id, queue_entry_id, thread_id, target_agent_id, attempt, turn_execution_id, delivery_state, provider, model, response_message_id, agent_session_id, usage_json, created_at, started_at, ended_at)
		 VALUES (?, ?, ?, ?, 'f064-agent', 1, ?, 'appended', 'openai', 'gpt-4.1-mini', ?, ?, ?, ?, ?, ?)`,
	).run(
		"attempt:f064",
		"inv:f064",
		"queue:f064",
		thread.id,
		"turn:f064",
		responseMessageId,
		agentSessionId,
		null,
		t0 + 250,
		t0 + 300,
		t0 + 950,
	);
	updateThreadActivity(db, thread.id, t0 + 1_000);
	db.close();
}

function seedInteractiveThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 20_000;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "请选择一个方案",
		createdAt,
		extra: {
			rich: {
				v: 1,
				blocks: [
					{
						id: "choose",
						kind: "interactive",
						v: 1,
						interactiveType: "select",
						title: "选一个方案",
						messageTemplate: "我选了：{selection}",
						options: [
							{ id: "a", label: "方案 A", description: "快速方案" },
							{ id: "b", label: "方案 B" },
						],
					},
				],
			},
		},
	});
	db.prepare("INSERT INTO thread_participants (thread_id, agent_id, joined_at) VALUES (?, 'f064-agent', ?)").run(
		thread.id,
		createdAt,
	);
	updateThreadActivity(db, thread.id, createdAt);
	db.close();
}

function writeFixtureAttachment(thread, fileName, bytes) {
	const attachmentId = `att_${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}`;
	const dir = join(dataDir, "attachments", createHash("sha256").update(thread.id).digest("hex").slice(0, 32));
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	writeFileSync(join(dir, `${attachmentId}.bin`), bytes, { mode: 0o600 });
	writeFileSync(
		join(dir, `${attachmentId}.json`),
		JSON.stringify({
			id: attachmentId,
			threadId: thread.id,
			ownerUserId: thread.createdBy,
			fileName,
			mimeType: "image/png",
			size: bytes.length,
			createdAt: Date.now(),
		}),
		{ mode: 0o600 },
	);
	return attachmentId;
}

const RICH_BLOCKS_POLISH_SHOTS = [
	{
		title: "设计稿 1 首页",
		png: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGNQTX5NEmIY1TCqYfhqAAB2SXMQ7mVTQgAAAABJRU5ErkJggg==",
	},
	{
		title: "设计稿 2 详情",
		png: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGMQW+xFEmIY1TCqYfhqAAB+RAMQaxPAoAAAAABJRU5ErkJggg==",
	},
	{
		title: "设计稿 3 窄屏",
		png: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4FcFDEmIY1TCqYfhqAABvEE4QA9VaIgAAAABJRU5ErkJggg==",
	},
];

function seedRichBlocksPolishThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 15_000;
	const shots = RICH_BLOCKS_POLISH_SHOTS.map((shot, index) => {
		const attachmentId = writeFixtureAttachment(thread, `shot-${index + 1}.png`, Buffer.from(shot.png, "base64"));
		const url = `/api/attachments/${encodeURIComponent(attachmentId)}?threadId=${encodeURIComponent(thread.id)}`;
		return {
			id: `shot-${index + 1}`,
			kind: "media_gallery",
			v: 1,
			title: shot.title,
			items: [{ url, alt: shot.title, caption: shot.title }],
		};
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "设计稿已完成，请 review。",
		createdAt,
		extra: {
			rich: {
				v: 1,
				blocks: [
					...shots,
					{
						id: "decide-q1",
						kind: "interactive",
						v: 1,
						interactiveType: "select",
						messageTemplate: "F022 拍板 · Q1 持久化语义：{selection}",
						description: "编辑 / 删除的变更写到哪里？重启后是否保留？",
						options: [
							{ id: "1a", label: "1A 内存语义沿用（推荐）", description: "不落盘；与既有拍板一致" },
							{ id: "1b", label: "1B JSON sidecar 自动落盘", description: "写 sidecar；面积较大" },
						],
					},
				],
			},
		},
	});
	db.prepare("INSERT INTO thread_participants (thread_id, agent_id, joined_at) VALUES (?, 'f064-agent', ?)").run(
		thread.id,
		createdAt,
	);
	updateThreadActivity(db, thread.id, createdAt);
	db.close();
}

function seedSessionThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 90_000;
	const sealedAt = createdAt + 5_000;
	db.prepare(
		`INSERT INTO agent_sessions (id, thread_id, agent_id, user_id, seq, status, working_directory, message_count, seal_reason, created_at, updated_at, sealed_at)
		 VALUES ('sess:f064', ?, 'f064-agent', ?, 0, 'sealed', ?, 2, 'manual', ?, ?, ?)`,
	).run(thread.id, thread.createdBy, repoRoot, createdAt, sealedAt, sealedAt);
	const digest = {
		v: 1,
		sessionId: "sess:f064",
		threadId: thread.id,
		agentId: "f064-agent",
		seq: 0,
		createdAt,
		sealedAt,
		sealReason: "manual",
		window: { fromSeq: 1, toSeq: 2, messageCount: 2, truncated: false },
		senders: { user: 1, agents: { "f064-agent": 1 }, system: 0 },
		tools: [{ name: "superagentteam_post_message", count: 1 }],
		errors: { count: 0, samples: [] },
		firstUserMessage: "hello",
		lastUserMessage: "hello",
		lastAgentMessage: "done",
		recent: [
			{ role: "user", label: "operator", content: "hello", at: createdAt },
			{ role: "agent", label: "f064-agent", content: "done", at: sealedAt },
		],
	};
	const transcript = [
		{ seq: 1, at: createdAt, from: { kind: "user", id: "operator" }, content: "hello" },
		{ seq: 2, at: sealedAt, from: { kind: "agent", id: "f064-agent" }, content: "done" },
	];
	db.prepare(
		`INSERT INTO session_artifacts (session_id, thread_id, agent_id, seq, sealed_at, seal_reason, from_seq, to_seq, message_count, transcript_bytes, digest_json, transcript_json, created_at)
		 VALUES ('sess:f064', ?, 'f064-agent', 0, ?, 'manual', 1, 2, 2, 2048, ?, ?, ?)`,
	).run(thread.id, sealedAt, JSON.stringify(digest), JSON.stringify(transcript), sealedAt);
	updateThreadActivity(db, thread.id, sealedAt);
	db.close();
}

function seedQueueThread(thread) {
	const db = openDb();
	const createdAt = Date.now() - 15_000;
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "排队消息",
		createdAt,
	});
	updateThreadActivity(db, thread.id, createdAt);
	db.close();
}

function seedHoldMessageThread(thread) {
	const db = openDb();
	const now = Date.now();
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorKind: "system",
		authorId: "hold-ball",
		body: "等待中：Hub 验证 timer\n条件：timer（hub-test / manual）\n之后：看到唤醒后回复 HOLD_WAKE_OK",
		createdAt: now - 60_000,
		extra: {
			hold: {
				holdId: "hold:f087-timer",
				kind: "waiting",
				mode: "timer",
				status: "active",
				agentId: "a2a-agent-a",
				reason: "Hub 验证 timer",
				nextStep: "看到唤醒后回复 HOLD_WAKE_OK",
				waitFor: { subject: "hub-test", expectedSignal: "manual" },
				wakeAt: now + 5 * 60_000,
				deadlineAt: now + 30 * 60_000,
				cancelable: true,
			},
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 2,
		authorKind: "system",
		authorId: "hold-ball",
		body: "等待中：跑一次本地构建检查\n命令：node -e console.log('HOLD_CMD_OK')\n之后：读取输出后继续",
		createdAt: now - 30_000,
		extra: {
			hold: {
				holdId: "hold:f087-command",
				kind: "waiting",
				mode: "command",
				status: "active",
				agentId: "a2a-agent-a",
				reason: "跑一次本地构建检查",
				nextStep: "读取输出后继续",
				commandJobId: "command:f087",
				command: {
					argv: ["node", "-e", "console.log('HOLD_CMD_OK')"],
					cwd: "/home/ming/agent/project",
					timeoutMs: 10_000,
					status: "running",
				},
				wakeAt: now + 10 * 60_000,
				deadlineAt: now + 20 * 60_000,
				cancelable: true,
			},
		},
	});
	updateThreadActivity(db, thread.id, now - 30_000);
	db.close();
}

function seedAttachmentThread(thread) {
	const db = openDb();
	const bytes = Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAB2klEQVR4nAXBIQ6AIABAUe/EBbwAzcJGZCSbRoLBSKSwEX5wJJpGNorRC3gBD8AJfG8QklEiJUpiJYtkk3hJlGTJKWmSR/JKPkmXDGJinJATasJOLBPbhJ+IE3ninGgTz8Q78U30iUFoRo3UKI3VLJpN4zVRkzWnpmkezav5NF0zCMNokAZlsIbFsBm8IRqy4TQ0w2N4DZ+hGwYxM87IGTVjZ5aZbcbPxJk8c860mWfmnflm+swgVsYVuaJW7Mqysq34lbiSV86VtvKsvCvfSl8ZhGN0SIdyWMfi2BzeER3ZcTqa43G8js/RHYPYGXfkjtqxO8vOtuN34k7eOXfazrPz7nw7fWcQntEjPcpjPYtn83hP9GTP6Wmex/N6Pk/3DCIwBmRABWxgCWwBH4iBHDgDLfAE3sAX6IFBJMaETKiETSyJLeETMZETZ6IlnsSb+BI9MYiD8UAeqAN7sBxsB/4gHuSD86AdPAfvwXfQDwZRGAuyoAq2sBS2gi/EQi6chVZ4Cm/hK/TCIC7GC3mhLuzFcrFd+It4kS/Oi3bxXLwX30W/GERlrMiKqtjKUtkqvhIruXJWWuWpvJWv0iuDuBlv5I26sTfLzXbjb+JNvjlv2s1z8958N/3mB4pGuuB9k+O5AAAAAElFTkSuQmCC",
		"base64",
	);
	const attachmentId = `att_${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}`;
	const dir = join(dataDir, "attachments", createHash("sha256").update(thread.id).digest("hex").slice(0, 32));
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	writeFileSync(join(dir, `${attachmentId}.bin`), bytes, { mode: 0o600 });
	writeFileSync(
		join(dir, `${attachmentId}.json`),
		JSON.stringify({
			id: attachmentId,
			threadId: thread.id,
			ownerUserId: thread.createdBy,
			fileName: "fixture.png",
			mimeType: "image/png",
			size: bytes.length,
			createdAt: Date.now(),
		}),
		{ mode: 0o600 },
	);
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "看看这张图",
		createdAt: Date.now() - 10_000,
		extra: {
			attachments: [{ id: attachmentId, fileName: "fixture.png", mimeType: "image/png", size: bytes.length }],
		},
	});
	updateThreadActivity(db, thread.id, Date.now());
	db.close();
}

function seedLiveThread(thread) {
	const db = openDb();
	const base = Date.now() - 120_000;
	for (let index = 1; index <= 30; index += 1) {
		const number = String(index).padStart(2, "0");
		insertMessage(db, {
			threadId: thread.id,
			seq: index,
			authorId: thread.createdBy,
			body: `F060 history sentinel ${number}`,
			createdAt: base + index * 1_000,
		});
	}
	const startedAt = base + 31_000;
	insertMessage(db, {
		threadId: thread.id,
		seq: 31,
		authorKind: "agent",
		authorId: "f064-agent",
		body: "",
		createdAt: startedAt,
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:f064-live",
			turnExecutionId: "turn:f064-live",
			target: { kind: "agent", id: "f064-agent" },
			status: "processing",
			startedAt,
		},
	});
	updateThreadActivity(db, thread.id, startedAt);
	db.close();
}

function seedA2AThread(thread, sourceThread) {
	const db = openDb();
	const base = Date.now() - 40_000;
	const id = (seq) => `msg:${thread.id}:${seq}`;
	const sourceId = `msg:${sourceThread.id}:1`;
	insertMessage(db, {
		threadId: sourceThread.id,
		seq: 1,
		authorId: sourceThread.createdBy,
		body: "A2A source thread: cross-post 从这里发出。",
		createdAt: base - 5_000,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 1,
		authorId: thread.createdBy,
		body: "跑一遍 A2A 矩阵：post_message / cross_post_message / multi_mention / thread_context。",
		createdAt: base,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 2,
		authorKind: "agent",
		authorId: "a2a-agent-a",
		body: "POST_FROM_A：我已把进度同步给 B。",
		createdAt: base + 1_000,
		lifecycle: {
			kind: "input",
			dispatchRefs: [
				{
					target: { kind: "agent", id: "a2a-agent-b" },
					phase: "settled",
					attempt: 1,
					queueEntryId: "queue:a2a:post",
					responseMessageId: id(3),
					turnExecutionId: "turn:a2a:b",
				},
			],
		},
		extra: { targetAgentIds: ["a2a-agent-b"] },
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 3,
		authorKind: "agent",
		authorId: "a2a-agent-b",
		body: "B_REPLY：收到 post_message，开始处理。",
		createdAt: base + 2_000,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 4,
		authorKind: "agent",
		authorId: "a2a-agent-a",
		body: "CROSS_FROM_SOURCE：跨 thread 同步给 C。",
		createdAt: base + 3_000,
		lifecycle: {
			kind: "input",
			dispatchRefs: [
				{
					target: { kind: "agent", id: "a2a-agent-c" },
					phase: "settled",
					attempt: 1,
					queueEntryId: "queue:a2a:cross",
					responseMessageId: id(5),
					turnExecutionId: "turn:a2a:c",
				},
			],
		},
		extra: {
			crossPost: { sourceThreadId: sourceThread.id, sourceTriggerMessageId: sourceId },
			targetAgentIds: ["a2a-agent-c"],
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 5,
		authorKind: "agent",
		authorId: "a2a-agent-c",
		body: "C_REPLY：跨 thread 消息已收到。",
		createdAt: base + 4_000,
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 6,
		authorKind: "system",
		authorId: "multi_mention",
		body: [
			"Question: 请给出两个独立方案",
			"",
			"- a2a-agent-b [received]: 方案 B：先做控制面。",
			"- a2a-agent-c [received]: 方案 C：先做 UI。",
		].join("\n"),
		createdAt: base + 5_000,
		extra: {
			multiMention: {
				requestId: "mm:a2a",
				status: "done",
				callbackTo: "a2a-agent-a",
				targetAgentIds: ["a2a-agent-b", "a2a-agent-c"],
				responses: [
					{
						targetAgentId: "a2a-agent-b",
						status: "received",
						responseState: "terminal",
						responseMessageId: id(3),
						reason: null,
					},
					{
						targetAgentId: "a2a-agent-c",
						status: "received",
						responseState: "terminal",
						responseMessageId: id(5),
						reason: null,
					},
				],
				allFailed: false,
			},
		},
	});
	insertMessage(db, {
		threadId: thread.id,
		seq: 7,
		authorKind: "agent",
		authorId: "a2a-agent-a",
		body: "A2A_MATRIX_DONE：四条工具调用已完成。",
		createdAt: base + 6_000,
		toolEvents: [
			{
				toolCallId: "tool:a2a:ctx",
				name: "superagentteam_thread_context",
				status: "completed",
				at: base + 500,
				endedAt: base + 520,
			},
			{
				toolCallId: "tool:a2a:post",
				name: "superagentteam_post_message",
				status: "completed",
				at: base + 1_000,
				endedAt: base + 1_020,
			},
			{
				toolCallId: "tool:a2a:cross",
				name: "superagentteam_cross_post_message",
				status: "completed",
				at: base + 3_000,
				endedAt: base + 3_020,
			},
			{
				toolCallId: "tool:a2a:mm",
				name: "superagentteam_multi_mention",
				status: "completed",
				at: base + 5_000,
				endedAt: base + 5_020,
			},
		],
	});
	for (const agentId of ["a2a-agent-a", "a2a-agent-b", "a2a-agent-c"]) {
		db.prepare("INSERT OR IGNORE INTO thread_participants (thread_id, agent_id, joined_at) VALUES (?, ?, ?)").run(
			thread.id,
			agentId,
			base,
		);
	}
	updateThreadActivity(db, thread.id, base + 6_000);
	db.close();
}

function startMockEventServer() {
	sseServer = createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");
		if (url.pathname !== "/events") {
			response.writeHead(404);
			response.end();
			return;
		}
		const threadId = url.searchParams.get("threadId") ?? "";
		response.writeHead(200, {
			"content-type": "text/event-stream; charset=utf-8",
			"cache-control": "no-cache, no-transform",
			connection: "keep-alive",
			"access-control-allow-origin": "*",
		});
		const send = (eventName, data) => {
			response.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
		};
		send("ready", { threadId });
		let seq = 0;
		const timer = setInterval(() => {
			seq += 1;
			send("stream", {
				threadId,
				event: {
					type: "text",
					seq,
					agentId: "f064-agent",
					turnExecutionId: "turn:f064-live",
					timestamp: Date.now(),
					content: `token-${String(seq).padStart(2, "0")} `,
				},
			});
			if (seq >= 40) {
				clearInterval(timer);
				send("change", { threadId, topics: ["live"], at: Date.now() });
				setTimeout(() => response.end(), 100);
			}
		}, 50);
		request.on("close", () => clearInterval(timer));
	});
	sseServer.listen(ssePort, "127.0.0.1");
}

async function waitFor(url, label, timeoutMs = 60_000) {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// Stack is still starting.
		}
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
	}
	throw new Error(`${label} did not become ready: ${url}`);
}

function stopSync() {
	if (stopping) return;
	stopping = true;
	try {
		execFileSync(process.execPath, cliArgs(["runtime", "end"]), {
			cwd: repoRoot,
			stdio: "ignore",
		});
	} catch {
		// The stack may not have started.
	}
	try {
		rmSync(dataDir, { recursive: true, force: true });
	} catch {
		// Best-effort cleanup.
	}
	try {
		sseServer?.close();
	} catch {
		// Best-effort cleanup.
	}
}

async function main() {
	writeFileSync(
		join(dataDir, "accounts.json"),
		`${JSON.stringify(
			[
				{
					ref: "f064-fixture",
					provider: "openai",
					apiKeyRef: "F064_FAKE_KEY",
					models: ["gpt-4.1-mini"],
					displayName: "F064 Fixture Account",
				},
			],
			null,
			2,
		)}\n`,
	);
	writeFileSync(
		join(dataDir, "agent-catalog.json"),
		`${JSON.stringify(
			{
				version: 1,
				agents: [
					{
						id: "f064-agent",
						mentionPatterns: ["@f064"],
						displayName: "F064 Agent",
						contextWindow: 128_000,
						roleId: "worker",
						roleDescription: "F064 browser E2E fixture agent",
						restrictions: [],
						strengths: [],
						accountRef: "f064-fixture",
						defaultModel: "gpt-4.1-mini",
						sessionChain: true,
						enabled: true,
					},
					{
						id: "f092-architect",
						mentionPatterns: ["@f092-arch"],
						displayName: "F092 主架构师",
						contextWindow: 128_000,
						roleId: "architect",
						sopDefinitionId: "development",
						roleDescription: "F092 browser E2E SOP architect",
						restrictions: [],
						strengths: [],
						accountRef: "f064-fixture",
						defaultModel: "gpt-4.1-mini",
						sessionChain: true,
						enabled: true,
					},
					...["a", "b", "c"].map((suffix) => ({
						id: `a2a-agent-${suffix}`,
						mentionPatterns: [`@a2a-${suffix}`],
						displayName: `A2A Agent ${suffix.toUpperCase()}`,
						contextWindow: 128_000,
						roleId: "worker",
						roleDescription: "F037 A2A browser E2E fixture agent",
						restrictions: [],
						strengths: [],
						accountRef: "f064-fixture",
						defaultModel: "gpt-4.1-mini",
						sessionChain: true,
						enabled: true,
					})),
				],
			},
			null,
			2,
		)}\n`,
	);
	runCli(["auth", "init"]);
	const markdownThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F052 Markdown E2E"]);
	const cacheThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F062 Cache E2E"]);
	seedMessages(markdownThread.id, markdownThread.createdBy, [
		[
			"# F052 Markdown",
			"",
			"Rendering check for **GFM** and `inline code`.",
			"",
			"| Name | Value |",
			"| --- | --- |",
			"| Alpha | 1 |",
			"| Beta | 2 |",
			"",
			"```ts",
			"const answer = 42;",
			"```",
			"",
			"- [x] task done",
			"- [ ] task open",
			"",
			"Hello @f064",
		].join("\n"),
	]);
	seedMessages(
		cacheThread.id,
		cacheThread.createdBy,
		Array.from({ length: 30 }, (_, index) => {
			const number = String(index + 1).padStart(2, "0");
			return `F062 cache sentinel ${number}\n\nParagraph ${number} for the scroll and IndexedDB snapshot checks.`;
		}),
	);
	const workspaceDir = join(dataDir, "workspace-fixture");
	seedWorkspaceFixture(workspaceDir);
	const workspaceThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		workspaceDir,
		"--title",
		"F057 Workspace E2E",
	]);
	seedMessages(workspaceThread.id, workspaceThread.createdBy, [
		"Workspace fixture thread",
		"打开 `README.md:1` 看看",
		"再打开 `docs/guide.md:1` 看看",
	]);
	const artifactsThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F058 Artifacts E2E"]);
	seedArtifactsThread(artifactsThread);
	const globalArtifactsThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F083 Global Artifacts E2E",
	]);
	seedGlobalArtifactsThread(globalArtifactsThread);
	const trajectoryThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F059 Trajectory E2E"]);
	seedTrajectoryThread(trajectoryThread);
	const interactiveThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F056 Interactive E2E",
	]);
	seedInteractiveThread(interactiveThread);
	const richBlocksThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"Rich Blocks Polish E2E",
	]);
	seedRichBlocksPolishThread(richBlocksThread);
	const sessionThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F054 Sessions E2E"]);
	seedSessionThread(sessionThread);
	const queueThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F053 Queue Steer E2E"]);
	seedQueueThread(queueThread);
	const holdMessageThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F087 Hold Message E2E",
	]);
	seedHoldMessageThread(holdMessageThread);
	const tasksThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F095 Tasks E2E"]);
	seedMessages(
		tasksThread.id,
		tasksThread.createdBy,
		Array.from({ length: 40 }, (_, index) => (index === 0 ? "F095 来源消息" : `填充消息 ${index}`)),
	);
	const composerThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F079 Composer E2E"]);
	seedAttachmentThread(composerThread);
	const actionsThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F080 Message Actions E2E",
	]);
	seedMessages(actionsThread.id, actionsThread.createdBy, ["第一条消息", "第二条消息", "第三条消息"]);
	const receiptThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F088 Message Receipts E2E",
	]);
	seedReceiptThread(receiptThread);
	const approvalThread = jsonCli([
		"thread",
		"create",
		"--project-path",
		repoRoot,
		"--title",
		"F090 Approval Needs Me E2E",
	]);
	seedApprovalThread(approvalThread);
	const liveThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F060 Live Stream E2E"]);
	seedLiveThread(liveThread);
	const a2aSourceThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F037 A2A Source E2E"]);
	const a2aThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F037 A2A Matrix E2E"]);
	seedA2AThread(a2aThread, a2aSourceThread);
	const historyThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F085 History E2E"]);
	seedMessages(
		historyThread.id,
		historyThread.createdBy,
		Array.from({ length: 60 }, (_, index) => {
			const number = String(index + 1).padStart(2, "0");
			return `F085 history ${number}\n\nScroll-up history fixture ${number}.`;
		}),
	);
	startMockEventServer();

	const env = {
		...process.env,
		F064_FAKE_KEY: "f064-fixture-key",
		SUPERAGENTTEAM_WEB_MODE: "preview",
		SUPERAGENTTEAM_DEV_AUTO_LOGIN: "1",
	};
	runCli(
		["runtime", "start", "--worktree", repoRoot, "--web-port", String(webPort), "--daemon-port", String(daemonPort)],
		{ env },
	);
	await waitFor(`http://127.0.0.1:${webPort}/`, "web");
	await waitFor(`http://127.0.0.1:${webPort}/api/session`, "session");
	process.stdout.write(
		`${JSON.stringify({
			ready: true,
			dataDir,
			web: `http://localhost:${webPort}`,
			daemon: `http://127.0.0.1:${daemonPort}`,
			sse: `http://127.0.0.1:${ssePort}`,
			worktree: repoRoot,
		})}\n`,
	);
	process.on("SIGTERM", () => {
		stopSync();
		process.exit(0);
	});
	process.on("SIGINT", () => {
		stopSync();
		process.exit(0);
	});
	process.on("exit", stopSync);
	setInterval(() => {}, 60_000);
	await new Promise(() => {});
}

main().catch((error) => {
	process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
	stopSync();
	process.exit(1);
});
