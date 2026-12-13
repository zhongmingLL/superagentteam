import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

// F071: edit sessions are deliberately process-local. Restart invalidates every
// token; revocation only needs to cover the current daemon lifetime.
const TOKEN_SECRET = randomBytes(32);
export const EDIT_SESSION_TTL_MS = 30 * 60 * 1000;

export interface EditSessionPayload {
	threadId: string;
	rootHash: string;
	jti: string;
	exp: number;
}

export interface IssuedEditSession {
	token: string;
	expiresAt: number;
}

const revoked = new Set<string>();

function signature(payloadB64: string): string {
	return createHmac("sha256", TOKEN_SECRET).update(payloadB64).digest("base64url");
}

function decode(token: string): EditSessionPayload | null {
	const dot = token.indexOf(".");
	if (dot <= 0 || dot === token.length - 1) return null;
	const payloadB64 = token.slice(0, dot);
	const provided = token.slice(dot + 1);
	const expected = signature(payloadB64);
	const providedBytes = Buffer.from(provided);
	const expectedBytes = Buffer.from(expected);
	if (providedBytes.length !== expectedBytes.length) return null;
	if (!timingSafeEqual(providedBytes, expectedBytes)) return null;
	try {
		const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as EditSessionPayload;
		if (
			typeof payload.threadId !== "string" ||
			typeof payload.rootHash !== "string" ||
			typeof payload.jti !== "string" ||
			typeof payload.exp !== "number"
		) {
			return null;
		}
		return payload;
	} catch {
		return null;
	}
}

export function signEditSession(
	threadId: string,
	rootHash: string,
	now = Date.now(),
	ttlMs = EDIT_SESSION_TTL_MS,
): IssuedEditSession {
	const payload: EditSessionPayload = {
		threadId,
		rootHash,
		jti: randomUUID(),
		exp: now + ttlMs,
	};
	const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
	return { token: `${payloadB64}.${signature(payloadB64)}`, expiresAt: payload.exp };
}

export function verifyEditSession(
	token: string,
	threadId: string,
	rootHash: string,
	now = Date.now(),
): EditSessionPayload | null {
	const payload = decode(token);
	if (!payload) return null;
	if (payload.exp <= now) return null;
	if (payload.threadId !== threadId) return null;
	if (payload.rootHash !== rootHash) return null;
	if (revoked.has(payload.jti)) return null;
	return payload;
}

/** Revoke a structurally valid token for this thread/root. Unknown tokens are a no-op. */
export function revokeEditSession(token: string, threadId: string, rootHash: string, now = Date.now()): boolean {
	const payload = decode(token);
	if (!payload) return false;
	if (payload.exp <= now) return false;
	if (payload.threadId !== threadId) return false;
	if (payload.rootHash !== rootHash) return false;
	revoked.add(payload.jti);
	return true;
}

/** Test-only: clear revocation state. The process secret is intentionally kept. */
export function resetEditSessionsForTest(): void {
	revoked.clear();
}
