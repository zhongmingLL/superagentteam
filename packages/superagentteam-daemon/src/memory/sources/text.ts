export function clipText(value: string, max: number): { text: string; truncated: boolean } {
	const trimmed = value.trim();
	if (trimmed.length <= max) return { text: trimmed, truncated: false };
	return { text: `${trimmed.slice(0, Math.max(0, max - 1))}…`, truncated: true };
}

export function oneLine(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

export function firstLine(value: string): string {
	for (const line of value.split(/\r?\n/)) {
		const cleaned = line.replace(/^[#>\-*\s]+/, "").trim();
		if (cleaned !== "") return cleaned;
	}
	return "";
}
