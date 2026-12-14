import { describe, expect, it } from "vitest";
import { canonicalizeSopRoleAssignments, parseSopRoleAssignmentsInput } from "./sop-role-assignments.ts";

const humanOnly = new Set(["operator"]);

describe("F092 SOP role assignment normalization", () => {
	it("turns legacy single-agent strings into slots and keeps human authorities literal", () => {
		const parsed = parseSopRoleAssignmentsInput({ architect: "arch", operator: "human:operator" }, humanOnly);
		expect(parsed).toEqual({
			architect: { agents: ["arch"] },
			operator: "human:operator",
		});
		expect(canonicalizeSopRoleAssignments(parsed!, humanOnly)).toEqual({
			ok: true,
			assignments: {
				architect: { agents: ["arch"], signer: "arch" },
				operator: "human:operator",
			},
		});
	});

	it("trims and dedupes agents while preserving order and signer", () => {
		const parsed = parseSopRoleAssignmentsInput(
			{ coder: { agents: [" coder ", "coder2", "coder"], signer: " coder2 " } },
			humanOnly,
		);
		expect(parsed).toEqual({ coder: { agents: ["coder", "coder2"], signer: "coder2" } });
	});

	it("rejects multi-agent slots without signer and signers outside the slot", () => {
		const parsed = parseSopRoleAssignmentsInput({ coder: { agents: ["coder", "coder2"] } }, humanOnly);
		expect(canonicalizeSopRoleAssignments(parsed!, humanOnly)).toEqual({
			ok: false,
			roleId: "coder",
			error: "signer_required",
		});

		const outside = parseSopRoleAssignmentsInput(
			{ coder: { agents: ["coder", "coder2"], signer: "arch" } },
			humanOnly,
		);
		expect(canonicalizeSopRoleAssignments(outside!, humanOnly)).toEqual({
			ok: false,
			roleId: "coder",
			error: "signer_not_in_agents",
		});
	});

	it("rejects malformed slots and non-human role assignees", () => {
		expect(parseSopRoleAssignmentsInput({ coder: { agents: [] } }, humanOnly)).toBeNull();
		expect(parseSopRoleAssignmentsInput({ coder: { agents: [""] } }, humanOnly)).toBeNull();
		expect(parseSopRoleAssignmentsInput({ coder: { agents: ["coder"], signer: 1 } }, humanOnly)).toBeNull();
		expect(parseSopRoleAssignmentsInput({ coder: "   " }, humanOnly)).toBeNull();
		expect(parseSopRoleAssignmentsInput({ coder: { agents: "coder" } }, humanOnly)).toBeNull();
		expect(parseSopRoleAssignmentsInput([], humanOnly)).toBeNull();

		const humanRole = parseSopRoleAssignmentsInput({ coder: "human:operator" }, humanOnly);
		expect(canonicalizeSopRoleAssignments(humanRole!, humanOnly)).toEqual({
			ok: false,
			roleId: "coder",
			error: "human_authority_required",
		});
	});
});
