// F131: opaque keyset cursor for GET /api/thread-trajectory pages.
// The cursor binds the last row of the current page (created_at + invocation_id),
// so older pages are strictly before it even when created_at values tie.

export interface TrajectoryPageCursor {
	readonly createdAt: number;
	readonly invocationId: string;
}

const MAX_CURSOR_LENGTH = 1024;
const MAX_INVOCATION_ID_LENGTH = 300;

export function encodeTrajectoryCursor(cursor: TrajectoryPageCursor): string {
	return Buffer.from(JSON.stringify([cursor.createdAt, cursor.invocationId]), "utf8").toString("base64url");
}

export function decodeTrajectoryCursor(raw: string): TrajectoryPageCursor | null {
	if (raw.length === 0 || raw.length > MAX_CURSOR_LENGTH) return null;
	try {
		const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
		if (!Array.isArray(parsed) || parsed.length !== 2) return null;
		const [createdAt, invocationId] = parsed as [unknown, unknown];
		if (typeof createdAt !== "number" || !Number.isSafeInteger(createdAt) || createdAt < 0) return null;
		if (
			typeof invocationId !== "string" ||
			invocationId.length === 0 ||
			invocationId.length > MAX_INVOCATION_ID_LENGTH
		) {
			return null;
		}
		return { createdAt, invocationId };
	} catch {
		return null;
	}
}
