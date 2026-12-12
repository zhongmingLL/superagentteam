/**
 * F090 v2: line-start `@operator` is an attention marker, not A2A routing.
 *
 * This intentionally parses agent prose only to set `mentions_user`; it never
 * creates a queue target or wakes another agent. The semantics mirror Clowder's
 * `detectUserMention`: fenced code blocks are ignored, matching is line-start
 * and case-insensitive, and an ASCII word character immediately after the
 * handle (`@operator123`) is not a mention. CJK punctuation/text immediately
 * after the handle is allowed.
 */
const CONTINUATION_RE = /^[a-zA-Z0-9_]/u;
const OPERATOR_HANDLE = "@operator";

export function hasLineStartOperatorMention(text: string): boolean {
	const stripped = text.replace(/```[\s\S]*?```/gu, "");
	for (const line of stripped.split(/\r?\n/u)) {
		const trimmed = line.trimStart().toLowerCase();
		if (!trimmed.startsWith(OPERATOR_HANDLE)) continue;
		if (!CONTINUATION_RE.test(trimmed.slice(OPERATOR_HANDLE.length))) return true;
	}
	return false;
}
