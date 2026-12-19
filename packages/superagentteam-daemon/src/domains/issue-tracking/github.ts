import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type IssueLifecycleState = "open" | "closed" | "unknown";

export interface IssueObservedComment {
	readonly id: string;
	readonly author: string;
	readonly body: string;
	readonly createdAt: number;
}

export interface IssueObservedState {
	readonly state: IssueLifecycleState;
	readonly title?: string;
	readonly authorLogin?: string;
	/** Observed issue comments (oldest → newest, sorted by createdAt then id). */
	readonly comments?: readonly IssueObservedComment[];
}

export interface IssueFetcher {
	fetchIssue(url: string): Promise<IssueObservedState>;
}

/** F099: per-tick issue fetch cache (separate from the PR cache; keys are issue URLs). */
export type IssueFetchCache = Map<string, Promise<IssueObservedState>>;

function mapState(value: unknown): IssueLifecycleState {
	if (typeof value !== "string") return "unknown";
	const normalized = value.toUpperCase();
	if (normalized === "OPEN") return "open";
	if (normalized === "CLOSED") return "closed";
	return "unknown";
}

function normalizeComments(entries: readonly unknown[]): IssueObservedComment[] {
	const comments: IssueObservedComment[] = [];
	for (const value of entries) {
		if (typeof value !== "object" || value === null) continue;
		const entry = value as Record<string, unknown>;
		const body = typeof entry.body === "string" ? entry.body.trim() : "";
		if (body === "") continue;
		const authorRaw = typeof entry.author === "object" && entry.author !== null ? entry.author : {};
		const login = (authorRaw as Record<string, unknown>).login;
		const author = typeof login === "string" && login !== "" ? login : "unknown";
		const createdAt = typeof entry.createdAt === "string" ? Date.parse(entry.createdAt) : Number.NaN;
		if (!Number.isFinite(createdAt)) continue;
		const idRaw = entry.id;
		const id =
			typeof idRaw === "string" && idRaw !== ""
				? idRaw
				: typeof idRaw === "number"
					? String(idRaw)
					: `comment:${createdAt}:${author}`;
		comments.push({ id, author, body, createdAt });
	}
	comments.sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id));
	return comments;
}

/** F099: normalize `gh issue view --json ...` output (tolerant to missing fields). */
export function normalizeGhIssueView(input: unknown): IssueObservedState {
	const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
	const authorRaw =
		typeof raw.author === "object" && raw.author !== null ? (raw.author as Record<string, unknown>) : {};
	const login = typeof authorRaw.login === "string" && authorRaw.login !== "" ? authorRaw.login : undefined;
	const comments = Array.isArray(raw.comments) ? normalizeComments(raw.comments) : undefined;
	return {
		state: mapState(raw.state),
		...(typeof raw.title === "string" && raw.title !== "" ? { title: raw.title } : {}),
		...(login !== undefined ? { authorLogin: login } : {}),
		...(comments !== undefined ? { comments } : {}),
	};
}

/** Read-only GitHub CLI fetcher (canonical `gh` path; no token store here). */
export class GhIssueFetcher implements IssueFetcher {
	async fetchIssue(url: string): Promise<IssueObservedState> {
		const { stdout } = await execFileAsync(
			"gh",
			["issue", "view", url, "--json", "number,title,state,author,comments,url,updatedAt"],
			{ encoding: "utf8", timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
		);
		return normalizeGhIssueView(JSON.parse(stdout));
	}
}
