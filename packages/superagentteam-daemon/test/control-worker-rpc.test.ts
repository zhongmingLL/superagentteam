import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RpcConnection, RpcProtocolError } from "../src/pi-worker/rpc-client.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "framing-worker.mjs");

function connection(mode: string, maxFrameBytes = 1024): RpcConnection {
	return new RpcConnection({
		cliPath: fixture,
		cwd: here,
		env: { ...process.env, FRAMING_MODE: mode, FRAMING_BYTES: "4096" },
		maxFrameBytes,
	});
}

describe("W5b strict RPC JSONL framing", () => {
	it("reassembles split UTF-8 frames without splitting on U+2028", async () => {
		const client = connection("split");
		await client.start();
		try {
			const state = await client.getState();
			expect(state).toMatchObject({ sessionId: "split", text: "a\u2028b" });
		} finally {
			await client.finish();
		}
	});

	it("fails closed on invalid JSON stdout", async () => {
		const client = connection("invalid");
		await client.start();
		try {
			await expect(client.getState()).rejects.toBeInstanceOf(RpcProtocolError);
		} finally {
			await client.finish();
		}
	});

	it("fails closed when a frame exceeds the configured maximum", async () => {
		const client = connection("oversize", 128);
		await client.start();
		try {
			await expect(client.getState()).rejects.toBeInstanceOf(RpcProtocolError);
		} finally {
			await client.finish();
		}
	});

	it("fails closed when an unterminated frame exceeds the configured maximum", async () => {
		const client = connection("partial-oversize", 128);
		await client.start();
		try {
			await expect(client.getState()).rejects.toBeInstanceOf(RpcProtocolError);
		} finally {
			await client.finish();
		}
	});

	it("forwards prompt images to the RPC payload", async () => {
		const capture = join(tmpdir(), `f079-prompt-${process.pid}-${Date.now()}.json`);
		const client = new RpcConnection({
			cliPath: fixture,
			cwd: here,
			env: { ...process.env, FRAMING_MODE: "capture-prompt", PROMPT_CAPTURE_FILE: capture },
			maxFrameBytes: 1024,
		});
		await client.start();
		try {
			const images = [{ type: "image" as const, data: "aGVsbG8=", mimeType: "image/png" }];
			const result = await client.promptAndWait("describe", { timeoutMs: 5_000, images });
			expect(result).toEqual({ aborted: false });
			const captured = JSON.parse(readFileSync(capture, "utf8")) as { type: string; images: unknown };
			expect(captured.type).toBe("prompt");
			expect(captured.images).toEqual(images);
		} finally {
			await client.finish();
		}
	});
});
