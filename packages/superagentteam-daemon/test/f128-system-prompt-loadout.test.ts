import type { AgentSession, ThreadSopBinding } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { A2A_TOOL_POLICY, A2A_V1_TOOL_NAMES } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildSystemPrompt } from "../src/domains/system-prompt/builder.ts";
import { buildPiWorkerArgs } from "../src/domains/workers/pi-spawn.ts";
import {
	credentialToolNamesFromWorkerNames,
	resolveThreadToolLoadout,
	resolveWorkerToolLoadout,
} from "../src/domains/workers/tool-loadout.ts";

const DEVELOPMENT_SOP_TOOLS = [
	"superagentteam_ack_review_request",
	"superagentteam_feat_index",
	"superagentteam_get_workflow_sop",
	"superagentteam_record_review_verdict",
	"superagentteam_record_sop_gate",
	"superagentteam_request_review",
	"superagentteam_track_issue",
	"superagentteam_track_pr",
	"superagentteam_update_workflow_stage",
].sort();

function binding(overrides: Partial<ThreadSopBinding> = {}): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: "0.14.0",
		sopRevision: "rev",
		roleAssignments: {},
		boundAt: 1,
		boundBy: "u1",
		status: "active",
		...overrides,
	};
}

describe("F128 system prompt slimming — tool loadout & L0 dedupe", () => {
	it("classifies 38 A2A tools as 29 base + 9 development SOP", () => {
		const base = A2A_V1_TOOL_NAMES.filter((name) => A2A_TOOL_POLICY[name].layer === "base");
		const sop = A2A_V1_TOOL_NAMES.filter((name) => A2A_TOOL_POLICY[name].layer === "sop");
		expect(base).toHaveLength(29);
		expect(sop).toHaveLength(9);
		expect([...sop].sort()).toEqual(DEVELOPMENT_SOP_TOOLS);
		for (const name of base) expect(A2A_TOOL_POLICY[name].sops, name).toEqual([]);
		for (const name of sop) expect(A2A_TOOL_POLICY[name].sops, name).toEqual(["development"]);
	});

	it("resolves unbound loadouts to base tools and development-SOP loadouts to base + SOP tools", () => {
		const unbound = resolveWorkerToolLoadout(null);
		expect(unbound.workerToolNames).toHaveLength(34); // 4 pi builtins + 29 A2A base + rich block
		expect(unbound.credentialToolNames).toHaveLength(30);
		expect(unbound.workerToolNames).toContain("read");
		expect(unbound.workerToolNames).toContain("superagentteam_post_message");
		expect(unbound.workerToolNames).toContain("superagentteam_create_rich_block");
		expect(unbound.workerToolNames).not.toContain("superagentteam_record_sop_gate");
		expect(unbound.workerToolNames).not.toContain("superagentteam_track_pr");
		expect(unbound.workerToolNames).not.toContain("superagentteam_feat_index");
		expect(unbound.credentialToolNames).toContain("create_rich_block");

		const bound = resolveWorkerToolLoadout("development");
		expect(bound.workerToolNames).toHaveLength(43); // 4 pi builtins + 38 A2A + rich block
		expect(bound.credentialToolNames).toHaveLength(39);
		expect(bound.workerToolNames).toContain("superagentteam_record_sop_gate");
		expect(bound.credentialToolNames).toContain("track_pr");
		expect(bound.workerToolNames).toContain("superagentteam_feat_index");
		expect(bound.key).not.toBe(unbound.key);
	});

	it("keeps both credential-name derivations in lockstep", () => {
		for (const sopDefinitionId of [null, "development"] as const) {
			const loadout = resolveWorkerToolLoadout(sopDefinitionId);
			expect(credentialToolNamesFromWorkerNames(loadout.workerToolNames)).toEqual(loadout.credentialToolNames);
		}
	});

	it("loads SOP tools only when the thread binding and acting agent both match", () => {
		const active = { sopBinding: binding() };
		const sopAgent = { sopDefinitionId: "development" };
		expect(resolveThreadToolLoadout({ thread: active, agent: sopAgent }).workerToolNames).toContain(
			"superagentteam_track_pr",
		);
		// Generic participant in a bound thread keeps base tools only.
		expect(
			resolveThreadToolLoadout({ thread: active, agent: { sopDefinitionId: undefined } }).workerToolNames,
		).not.toContain("superagentteam_track_pr");
		// Detached binding reverts to base tools.
		expect(
			resolveThreadToolLoadout({
				thread: { sopBinding: binding({ status: "detached" }) },
				agent: sopAgent,
			}).workerToolNames,
		).not.toContain("superagentteam_track_pr");
		// Unbound thread reverts to base tools.
		expect(resolveThreadToolLoadout({ thread: {}, agent: sopAgent }).workerToolNames).not.toContain(
			"superagentteam_track_pr",
		);
	});

	it("passes the exact loadout to pi via --tools only when provided", () => {
		const loadout = resolveWorkerToolLoadout(null).workerToolNames;
		const baseInput = {
			workerId: "w1",
			poolKey: { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" },
			session: { id: "s1", piSessionFile: null } as AgentSession,
			now: 1,
			sessionDir: "/tmp/sessions",
			extensionPath: "/tmp/extension.js",
			offline: true,
		};
		const args = buildPiWorkerArgs({ ...baseInput, toolLoadout: loadout });
		const index = args.indexOf("--tools");
		expect(index).toBeGreaterThanOrEqual(0);
		expect(args[index + 1]).toBe(loadout.join(","));

		expect(buildPiWorkerArgs(baseInput)).not.toContain("--tools");
	});

	it("scopes guidelines per tool so base loadouts carry no SOP-tool guidance", () => {
		const baseGuidance = A2A_V1_TOOL_NAMES.filter((name) => A2A_TOOL_POLICY[name].layer === "base")
			.flatMap((name) => A2A_TOOL_POLICY[name].guidelines)
			.join("\n");
		expect(baseGuidance).not.toContain("superagentteam_request_review");
		expect(baseGuidance).not.toContain("superagentteam_get_workflow_sop");
		expect(baseGuidance).not.toContain("superagentteam_track_pr");
		expect(baseGuidance).not.toContain("superagentteam_record_sop_gate");
		expect(baseGuidance).not.toContain("superagentteam_feat_index");

		const sopGuidance = DEVELOPMENT_SOP_TOOLS.flatMap(
			(name) => A2A_TOOL_POLICY[name as keyof typeof A2A_TOOL_POLICY].guidelines,
		).join("\n");
		expect(sopGuidance).toContain("superagentteam_request_review");
		expect(sopGuidance).toContain("superagentteam_get_workflow_sop");
		expect(sopGuidance).toContain("superagentteam_track_pr");
		expect(sopGuidance).toContain("superagentteam_record_sop_gate");
		expect(sopGuidance).toContain("superagentteam_feat_index");
	});

	it("keeps L0 Chinese and free of duplicated tool guidance", () => {
		const text = buildSystemPrompt({ id: "a1", displayName: "Agent A", roleId: "worker" }).text;
		expect(text).toContain("# SAT L0 — 系统提示词");
		expect(text).toContain("## 身份");
		expect(text).toContain("## A2A 协作");
		expect(text).toContain("## 治理");
		expect(text).toContain("## 角色边界");
		expect(text).not.toContain("## Governance");

		// A2A collaboration keeps only A2A-tool facts.
		for (const tool of [
			"superagentteam_post_message",
			"superagentteam_multi_mention",
			"superagentteam_thread_context",
			"superagentteam_list_agents",
		]) {
			expect(text, tool).toContain(tool);
		}
		for (const tool of [
			"superagentteam_create_task",
			"superagentteam_hold_ball",
			"superagentteam_request_approval",
			"superagentteam_request_review",
			"superagentteam_get_workflow_sop",
			"superagentteam_track_pr",
			"superagentteam_feat_index",
		]) {
			expect(text, tool).not.toContain(tool);
		}

		// Every per-tool guideline lives only in <rules>, never duplicated into L0.
		const guidelines = A2A_V1_TOOL_NAMES.flatMap((name) => A2A_TOOL_POLICY[name].guidelines);
		expect(guidelines.length).toBeGreaterThan(15);
		for (const guideline of guidelines) expect(text).not.toContain(guideline);
	});
});
