/** F099: normalize GitHub issue references used by issue-tracking tasks. */

export interface IssueRef {
	readonly owner: string;
	readonly repo: string;
	readonly number: number;
	readonly repoFullName: string;
	readonly url: string;
	readonly subjectKey: string;
}

function build(owner: string, repo: string, number: number): IssueRef | null {
	if (!Number.isInteger(number) || number < 1) return null;
	const repoFullName = `${owner}/${repo}`;
	return {
		owner,
		repo,
		number,
		repoFullName,
		url: `https://github.com/${repoFullName}/issues/${number}`,
		subjectKey: `issue:${repoFullName}#${number}`,
	};
}

/**
 * Accepts `https://github.com/owner/repo/issues/123` (optional trailing
 * path/query/fragment) or the short `owner/repo#123` form. PR URLs are rejected.
 */
export function parseIssueReference(input: unknown): IssueRef | null {
	if (typeof input !== "string") return null;
	const raw = input.trim();
	if (raw === "") return null;
	const url = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)(?:[/?#].*)?$/iu.exec(raw);
	if (url) return build(url[1]!, url[2]!, Number(url[3]!));
	const short = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/u.exec(raw);
	if (short) return build(short[1]!, short[2]!, Number(short[3]!));
	return null;
}
