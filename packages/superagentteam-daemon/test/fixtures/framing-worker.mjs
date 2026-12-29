#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const mode = process.env.FRAMING_MODE ?? "split";
const rl = createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
	if (line.trim() === "") return;
	const command = JSON.parse(line);
	if (mode === "invalid") {
		process.stdout.write("not json\n");
		return;
	}
	if (mode === "oversize") {
		process.stdout.write(`${"x".repeat(Number(process.env.FRAMING_BYTES ?? 4096))}\n`);
		return;
	}
	if (mode === "partial-oversize") {
		process.stdout.write("x".repeat(Number(process.env.FRAMING_BYTES ?? 4096)));
		return;
	}
	if (mode === "capture-prompt" && command.type === "prompt") {
		process.stdout.write(
			`${JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "queued" } })}\n`,
		);
		if (process.env.PROMPT_CAPTURE_FILE) {
			writeFileSync(process.env.PROMPT_CAPTURE_FILE, `${JSON.stringify(command)}\n`);
			process.stdout.write(`${JSON.stringify({ type: "agent_settled", aborted: false })}\n`);
		} else {
			process.stdout.write(`${JSON.stringify({ type: "agent_settled", aborted: false })}\n`);
		}
		return;
	}
	if (mode === "trickle" && command.type === "prompt") {
		process.stdout.write(
			`${JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "queued" } })}\n`,
		);
		let ticks = 0;
		const timer = setInterval(() => {
			ticks += 1;
			process.stdout.write(
				`${JSON.stringify({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "x" } })}\n`,
			);
			if (ticks >= 8) {
				clearInterval(timer);
				process.stdout.write(`${JSON.stringify({ type: "agent_settled", aborted: false })}\n`);
			}
		}, 40);
		return;
	}
	if (mode === "silent" && command.type === "prompt") {
		process.stdout.write(
			`${JSON.stringify({ id: command.id, type: "response", command: "prompt", success: true, data: { disposition: "queued" } })}\n`,
		);
		return;
	}
	const payload = `${JSON.stringify({
		id: command.id,
		type: "response",
		command: "get_state",
		success: true,
		data: { sessionId: "split", text: "a\u2028b" },
	})}\n`;
	process.stdout.write(payload.slice(0, 10));
	setTimeout(() => process.stdout.write(payload.slice(10, 25)), 5);
	setTimeout(() => process.stdout.write(payload.slice(25)), 10);
});
setInterval(() => {}, 1_000);
