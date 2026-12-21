export type PreviewHost = "localhost" | "127.0.0.1";

/** Keep in sync with packages/superagentteam-daemon/src/domains/preview/target.ts. */
export const PREVIEW_BLOCKED_PORTS: readonly number[] = [3003, 3004, 3005, 3007, 3014, 3016, 6379, 6398, 6399];
export const PREVIEW_MIN_PORT = 1024;
export const PREVIEW_MAX_PORT = 65535;

export interface PreviewTarget {
	host: PreviewHost;
	port: number;
	path: string;
	url: string;
}

export type PreviewInputResult = { ok: true; target: PreviewTarget } | { ok: false; error: string };

function validPort(port: number): string | null {
	if (!Number.isInteger(port) || port < PREVIEW_MIN_PORT || port > PREVIEW_MAX_PORT) {
		return `端口须在 ${PREVIEW_MIN_PORT}–${PREVIEW_MAX_PORT} 之间`;
	}
	if (PREVIEW_BLOCKED_PORTS.includes(port)) return `端口 ${port} 是 SuperAgentTeam/Clowder 服务端口，不能预览`;
	return null;
}

function buildTarget(host: PreviewHost, port: number, path: string): PreviewTarget {
	return { host, port, path, url: `http://${host}:${port}${path}` };
}

/**
 * F114: parse operator input into a loopback preview target. Accepts a bare
 * port ("5173") or a localhost / 127.0.0.1 URL. Non-loopback hosts, service
 * ports, and protocol-relative paths are rejected.
 */
export function parsePreviewInput(raw: string): PreviewInputResult {
	const value = raw.trim();
	if (value === "") return { ok: false, error: "请输入端口或 localhost URL" };
	if (/^\d+$/.test(value)) {
		const port = Number(value);
		const portError = validPort(port);
		if (portError) return { ok: false, error: portError };
		const target = buildTarget("localhost", port, "/");
		return { ok: true, target };
	}
	if (value.startsWith("//")) return { ok: false, error: "只允许 localhost / 127.0.0.1" };
	const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`;
	let parsed: URL;
	try {
		parsed = new URL(candidate);
	} catch {
		return { ok: false, error: "无法解析 URL；示例：5173 或 http://localhost:5173/" };
	}
	if (parsed.protocol !== "http:") return { ok: false, error: "只支持 http:// 的本地开发服务" };
	if (parsed.username !== "" || parsed.password !== "") return { ok: false, error: "URL 不能包含凭据" };
	const hostname = parsed.hostname;
	if (hostname !== "localhost" && hostname !== "127.0.0.1") {
		return { ok: false, error: "只允许 localhost / 127.0.0.1" };
	}
	if (parsed.port === "") return { ok: false, error: "URL 必须显式带端口（例如 localhost:5173）" };
	const port = Number(parsed.port);
	const portError = validPort(port);
	if (portError) return { ok: false, error: portError };
	const path = `${parsed.pathname || "/"}${parsed.search}`;
	if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) {
		return { ok: false, error: "路径包含非法字符" };
	}
	return { ok: true, target: buildTarget(hostname, port, path) };
}
