import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	MentionListResponse,
	NeedsMeSummaryResponse,
} from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { ApprovalError } from "../src/domains/approvals/errors.ts";
import { buildSchedulerProposalApproval } from "../src/domains/scheduler/proposal.ts";
import { buildThreadProposalApproval } from "../src/domains/threads/proposal.ts";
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
		roleDescription: "F090 approval API",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F090 approval API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let base: string;
	let auth: { cookie: string; csrfToken: string; userId: string };
	let threadId: string;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "f090-approval-api-"));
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
			runningRevision: "f090-approval-api",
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
		auth = { cookie, csrfToken: session.csrfToken, userId: session.userId };
		threadId = "thread-f090";
		daemon.a2aControlPlane!.runtime.threads.create({
			id: threadId,
			projectPath: projectDir,
			createdBy: auth.userId,
			title: "F090 approval thread",
			now: Date.now(),
		});
		daemon.a2aControlPlane!.runtime.threads.addParticipant(threadId, "a1", Date.now());
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	function headers(csrf = true): Record<string, string> {
		return {
			cookie: auth.cookie,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
			...(csrf ? { "x-csrf-token": auth.csrfToken } : {}),
		};
	}

	function createApproval(subjectRef = "deploy:prod", title = "Deploy F090") {
		return daemon!.a2aControlPlane!.runtime.approvals.request(
			{
				subjectRef,
				title,
				summary: "Deploy the approved build.",
				impact: "Production receives the build; no migration.",
				requestKind: "action",
				actionKind: "write",
			},
			{
				userId: auth.userId,
				agentId: "a1",
				threadId,
				turnExecutionId: "turn:api",
				toolCallId: `call:${subjectRef}:${title}`,
				triggerMessageId: null,
			},
		);
	}

	it("lists Needs Me, marks seen, decides, and returns an exact-return navigation", async () => {
		const created = createApproval();
		const list = await fetch(`${base}/api/needs-me`, { headers: headers(false) });
		expect(list.status).toBe(200);
		const body = (await list.json()) as {
			items: Array<{ approvalId: string; unread: boolean; navigation: { messageId: string } }>;
			counts: { open: number; unread: number };
		};
		expect(body.counts).toMatchObject({ open: 1, unread: 1 });
		expect(body.items[0]!.approvalId).toBe(created.approval.approval_id);
		expect(body.items[0]!.navigation.messageId).toBe(created.approval.card_message_id);

		const summary = await fetch(`${base}/api/needs-me/summary`, { headers: headers(false) });
		expect(await summary.json()).toMatchObject({ open: 1, unread: 1 });

		const seen = await fetch(`${base}/api/needs-me/${encodeURIComponent(created.approval.approval_id)}/seen`, {
			method: "POST",
			headers: headers(),
		});
		expect(seen.status).toBe(200);

		const decision = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({
					decision: "accepted",
					expectedRevision: created.approval.revision,
					operationId: "op-api-1",
				}),
			},
		);
		expect(decision.status).toBe(200);
		const decided = (await decision.json()) as {
			approval: { resolution: string; unread: boolean };
			receiptMessageId: string;
			wake: { state: string };
		};
		expect(decided.approval.resolution).toBe("accepted");
		expect(decided.wake.state).toBe("enqueued");

		const notify = await fetch(`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/notify`, {
			method: "POST",
			headers: headers(),
			body: "{}",
		});
		expect(notify.status).toBe(200);
		expect(((await notify.json()) as { wake: { state: string } }).wake.state).toBe("enqueued");

		const threadApprovals = await fetch(
			`${base}/api/approvals?threadId=${encodeURIComponent(threadId)}&includeSettled=1`,
			{ headers: headers(false) },
		);
		expect(threadApprovals.status).toBe(200);
		const threadBody = (await threadApprovals.json()) as { approvals: Array<{ resolution: string }> };
		expect(threadBody.approvals[0]!.resolution).toBe("accepted");

		const detail = await fetch(`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}`, {
			headers: headers(false),
		});
		expect(detail.status).toBe(200);
		const detailBody = (await detail.json()) as {
			approval: { navigation: { threadId: string; messageId: string }; receiptMessageId: string };
		};
		expect(detailBody.approval.navigation.threadId).toBe(threadId);
		expect(detailBody.approval.receiptMessageId).toBe(decided.receiptMessageId);
	});

	it("rejects agent identity headers and missing CSRF", async () => {
		const created = createApproval();
		const withInvocation = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: { ...headers(), "x-invocation-id": "turn:fake" },
				body: JSON.stringify({ decision: "accepted", expectedRevision: 1, operationId: "op" }),
			},
		);
		expect(withInvocation.status).toBe(403);

		const noCsrf = await fetch(`${base}/api/needs-me/${encodeURIComponent(created.approval.approval_id)}/seen`, {
			method: "POST",
			headers: headers(false),
		});
		expect(noCsrf.status).toBe(403);
	});

	it("returns typed errors for stale revisions and missing reject reasons", async () => {
		const created = createApproval();
		const reject = await fetch(`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`, {
			method: "POST",
			headers: headers(),
			body: JSON.stringify({
				decision: "rejected",
				expectedRevision: created.approval.revision,
				operationId: "op-reject",
			}),
		});
		expect(reject.status).toBe(422);

		const stale = await fetch(`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`, {
			method: "POST",
			headers: headers(),
			body: JSON.stringify({
				decision: "accepted",
				expectedRevision: created.approval.revision + 1,
				operationId: "op-stale",
			}),
		});
		expect(stale.status).toBe(409);
	});

	it("returns 500 instead of an empty list when the approval source fails unexpectedly", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const spy = vi.spyOn(runtime.approvals, "listNeedsMe").mockImplementation(() => {
			throw new Error("approval_store_unavailable");
		});
		const response = await fetch(`${base}/api/needs-me`, { headers: headers(false) });
		expect(response.status).toBe(500);
		const body = (await response.json()) as { error: string };
		expect(body.error).toBe("approval_internal_error");
		spy.mockRestore();
	});

	it("returns 500 for an unexpected decision error", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const created = createApproval("release:unexpected", "Unexpected decision error");
		const spy = vi.spyOn(runtime.approvals, "decide").mockImplementation(() => {
			throw new Error("unexpected decision failure");
		});
		const response = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({
					decision: "accepted",
					expectedRevision: created.approval.revision,
					operationId: "op-unexpected",
				}),
			},
		);
		expect(response.status).toBe(500);
		const body = (await response.json()) as { error: string };
		expect(body.error).toBe("approval_internal_error");
		spy.mockRestore();
	});

	it("keeps 503 for a typed source-unavailable error", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const spy = vi.spyOn(runtime.approvals, "listNeedsMe").mockImplementation(() => {
			throw new ApprovalError("approval_source_unavailable", "approval source is unavailable", 503);
		});
		const response = await fetch(`${base}/api/needs-me`, { headers: headers(false) });
		expect(response.status).toBe(503);
		const body = (await response.json()) as { error: string };
		expect(body.error).toBe("approval_source_unavailable");
		spy.mockRestore();
	});

	it("projects explicit @operator mentions, marks them seen, and settles them on reply", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const mention = runtime.messages.append({
			id: "msg:mention:1",
			threadId,
			from: { kind: "agent", agentId: "a1" },
			content: "@operator 这个迁移窗口选周五还是周六？",
			mentionsUser: true,
			now: Date.now(),
		});

		const listResponse = await fetch(`${base}/api/needs-me/mentions`, { headers: headers(false) });
		expect(listResponse.status).toBe(200);
		const list = (await listResponse.json()) as MentionListResponse;
		expect(list.items).toHaveLength(1);
		expect(list.items[0]!.state).toBe("open");
		expect(list.items[0]!.unread).toBe(true);
		expect(list.counts).toEqual({ open: 1, unread: 1, settled: 0 });

		const summaryResponse = await fetch(`${base}/api/needs-me/summary`, { headers: headers(false) });
		const summary = (await summaryResponse.json()) as NeedsMeSummaryResponse;
		expect(summary.mentions).toEqual({ open: 1, unread: 1, settled: 0 });

		const seen = await fetch(`${base}/api/needs-me/mentions/${encodeURIComponent(mention.id)}/seen`, {
			method: "POST",
			headers: headers(),
		});
		expect(seen.status).toBe(200);
		const afterSeen = (await (
			await fetch(`${base}/api/needs-me/mentions`, { headers: headers(false) })
		).json()) as MentionListResponse;
		expect(afterSeen.counts.unread).toBe(0);

		const reply = runtime.messages.append({
			id: "msg:mention:reply",
			threadId,
			from: { kind: "user", userId: auth.userId },
			content: "周五晚，留足回滚窗口。",
			now: Date.now() + 1,
		});
		const settled = (await (
			await fetch(`${base}/api/needs-me/mentions?includeSettled=1`, { headers: headers(false) })
		).json()) as MentionListResponse;
		expect(settled.counts).toEqual({ open: 0, unread: 0, settled: 1 });
		expect(settled.items[0]!.state).toBe("replied");
		expect(settled.items[0]!.replyMessageId).toBe(reply.id);
	});

	it("materializes an accepted scheduler proposal through the API", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const draft = buildSchedulerProposalApproval(
			{
				action: "create",
				rationale: "daily CI digest",
				content: "CI digest: check the latest failures.",
				trigger: { kind: "once", fireAt: Date.now() + 60_000 },
			},
			{ threadId, userId: auth.userId, callerAgentId: "a1" },
			{ store: runtime.schedulerStore, threads: runtime.threads, registry: runtime.registry },
			Date.now(),
		);
		const created = runtime.approvals.request(draft.input, {
			userId: auth.userId,
			agentId: "a1",
			threadId,
			turnExecutionId: "turn:scheduler-api",
			toolCallId: "call:scheduler-api",
			triggerMessageId: null,
		});
		const decision = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({
					decision: "accepted",
					expectedRevision: created.approval.revision,
					operationId: "op-api-scheduler",
				}),
			},
		);
		expect(decision.status).toBe(200);
		const decided = (await decision.json()) as {
			approval: { materialization?: { state: string; ref?: string } };
		};
		expect(decided.approval.materialization?.state).toBe("succeeded");
		expect(decided.approval.materialization?.ref).toMatch(/^sched:/u);

		const retry = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/materialize`,
			{ method: "POST", headers: headers() },
		);
		expect(retry.status).toBe(200);
		const retried = (await retry.json()) as { approval: { materialization?: { state: string } } };
		expect(retried.approval.materialization?.state).toBe("succeeded");
	});

	it("supports thread overrides and revision requests through the approval API", async () => {
		const runtime = daemon!.a2aControlPlane!.runtime;
		const draft = buildThreadProposalApproval(
			{
				title: "API thread",
				why: "Needs its own context",
				projectPath: projectDir,
				preferredAgents: ["a1"],
			},
			{ threadId, userId: auth.userId, callerAgentId: "a1" },
			{ threads: runtime.threads, registry: runtime.registry },
		);
		const created = runtime.approvals.request(draft.input, {
			userId: auth.userId,
			agentId: "a1",
			threadId,
			turnExecutionId: "turn:api:thread",
			toolCallId: "call:api:thread",
			triggerMessageId: null,
		});
		const revision = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/request-revision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({ instruction: "改标题", choices: { reportingMode: "none" } }),
			},
		);
		expect(revision.status).toBe(200);
		const revised = (await revision.json()) as {
			approval: { revision: number; revisionRequest?: { instruction: string } };
			messageId: string;
		};
		expect(revised.approval.revision).toBe(2);
		expect(revised.approval.revisionRequest?.instruction).toBe("改标题");
		expect(revised.messageId).toMatch(/^msg:approval-revision:/u);

		const invalid = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({
					decision: "accepted",
					expectedRevision: 2,
					operationId: "op-api-invalid-overrides",
					overrides: "not-an-object",
				}),
			},
		);
		expect(invalid.status).toBe(400);

		const decision = await fetch(
			`${base}/api/approvals/${encodeURIComponent(created.approval.approval_id)}/decision`,
			{
				method: "POST",
				headers: headers(),
				body: JSON.stringify({
					decision: "accepted",
					expectedRevision: 2,
					operationId: "op-api-thread-override",
					overrides: { title: "API thread edited", reportingMode: "state-transitions" },
				}),
			},
		);
		expect(decision.status).toBe(200);
		const decided = (await decision.json()) as {
			approval: {
				title: string;
				proposal?: { kind?: string; reportingMode?: string };
				appliedOverrides?: { title?: string };
				materialization?: { state?: string; ref?: string };
			};
		};
		expect(decided.approval.title).toBe("API thread edited");
		expect(decided.approval.appliedOverrides?.title).toBe("API thread edited");
		expect(decided.approval.proposal).toMatchObject({ kind: "thread", reportingMode: "state-transitions" });
		expect(decided.approval.materialization?.state).toBe("succeeded");
		const thread = runtime.threads.get(decided.approval.materialization!.ref!);
		expect(thread).toMatchObject({ title: "API thread edited", reportingMode: "state-transitions" });
	});
});
