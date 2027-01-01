import type { StoredMessage, StoredToolEvent } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { collectFileTouchArtifacts, collectThreadArtifacts } from "../src/domains/artifacts/collect.ts";

const PROJECT = "/home/ming/agent/SuperFinaceTeam";

function message(overrides: Partial<StoredMessage> = {}): StoredMessage {
	return {
		id: "msg:1",
		threadId: "thread:1",
		from: { kind: "agent", agentId: "coder-agent" },
		content: "",
		seq: 1,
		timestamp: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

function tool(overrides: Partial<StoredToolEvent>): StoredToolEvent {
	return { toolCallId: "call-1", name: "write", status: "completed", at: 1000, endedAt: 1010, ...overrides };
}

describe("F140 file-touch artifacts (Clowder filesTouched parity)", () => {
	it("projects write/edit tool events as code/file artifacts and ignores read/bash/failed calls", () => {
		const view = collectThreadArtifacts(
			[
				message({
					id: "msg:arch",
					from: { kind: "agent", agentId: "architect-agent" },
					timestamp: 2000,
					toolEvents: [
						tool({
							name: "write",
							args: { path: `${PROJECT}-f020/docs/features/F020-web-panel.md`, content: "# F020" },
							at: 2000,
							endedAt: 2010,
						}),
						tool({
							name: "read",
							args: { path: `${PROJECT}-f020/README.md` },
							at: 2020,
							endedAt: 2021,
						}),
						tool({
							name: "bash",
							args: { command: "npm test" },
							at: 2022,
							endedAt: 2030,
						}),
					],
				}),
				message({
					id: "msg:coder",
					from: { kind: "agent", agentId: "coder-agent" },
					timestamp: 3000,
					toolEvents: [
						tool({
							name: "write",
							args: { path: `${PROJECT}-f020/src/ledger-web.js`, content: "export {}" },
							at: 3000,
							endedAt: 3010,
						}),
						tool({
							name: "edit",
							args: { path: `${PROJECT}-f020/src/ledger-web.js`, edits: [] },
							at: 3200,
							endedAt: 3210,
						}),
						tool({
							name: "edit",
							args: { path: `${PROJECT}-f020/src/ledger-web.js`, edits: [] },
							isError: true,
							at: 3300,
							endedAt: 3310,
						}),
						tool({
							name: "write",
							args: { path: `${PROJECT}-f020/test/ledger-web.test.js` },
							at: 3400,
							endedAt: 3410,
						}),
					],
				}),
			],
			500,
			[],
			{ projectPath: PROJECT },
		);

		expect(view.artifacts.map((artifact) => [artifact.type, artifact.name, artifact.createdAt])).toEqual([
			["code", "test/ledger-web.test.js", 3410],
			["code", "src/ledger-web.js", 3210],
			["file", "docs/features/F020-web-panel.md", 2010],
		]);
		expect(view.artifacts.find((artifact) => artifact.name === "src/ledger-web.js")).toMatchObject({
			type: "code",
			workspacePath: "src/ledger-web.js",
			sourceMessageId: "msg:coder",
			agentId: "coder-agent",
			fileOps: ["create", "edit"],
		});
		expect(view.artifacts.find((artifact) => artifact.name === "docs/features/F020-web-panel.md")).toMatchObject({
			type: "file",
			workspacePath: "docs/features/F020-web-panel.md",
			fileOps: ["create"],
		});
	});

	it("normalizes projectPath and worktree absolute paths to one relative ref and merges ops", () => {
		const touches = collectFileTouchArtifacts(
			[
				message({
					id: "msg:main",
					toolEvents: [tool({ name: "write", args: { path: `${PROJECT}/src/app.js` }, at: 100, endedAt: 110 })],
				}),
				message({
					id: "msg:wt",
					toolEvents: [
						tool({ name: "edit", args: { path: `${PROJECT}-f020/src/app.js` }, at: 200, endedAt: 210 }),
						tool({ name: "delete", args: { path: "./src/app.js" }, at: 300, endedAt: 310 }),
					],
				}),
			],
			PROJECT,
		);
		expect(touches).toHaveLength(1);
		expect(touches[0]).toMatchObject({
			type: "code",
			name: "src/app.js",
			workspacePath: "src/app.js",
			createdAt: 310,
			fileOps: ["create", "edit", "delete"],
		});
	});

	it("rejects path traversal and drops paths outside the project/unknown roots", () => {
		const touches = collectFileTouchArtifacts(
			[
				message({
					toolEvents: [
						tool({ name: "write", args: { path: "../secret.txt" } }),
						tool({ name: "write", args: { path: "/etc/passwd" } }),
						tool({ name: "write", args: { path: `${PROJECT}/../escape.js` } }),
					],
				}),
			],
			PROJECT,
		);
		expect(touches).toEqual([]);
	});

	it("dedupes a rich diff block with the same workspacePath, keeping the latest artifact", () => {
		const view = collectThreadArtifacts(
			[
				message({
					id: "msg:diff",
					timestamp: 5000,
					extra: {
						rich: {
							v: 1,
							blocks: [
								{
									id: "diff-1",
									kind: "diff",
									v: 1,
									filePath: "src/app.js",
									diff: "@@ -1 +1 @@",
								},
							],
						},
					},
				}),
				message({
					id: "msg:touch",
					timestamp: 4000,
					toolEvents: [tool({ name: "edit", args: { path: `${PROJECT}/src/app.js` }, at: 4000, endedAt: 4000 })],
				}),
			],
			500,
			[],
			{ projectPath: PROJECT },
		);
		const sandbox = view.artifacts.filter((artifact) => artifact.workspacePath === "src/app.js");
		expect(sandbox).toHaveLength(1);
		expect(sandbox[0]!.type).toBe("code");
		expect(sandbox[0]!.text).toBe("@@ -1 +1 @@");
	});
});
