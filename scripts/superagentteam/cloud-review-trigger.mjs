#!/usr/bin/env node
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import {
	CLOUD_REVIEW_SEAL_ROUND,
	parseCloudReviewCommentBody,
	parseCloudReviewMarker,
} from "./cloud-review.mjs";

const execFileAsync = promisify(execFile);

const CHECK_NAME = "Cloud Review";
const WORKFLOW_FILE = "cloud-review.yml";
const DEFAULT_BOT_LOGIN = "github-actions[bot]";
const REPO_PATTERN = /^[^/\s]+\/[^/\s]+$/u;
const PR_URL_PATTERN = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/iu;
const PR_SHORT_PATTERN = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/u;

export class CloudReviewTriggerError extends Error {
	constructor(code, message) {
		super(message);
		this.name = "CloudReviewTriggerError";
		this.code = code;
	}
}

function fail(code, message) {
	throw new CloudReviewTriggerError(code, message);
}

function errorMessage(error) {
	return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

export function parseTriggerArgs(argv) {
	const flags = {
		pr: undefined,
		repo: undefined,
		focus: "",
		force: false,
		dryRun: false,
		overrideSeal: false,
		help: false,
	};
	for (let index = 0; index < argv.length; index += 1) {
		const token = argv[index];
		if (token === "--help" || token === "-h") {
			flags.help = true;
			continue;
		}
		if (token === "--force") {
			flags.force = true;
			continue;
		}
		if (token === "--dry-run") {
			flags.dryRun = true;
			continue;
		}
		if (token === "--override-seal") {
			flags.overrideSeal = true;
			continue;
		}
		if (token === "--pr" || token === "--repo" || token === "--focus") {
			const value = argv[++index];
			if (value === undefined) fail("usage", `${token} requires a value`);
			if (token === "--pr") flags.pr = value;
			else if (token === "--repo") flags.repo = value;
			else flags.focus = value;
			continue;
		}
		fail("usage", `unknown argument: ${token}`);
	}
	if (!flags.help) {
		if (typeof flags.pr !== "string" || flags.pr.trim() === "") fail("usage", "--pr is required");
		if (flags.repo !== undefined && !REPO_PATTERN.test(flags.repo.trim())) {
			fail("usage", "--repo must be owner/repo");
		}
	}
	return flags;
}

export function parseGitHubRemote(remote) {
	const text = typeof remote === "string" ? remote.trim() : "";
	const https = /^https?:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u.exec(text);
	if (https) return `${https[1]}/${https[2]}`;
	const ssh = /^(?:ssh:\/\/git@|git@)github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/u.exec(text);
	if (ssh) return `${ssh[1]}/${ssh[2]}`;
	return null;
}

export function parsePrTarget(input, defaultRepo) {
	const raw = typeof input === "string" ? input.trim() : "";
	if (raw === "") fail("usage", "--pr is required");
	const url = PR_URL_PATTERN.exec(raw);
	if (url) {
		return {
			repo: `${url[1]}/${url[2]}`,
			number: Number(url[3]),
			url: `https://github.com/${url[1]}/${url[2]}/pull/${url[3]}`,
		};
	}
	const short = PR_SHORT_PATTERN.exec(raw);
	if (short) {
		return {
			repo: `${short[1]}/${short[2]}`,
			number: Number(short[3]),
			url: `https://github.com/${short[1]}/${short[2]}/pull/${short[3]}`,
		};
	}
	if (/^[1-9]\d*$/u.test(raw)) {
		if (typeof defaultRepo !== "string" || !REPO_PATTERN.test(defaultRepo)) {
			fail("usage", "numeric --pr requires --repo owner/repo or a resolvable git origin");
		}
		return {
			repo: defaultRepo,
			number: Number(raw),
			url: `https://github.com/${defaultRepo}/pull/${raw}`,
		};
	}
	fail("usage", "--pr must be a PR URL, owner/repo#N, or PR number");
}

async function defaultGhExec(args) {
	const { stdout } = await execFileAsync("gh", [...args], {
		encoding: "utf8",
		timeout: 30_000,
		maxBuffer: 16 * 1024 * 1024,
	});
	return stdout;
}

async function defaultGitExec(args) {
	const { stdout } = await execFileAsync("git", [...args], { encoding: "utf8", timeout: 15_000 });
	return stdout;
}

async function ghJson(execGh, args, code) {
	let stdout;
	try {
		stdout = await execGh(args);
	} catch (error) {
		fail(code, `gh ${args.join(" ")} failed: ${errorMessage(error)}`);
	}
	try {
		return JSON.parse(stdout);
	} catch {
		fail(code, `gh ${args.join(" ")} returned invalid JSON`);
	}
}

async function resolveDefaultRepo({ execGh, execGit }) {
	try {
		const remote = await execGit(["remote", "get-url", "origin"]);
		const parsed = parseGitHubRemote(remote);
		if (parsed) return parsed;
	} catch {
		// Fall through to gh repo view.
	}
	try {
		const view = JSON.parse(await execGh(["repo", "view", "--json", "nameWithOwner"]));
		if (typeof view?.nameWithOwner === "string" && REPO_PATTERN.test(view.nameWithOwner)) {
			return view.nameWithOwner;
		}
	} catch {
		// Fall through to the explicit error below.
	}
	fail("repo_unresolved", "cannot resolve repository; pass --repo owner/repo");
}

function collectCheckRuns(payload) {
	const pages = Array.isArray(payload) ? payload : [payload];
	const runs = [];
	for (const page of pages) {
		const entries = Array.isArray(page) ? page : Array.isArray(page?.check_runs) ? page.check_runs : [];
		for (const entry of entries) {
			if (entry && entry.name === CHECK_NAME) runs.push(entry);
		}
	}
	return runs;
}

function collectCommentPages(payload) {
	const pages = Array.isArray(payload) ? payload : [payload];
	const comments = [];
	for (const page of pages) {
		if (!Array.isArray(page)) continue;
		for (const entry of page) {
			if (!entry || typeof entry !== "object") continue;
			comments.push({
				id: String(entry.id ?? entry.node_id ?? ""),
				author: typeof entry.user?.login === "string" ? entry.user.login : "unknown",
				body: typeof entry.body === "string" ? entry.body : "",
				createdAt: typeof entry.created_at === "string" ? Date.parse(entry.created_at) : Number.NaN,
				url: typeof entry.html_url === "string" ? entry.html_url : undefined,
			});
		}
	}
	return comments;
}

function collectCloudReviewComments(comments, botLogin) {
	const results = [];
	let maxMarkerRound = 0;
	for (const comment of comments) {
		if (comment.author !== botLogin) continue;
		const marker = parseCloudReviewMarker(comment.body);
		if (marker) maxMarkerRound = Math.max(maxMarkerRound, marker.round);
		const parsed = parseCloudReviewCommentBody(comment.body);
		if (!parsed) continue;
		results.push({
			...parsed,
			commentId: comment.id,
			...(comment.url !== undefined ? { commentUrl: comment.url } : {}),
			createdAt: Number.isFinite(comment.createdAt) ? comment.createdAt : 0,
		});
	}
	return { results, maxMarkerRound };
}

export function decideCloudReviewTrigger({
	pr,
	checkRuns = [],
	cloudReviewComments = [],
	maxMarkerRound = 0,
	force = false,
	overrideSeal = false,
}) {
	const prLabel = `${pr.repo}#${pr.number}`;
	if (pr.state !== "open") {
		return { status: "blocked", pr: prLabel, headSha: pr.headSha, baseSha: pr.baseSha, reason: "pr_not_open" };
	}
	const running = checkRuns.find((run) => run?.status === "queued" || run?.status === "in_progress");
	if (running) {
		return {
			status: "already_running",
			pr: prLabel,
			headSha: pr.headSha,
			baseSha: pr.baseSha,
			...(running.details_url ? { runUrl: running.details_url } : {}),
			...(running.id !== undefined ? { runId: String(running.id) } : {}),
			reason: "cloud_review_check_in_progress",
		};
	}
	const maxResultRound = cloudReviewComments.reduce((max, comment) => Math.max(max, comment.round), 0);
	const maxRound = Math.max(maxMarkerRound, maxResultRound);
	if (maxRound >= CLOUD_REVIEW_SEAL_ROUND && !overrideSeal) {
		return {
			status: "blocked",
			pr: prLabel,
			headSha: pr.headSha,
			baseSha: pr.baseSha,
			round: maxRound,
			reason: "sealed_round_limit",
		};
	}
	const currentHead = pr.headSha.toLowerCase();
	const latestCurrentHead = cloudReviewComments
		.filter((comment) => comment.headSha === currentHead)
		.slice()
		.sort((left, right) => right.round - left.round || right.createdAt - left.createdAt)[0];
	const clean =
		latestCurrentHead !== undefined &&
		latestCurrentHead.coverage === "complete" &&
		latestCurrentHead.verdict === "approved" &&
		latestCurrentHead.blocking === 0;
	if (!force && clean) {
		return {
			status: "already_reviewed",
			pr: prLabel,
			headSha: pr.headSha,
			baseSha: pr.baseSha,
			round: latestCurrentHead.round,
			reason: "current_head_clean_result_exists",
		};
	}
	return {
		status: "triggered",
		pr: prLabel,
		headSha: pr.headSha,
		baseSha: pr.baseSha,
		round: maxRound + 1,
	};
}

async function resolveDefaultBranch({ repo, execGh }) {
	let stdout;
	try {
		stdout = await execGh(["api", `repos/${repo}`, "--jq", ".default_branch"]);
	} catch (error) {
		fail("default_branch_unresolved", `cannot resolve default branch for ${repo}: ${errorMessage(error)}`);
	}
	const branch = stdout.trim();
	if (branch === "") fail("default_branch_unresolved", `default branch for ${repo} is empty`);
	return branch;
}

async function findLatestDispatchRun({ repo, execGh, since }) {
	try {
		const stdout = await execGh([
			"run",
			"list",
			"-R",
			repo,
			"--workflow",
			WORKFLOW_FILE,
			"--event",
			"workflow_dispatch",
			"--limit",
			"10",
			"--json",
			"databaseId,url,createdAt,status",
		]);
		const runs = JSON.parse(stdout);
		if (!Array.isArray(runs)) return null;
		const candidates = runs
			.filter((run) => {
				const createdAt = Date.parse(run?.createdAt ?? "");
				return Number.isFinite(createdAt) && createdAt >= since - 15_000;
			})
			.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
		return candidates[0] ?? null;
	} catch {
		return null;
	}
}

export async function runCloudReviewTrigger({
	pr: prInput,
	repo,
	focus = "",
	force = false,
	dryRun = false,
	overrideSeal = false,
	botLogin = process.env.CLOUD_REVIEW_BOT_LOGIN ?? DEFAULT_BOT_LOGIN,
	execGh = defaultGhExec,
	execGit = defaultGitExec,
	clock = Date.now,
}) {
	const defaultRepo = repo !== undefined ? repo : await resolveDefaultRepo({ execGh, execGit });
	const target = parsePrTarget(prInput, defaultRepo);
	const prView = await ghJson(
		execGh,
		[
			"pr",
			"view",
			String(target.number),
			"-R",
			target.repo,
			"--json",
			"number,url,state,headRefOid,baseRefOid,isCrossRepository",
		],
		"pr_view_failed",
	);
	const state = typeof prView?.state === "string" ? prView.state.toLowerCase() : "unknown";
	const headSha = typeof prView?.headRefOid === "string" ? prView.headRefOid.toLowerCase() : "";
	const baseSha = typeof prView?.baseRefOid === "string" ? prView.baseRefOid.toLowerCase() : "";
	if (!/^[0-9a-f]{40}$/u.test(headSha) || !/^[0-9a-f]{40}$/u.test(baseSha)) {
		fail("pr_view_failed", "PR view did not return full head/base SHAs");
	}
	const pr = {
		repo: target.repo,
		number: target.number,
		url: typeof prView?.url === "string" ? prView.url : target.url,
		state,
		headSha,
		baseSha,
	};
	if (state !== "open") {
		return decideCloudReviewTrigger({ pr, force, overrideSeal });
	}
	const [checkPayload, commentPayload] = await Promise.all([
		ghJson(
			execGh,
			["api", "--paginate", "--slurp", `repos/${target.repo}/commits/${headSha}/check-runs?per_page=100`],
			"check_runs_failed",
		),
		ghJson(
			execGh,
			["api", "--paginate", "--slurp", `repos/${target.repo}/issues/${target.number}/comments`],
			"pr_comments_failed",
		),
	]);
	const checkRuns = collectCheckRuns(checkPayload);
	const comments = collectCommentPages(commentPayload);
	const { results: cloudReviewComments, maxMarkerRound } = collectCloudReviewComments(comments, botLogin);
	const decision = decideCloudReviewTrigger({
		pr,
		checkRuns,
		cloudReviewComments,
		maxMarkerRound,
		force,
		overrideSeal,
	});
	if (decision.status !== "triggered") return decision;
	if (dryRun) return { ...decision, dryRun: true, reason: "dry_run" };

	const defaultBranch = await resolveDefaultBranch({ repo: target.repo, execGh });
	const startedAt = clock();
	const dispatchArgs = [
		"workflow",
		"run",
		WORKFLOW_FILE,
		"-R",
		target.repo,
		"--ref",
		defaultBranch,
		"-f",
		`pr_number=${target.number}`,
		"-f",
		`round=${decision.round}`,
	];
	if (focus.trim() !== "") dispatchArgs.push("-f", `focus=${focus.trim()}`);
	try {
		await execGh(dispatchArgs);
	} catch (error) {
		fail("workflow_dispatch_failed", `gh workflow run failed: ${errorMessage(error)}`);
	}
	const run = await findLatestDispatchRun({ repo: target.repo, execGh, since: startedAt });
	return {
		...decision,
		ref: defaultBranch,
		...(run?.databaseId !== undefined ? { runId: String(run.databaseId) } : {}),
		...(typeof run?.url === "string" ? { runUrl: run.url } : {}),
	};
}

const HELP = `SuperAgentTeam cloud review trigger (F124)

Usage:
  npm run cloud-review:trigger -- --pr <owner/repo#N|url|number> [--repo owner/repo] [--focus "..."] [--force] [--dry-run] [--override-seal]

Flags:
  --pr              PR reference (URL, owner/repo#N, or numeric with --repo / git origin)
  --repo            default owner/repo when --pr is numeric (default: git origin, then gh repo view)
  --focus           optional review focus passed to the workflow
  --force           explicit new round even when the current HEAD already has a clean result
  --dry-run         evaluate dedupe/round/seal without dispatching the workflow
  --override-seal   operator-only: allow a new round after round >= ${CLOUD_REVIEW_SEAL_ROUND} seal

Output: JSON CloudReviewTriggerResult (triggered | already_running | already_reviewed | blocked).
`;

async function main(argv = process.argv.slice(2)) {
	const flags = parseTriggerArgs(argv);
	if (flags.help) {
		console.log(HELP);
		return;
	}
	const result = await runCloudReviewTrigger({
		pr: flags.pr,
		repo: flags.repo,
		focus: flags.focus,
		force: flags.force,
		dryRun: flags.dryRun,
		overrideSeal: flags.overrideSeal,
	});
	console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main().catch((error) => {
		const message = error instanceof CloudReviewTriggerError ? `${error.code}: ${error.message}` : String(error);
		console.error(message);
		process.exitCode = 1;
	});
}
