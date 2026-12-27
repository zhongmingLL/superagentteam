import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
	type A2AToolContext,
	A2AToolError,
	A2AToolService,
	type A2AToolServiceDeps,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { collectThreadArtifacts } from "../src/domains/artifacts/collect.ts";
import { AttachmentStore } from "../src/domains/attachments/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { ChangeBus } from "../src/infrastructure/events/bus.ts";

// 1x1 transparent PNG.
const PNG_BYTES = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
	"base64",
);

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

interface World {
	root: string;
	dataDir: string;
	messages: MessageStore;
	attachments: AttachmentStore;
	bus: ChangeBus;
	service: A2AToolService;
}

function makeWorld(options: { withAttachments?: boolean } = {}): World {
	const base = tempDir("f115-");
	const root = join(base, "project");
	const outside = join(base, "outside");
	const dataDir = join(base, "data");
	mkdirSync(join(root, "shots"), { recursive: true });
	mkdirSync(outside, { recursive: true });
	mkdirSync(dataDir, { recursive: true });
	writeFileSync(join(root, "shots", "ui.png"), PNG_BYTES);
	writeFileSync(join(root, "README.md"), "# Hello\n", "utf8");
	writeFileSync(join(root, "shots", "fake.png"), "not a png", "utf8");
	writeFileSync(join(outside, "secret.png"), PNG_BYTES);
	symlinkSync(join(outside, "secret.png"), join(root, "shots", "escape.png"));

	const db = new F018Database({ path: join(base, "f018.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', ?, 'u1', 1, 1, 1)",
		)
		.run(root);
	const messages = new MessageStore(db.db);
	const attachments = new AttachmentStore({ dataDir, clock: () => 100 });
	const bus = new ChangeBus();
	const thread = {
		id: "t1",
		projectPath: root,
		title: "F115",
		createdBy: "u1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
	};
	const service = new A2AToolService({
		threads: { get: (id: string) => (id === "t1" ? thread : null) },
		messages,
		attachments: options.withAttachments === false ? null : attachments,
		changeBus: bus,
		clock: () => 100,
	} as unknown as A2AToolServiceDeps);
	return { root, dataDir, messages, attachments, bus, service };
}

function ctxFor(overrides: Partial<A2AToolContext> = {}): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: "a1",
		callerTurnExecutionId: "te-1",
		piExtToolCallId: "call-1",
		now: 100,
		...overrides,
	};
}

describe("F115 publish_image tool surface", () => {
	it("registers the tool on the A2A surface, credential allowlist, guideline, and L0", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_publish_image");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("publish_image");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_publish_image");
		expect(spec).toBeDefined();
		expect(spec!.description).toContain("media_gallery");
		expect(spec!.description).toContain("Idempotent");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_publish_image"))).toBe(true);
		const schema = spec!.inputSchema as {
			required: string[];
			properties: Record<string, { type?: string }>;
		};
		expect(schema.required).toEqual(["path"]);
		expect(schema.properties.path.type).toBe("string");
		expect(schema.properties.alt.type).toBe("string");
		expect(schema.properties.title.type).toBe("string");
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_publish_image");
	});
});

describe("F115 publish_image", () => {
	it("publishes a workspace image as a durable message with attachment, media_gallery, and artifact", () => {
		const w = makeWorld();
		const published = vi.fn();
		w.bus.subscribe("t1", published);
		const result = w.service.publishImage(ctxFor(), {
			path: "shots/ui.png",
			alt: "UI screenshot",
			title: "Home",
		});
		expect(result).toMatchObject({
			path: "shots/ui.png",
			alt: "UI screenshot",
			title: "Home",
			replayed: false,
			attachment: { fileName: "ui.png", mimeType: "image/png", size: PNG_BYTES.length },
		});
		expect(result.url).toBe(`/api/attachments/${result.attachment.id}?threadId=t1`);
		const stored = w.attachments.read("t1", result.attachment.id);
		expect(stored?.bytes.equals(PNG_BYTES)).toBe(true);

		const message = w.messages.get(result.messageId)!;
		expect(message.from).toEqual({ kind: "agent", agentId: "a1" });
		expect(message.extra?.publishedImage).toMatchObject({
			path: "shots/ui.png",
			attachment: { id: result.attachment.id },
			alt: "UI screenshot",
			title: "Home",
		});
		const block = message.extra?.rich?.blocks[0];
		expect(block).toMatchObject({
			kind: "media_gallery",
			v: 1,
			title: "Home",
			items: [{ url: result.url, alt: "UI screenshot", caption: "Home" }],
		});
		const artifacts = collectThreadArtifacts([message]);
		expect(artifacts.artifacts).toContainEqual(
			expect.objectContaining({ type: "image", url: result.url, name: "UI screenshot" }),
		);
		expect(published).toHaveBeenCalledWith(expect.objectContaining({ topics: ["messages", "thread"] }));
	});

	it("is idempotent for the same tool call and distinct for a different call", () => {
		const w = makeWorld();
		const first = w.service.publishImage(ctxFor(), { path: "shots/ui.png" });
		const replay = w.service.publishImage(ctxFor(), { path: "shots/ui.png" });
		expect(replay).toMatchObject({
			messageId: first.messageId,
			attachment: { id: first.attachment.id },
			replayed: true,
		});
		expect(w.messages.getByThread("t1")).toHaveLength(1);

		const second = w.service.publishImage(ctxFor({ piExtToolCallId: "call-2" }), { path: "shots/ui.png" });
		expect(second.replayed).toBe(false);
		expect(second.messageId).not.toBe(first.messageId);
		expect(w.messages.getByThread("t1")).toHaveLength(2);
	});

	it("rejects non-images, forged extensions, unsafe paths, bad labels, and missing storage", () => {
		const w = makeWorld();
		const expectCode = (input: Record<string, unknown>, code: string, service = w.service): void => {
			try {
				service.publishImage(ctxFor(), input);
				throw new Error(`expected ${code} for ${JSON.stringify(input)}`);
			} catch (error) {
				expect(error).toBeInstanceOf(A2AToolError);
				expect((error as A2AToolError).code).toBe(code);
			}
		};
		expectCode({ path: "README.md" }, "invalid_input");
		expectCode({ path: "shots/fake.png" }, "invalid_input");
		expectCode({ path: "shots/missing.png" }, "workspace_path_not_found");
		expectCode({ path: "shots" }, "workspace_not_a_file");
		expectCode({ path: "../outside/secret.png" }, "workspace_path_invalid");
		expectCode({ path: join(w.root, "..", "outside", "secret.png") }, "workspace_path_denied");
		expectCode({ path: "shots/escape.png" }, "workspace_path_denied");
		expectCode({ path: "shots/ui.png", alt: "x".repeat(201) }, "invalid_input");
		expectCode({ path: "shots/ui.png", title: 5 }, "invalid_input");

		const noAttachments = makeWorld({ withAttachments: false });
		expectCode({ path: "shots/ui.png" }, "attachments_unavailable", noAttachments.service);
	});
});
