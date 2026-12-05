import type { RichBlock, StoredMessage } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { collectThreadArtifacts } from "../src/domains/artifacts/collect.ts";

function message(overrides: Partial<StoredMessage> = {}): StoredMessage {
	return {
		id: "msg:1",
		threadId: "thread:1",
		from: { kind: "agent", agentId: "a1" },
		content: "",
		seq: 1,
		timestamp: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

function rich(blocks: RichBlock[]): StoredMessage["extra"] {
	return { rich: { v: 1, blocks } };
}

describe("F058 thread artifact collection", () => {
	it("projects file, gallery, audio and diff blocks with source anchors", () => {
		const view = collectThreadArtifacts([
			message({
				id: "msg:old",
				timestamp: 1000,
				extra: rich([
					{
						id: "report",
						kind: "file",
						v: 1,
						url: "/uploads/report.pdf",
						fileName: "报告.pdf",
						mimeType: "application/pdf",
						fileSize: 2048,
					},
				]),
			}),
			message({
				id: "msg:new",
				timestamp: 2000,
				extra: rich([
					{
						id: "gallery",
						kind: "media_gallery",
						v: 1,
						items: [
							{ url: "/uploads/a.png", alt: "图 A" },
							{ url: "/uploads/b.png", caption: "图 B" },
						],
					},
					{ id: "voice", kind: "audio", v: 1, url: "/uploads/voice.mp3", title: "语音" },
					{ id: "diff", kind: "diff", v: 1, filePath: "src/app.ts", diff: "@@ -1 +1 @@" },
					{ id: "card", kind: "card", v: 1, title: "not an artifact" },
				]),
			}),
		]);
		expect(view.artifacts.map((artifact) => artifact.type).sort()).toEqual([
			"audio",
			"code",
			"file",
			"image",
			"image",
		]);
		expect(view.artifacts.find((artifact) => artifact.name === "图 A")).toMatchObject({
			name: "图 A",
			url: "/uploads/a.png",
			sourceMessageId: "msg:new",
			agentId: "a1",
		});
		expect(view.artifacts.find((artifact) => artifact.name === "图 B")).toMatchObject({
			url: "/uploads/b.png",
		});
		expect(view.artifacts.find((artifact) => artifact.name === "语音")).toMatchObject({
			url: "/uploads/voice.mp3",
		});
		expect(view.artifacts.find((artifact) => artifact.name === "src/app.ts")).toMatchObject({
			text: "@@ -1 +1 @@",
			workspacePath: "src/app.ts",
		});
		expect(view.artifacts.find((artifact) => artifact.name === "报告.pdf")).toMatchObject({
			fileName: "报告.pdf",
			fileSize: 2048,
		});
		expect(view.artifacts.find((artifact) => artifact.name === "报告.pdf")?.workspacePath).toBeUndefined();
		expect(view.scannedMessages).toBe(2);
		expect(view.truncated).toBe(false);
	});

	it("marks safe relative workspace paths and rejects absolute paths", () => {
		const view = collectThreadArtifacts([
			message({
				id: "msg:paths",
				extra: rich([
					{ id: "diff-ok", kind: "diff", v: 1, filePath: "src/app.ts", diff: "@@ -1 +1 @@" },
					{ id: "diff-abs", kind: "diff", v: 1, filePath: "/etc/passwd", diff: "@@ -1 +1 @@" },
					{ id: "diff-up", kind: "diff", v: 1, filePath: "../secret.ts", diff: "@@ -1 +1 @@" },
					{ id: "file-path", kind: "file", v: 1, fileName: "docs/guide.md", url: "/uploads/guide.md" },
					{ id: "file-name", kind: "file", v: 1, fileName: "report.pdf", url: "/uploads/report.pdf" },
				]),
			}),
		]);
		expect(view.artifacts.find((artifact) => artifact.name === "src/app.ts")?.workspacePath).toBe("src/app.ts");
		expect(view.artifacts.find((artifact) => artifact.name === "docs/guide.md")?.workspacePath).toBe("docs/guide.md");
		expect(view.artifacts.find((artifact) => artifact.name === "/etc/passwd")?.workspacePath).toBeUndefined();
		expect(view.artifacts.find((artifact) => artifact.name === "../secret.ts")?.workspacePath).toBeUndefined();
		expect(view.artifacts.find((artifact) => artifact.name === "report.pdf")?.workspacePath).toBeUndefined();
	});

	it("skips non-artifact blocks and messages without rich blocks", () => {
		const view = collectThreadArtifacts([
			message({ id: "msg:text", content: "hello" }),
			message({
				id: "msg:card",
				extra: rich([{ id: "card", kind: "card", v: 1, title: "card" }]),
			}),
		]);
		expect(view.artifacts).toEqual([]);
	});

	it("marks the scan as truncated when the message window is full", () => {
		const view = collectThreadArtifacts([message({ id: "msg:1" })], 1);
		expect(view.truncated).toBe(true);
	});
});
