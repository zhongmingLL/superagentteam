import type { PreviewHost } from "../../infrastructure/events/bus.ts";

export const PREVIEW_MIN_PORT = 1024;
export const PREVIEW_MAX_PORT = 65535;

/**
 * F114: ports the Hub preview iframe must never frame — Hub / daemon / runtime /
 * alpha / Redis on this host. Preview targets must stay cross-origin from the Hub.
 */
export const PREVIEW_BLOCKED_PORTS: readonly number[] = [3003, 3004, 3005, 3007, 3014, 3016, 6379, 6398, 6399];

const PREVIEW_HOSTS: readonly PreviewHost[] = ["localhost", "127.0.0.1"];
const MAX_PATH_LENGTH = 2_048;

export class PreviewTargetError extends Error {
	readonly code = "preview_target_invalid" as const;

	constructor(message: string) {
		super(message);
		this.name = "PreviewTargetError";
	}
}

export interface PreviewTarget {
	host: PreviewHost;
	port: number;
	path: string;
	url: string;
}

function readPath(value: unknown): string {
	if (value === undefined) return "/";
	if (typeof value !== "string") throw new PreviewTargetError("path must be a string");
	const path = value.trim();
	if (path === "") return "/";
	if (path.length > MAX_PATH_LENGTH) {
		throw new PreviewTargetError(`path must be at most ${MAX_PATH_LENGTH} chars`);
	}
	if (path.includes("\u0000") || /[\u0000-\u001f\u007f]/.test(path)) {
		throw new PreviewTargetError("path must not contain control characters");
	}
	if (path.includes("\\")) throw new PreviewTargetError("path must not contain backslashes");
	if (!path.startsWith("/")) throw new PreviewTargetError("path must start with /");
	if (path.startsWith("//")) throw new PreviewTargetError("path must not be protocol-relative");
	if (path.includes("://")) throw new PreviewTargetError("path must not contain a URL scheme");
	return path;
}

/**
 * F114: validate a loopback preview target. Only localhost / 127.0.0.1, ports
 * 1024-65535, non-blocked service ports, and absolute URL paths are accepted.
 */
export function readPreviewTarget(input: Record<string, unknown>): PreviewTarget {
	const rawPort = input.port;
	if (typeof rawPort !== "number" || !Number.isInteger(rawPort)) {
		throw new PreviewTargetError("port must be an integer");
	}
	if (rawPort < PREVIEW_MIN_PORT || rawPort > PREVIEW_MAX_PORT) {
		throw new PreviewTargetError(`port must be between ${PREVIEW_MIN_PORT} and ${PREVIEW_MAX_PORT}`);
	}
	if (PREVIEW_BLOCKED_PORTS.includes(rawPort)) {
		throw new PreviewTargetError(`port ${rawPort} is reserved for SuperAgentTeam/Clowder services`);
	}
	const rawHost = input.host ?? "localhost";
	if (typeof rawHost !== "string" || !(PREVIEW_HOSTS as readonly string[]).includes(rawHost)) {
		throw new PreviewTargetError("host must be localhost or 127.0.0.1");
	}
	const host = rawHost as PreviewHost;
	const path = readPath(input.path);
	return { host, port: rawPort, path, url: `http://${host}:${rawPort}${path}` };
}
