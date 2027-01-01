// Minimal MCP stdio fixture for F144 E2E: one `echo` tool over newline-delimited JSON-RPC.
const readline = require("node:readline");

const rl = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

rl.on("line", (line) => {
	if (!line.trim()) return;
	let message;
	try {
		message = JSON.parse(line);
	} catch {
		return;
	}
	if (message.id === undefined) return; // notifications/initialized etc.
	switch (message.method) {
		case "initialize":
			send({
				jsonrpc: "2.0",
				id: message.id,
				result: {
					protocolVersion: message.params?.protocolVersion ?? "2025-11-25",
					capabilities: { tools: {} },
					serverInfo: { name: "sat-fixture-mcp", version: "0.0.1" },
				},
			});
			return;
		case "ping":
			send({ jsonrpc: "2.0", id: message.id, result: {} });
			return;
		case "tools/list":
			send({
				jsonrpc: "2.0",
				id: message.id,
				result: {
					tools: [
						{
							name: "echo",
							description: "Echo text back with a FIXTURE_ECHO prefix",
							inputSchema: {
								type: "object",
								properties: { text: { type: "string" } },
								required: ["text"],
							},
						},
					],
				},
			});
			return;
		case "tools/call": {
			const text = message.params?.arguments?.text ?? "";
			send({
				jsonrpc: "2.0",
				id: message.id,
				result: { content: [{ type: "text", text: `FIXTURE_ECHO:${text}` }], isError: false },
			});
			return;
		}
		default:
			send({
				jsonrpc: "2.0",
				id: message.id,
				error: { code: -32601, message: `Method not found: ${message.method}` },
			});
	}
});
