import type { IncomingMessage, ServerResponse } from "node:http";
import { brotliCompress, gzip, constants as zlibConstants } from "node:zlib";

/** F132: only bother compressing JSON payloads above this size. */
const COMPRESS_MIN_BYTES = 1024;

/**
 * F132: pick a response encoding from `Accept-Encoding` (br preferred, then gzip).
 * q=0 disables a coding; `*` is treated as gzip-compatible fallback.
 */
export function selectJsonEncoding(acceptEncoding: string | string[] | undefined): "br" | "gzip" | null {
	const header = Array.isArray(acceptEncoding) ? acceptEncoding.join(",") : acceptEncoding;
	if (!header) return null;
	let br = false;
	let gzipAccepted = false;
	for (const part of header.split(",")) {
		const [rawName, ...params] = part.trim().toLowerCase().split(";");
		const name = rawName.trim();
		if (!name) continue;
		const qParam = params.map((value) => value.trim()).find((value) => value.startsWith("q="));
		const q = qParam ? Number(qParam.slice(2)) : 1;
		if (!Number.isFinite(q) || q <= 0) continue;
		if (name === "br") br = true;
		else if (name === "gzip" || name === "x-gzip" || name === "*") gzipAccepted = true;
	}
	if (br) return "br";
	return gzipAccepted ? "gzip" : null;
}

export class HttpError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "HttpError";
		this.status = status;
		this.code = code;
	}
}

export function sendJson(
	response: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): void {
	const payload = JSON.stringify(body);
	const encoding = headers["content-encoding"] ? null : selectJsonEncoding(response.req?.headers?.["accept-encoding"]);
	if (encoding && Buffer.byteLength(payload) >= COMPRESS_MIN_BYTES) {
		const baseHeaders: Record<string, string> = {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
			"content-encoding": encoding,
			vary: "Accept-Encoding",
			...headers,
		};
		const finish = (error: Error | null, compressed?: Buffer): void => {
			if (error || !compressed) {
				response.writeHead(status, {
					"content-type": "application/json; charset=utf-8",
					"cache-control": "no-store",
					...headers,
				});
				response.end(payload);
				return;
			}
			response.writeHead(status, { ...baseHeaders, "content-length": String(compressed.length) });
			response.end(compressed);
		};
		if (encoding === "br") {
			brotliCompress(payload, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }, finish);
		} else {
			gzip(payload, { level: 6 }, finish);
		}
		return;
	}
	response.writeHead(status, {
		"content-type": "application/json; charset=utf-8",
		"cache-control": "no-store",
		...headers,
	});
	response.end(payload);
}

export function sendError(response: ServerResponse, status: number, code: string, message: string): void {
	sendJson(response, status, { error: code, message });
}

export async function readJsonBody(request: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request) {
		const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		size += buffer.length;
		if (size > maxBytes) throw new HttpError(413, "payload_too_large", "request body is too large");
		chunks.push(buffer);
	}
	if (chunks.length === 0) return undefined;
	const text = Buffer.concat(chunks).toString("utf8").trim();
	if (text === "") return undefined;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		throw new HttpError(400, "invalid_input", "request body must be valid JSON");
	}
}
