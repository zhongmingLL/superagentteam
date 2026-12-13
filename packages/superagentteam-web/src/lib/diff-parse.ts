// F069: unified diff parsing for the workspace diff viewer.

export interface DiffLine {
	kind: "context" | "add" | "del";
	text: string;
	oldLine?: number;
	newLine?: number;
}

export interface DiffHunk {
	header: string;
	oldStart: number;
	oldCount: number;
	newStart: number;
	newCount: number;
	lines: DiffLine[];
}

export interface ParsedDiff {
	hunks: DiffHunk[];
}

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function parseUnifiedDiff(text: string): ParsedDiff {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	const hunks: DiffHunk[] = [];
	let current: DiffHunk | null = null;
	let oldLine = 0;
	let newLine = 0;
	for (const line of lines) {
		const match = line.match(HUNK_RE);
		if (match) {
			if (current) hunks.push(current);
			current = {
				header: line,
				oldStart: Number(match[1]),
				oldCount: Number(match[2] ?? "1"),
				newStart: Number(match[3]),
				newCount: Number(match[4] ?? "1"),
				lines: [],
			};
			oldLine = current.oldStart;
			newLine = current.newStart;
			continue;
		}
		if (!current) continue;
		if (line.startsWith("\\ No newline")) continue;
		if (line.startsWith("+")) {
			current.lines.push({ kind: "add", text: line.slice(1), newLine: newLine++ });
			continue;
		}
		if (line.startsWith("-")) {
			current.lines.push({ kind: "del", text: line.slice(1), oldLine: oldLine++ });
			continue;
		}
		if (line.startsWith(" ")) {
			current.lines.push({
				kind: "context",
				text: line.slice(1),
				oldLine: oldLine++,
				newLine: newLine++,
			});
		}
	}
	if (current) hunks.push(current);
	return { hunks };
}

export interface DiffSplitRow {
	left?: DiffLine;
	right?: DiffLine;
}

export function toSplitRows(lines: DiffLine[]): DiffSplitRow[] {
	const rows: DiffSplitRow[] = [];
	let index = 0;
	while (index < lines.length) {
		const line = lines[index]!;
		if (line.kind === "context") {
			rows.push({ left: line, right: line });
			index += 1;
			continue;
		}
		const dels: DiffLine[] = [];
		const adds: DiffLine[] = [];
		while (index < lines.length && lines[index]!.kind === "del") {
			dels.push(lines[index]!);
			index += 1;
		}
		while (index < lines.length && lines[index]!.kind === "add") {
			adds.push(lines[index]!);
			index += 1;
		}
		const count = Math.max(dels.length, adds.length);
		for (let offset = 0; offset < count; offset += 1) {
			rows.push({ left: dels[offset], right: adds[offset] });
		}
	}
	return rows;
}
