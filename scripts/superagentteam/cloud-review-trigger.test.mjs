import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderCloudReviewComment } from "./cloud-review.mjs";
import {
	CloudReviewTriggerError,
	decideCloudReviewTrigger,
	parseGitHubRemote,
	parsePrTarget,
	parseTriggerArgs,
	runCloudReviewTrigger,
} from "./cloud-review-trigger.mjs";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const OLD_HEAD = "c".repeat(40);
const REPO = "acme/app";

function comment(id, body, author = "github-actions[bot]") {
	return { id, user: { login: author }, body, created_at: "2026-12-26T01:00:00Z", html_url: `https://github.com/${REPO}/pull/9#issuecomment-${id}` };
}

function reviewComment(round, { headSha = HEAD, verdict = "changes_requested", coverage = "complete" } = {}) {
	const findings =
		verdict === "changes_requested"
			? [{ severity: "P1", stance: "fix", summary: "blocking gap" }]
			: [];
	return renderCloudReviewComment({
		meta: { prNumber: 9, baseSha: BASE, headSha },
		result: { verdict, summary: "summary", findings },
		model: "reviewer-model",
		coverage: { complete: coverage === "complete" },
		round,
		runId: `run-${round}`,
	});
}

function pr(state = "open", overrides = {}) {
	return { repo: REPO, number: 9, url: `https://github.com/${REPO}/pull/9`, state, headSha: HEAD, baseSha: BASE, ...overrides };
}

function view(overrides = {}) {
	return {
		number: 9,
		url: `https://github.com/${REPO}/pull/9`,
		state: "OPEN",
		headRefOid: HEAD,
		baseRefOid: BASE,
		isCrossRepository: false,
		...overrides,
	};
}

async function expectCode(fn, code) {
	await assert.rejects(fn, (error) => {
		assert.ok(error instanceof CloudReviewTriggerError, `expected CloudReviewTriggerError, got ${error}`);
		assert.equal(error.code, code);
		return true;
	});
}

describe("F124 cloud review trigger CLI", () => {
	it("parses arguments, PR targets, and GitHub remotes", () => {
		assert.deepEqual(parseTriggerArgs(["--pr", "acme/app#9", "--focus", "security", "--force", "--dry-run"]), {
			pr: "acme/app#9",
			repo: undefined,
			focus: "security",
			force: true,
			dryRun: true,
			overrideSeal: false,
			help: false,
		});
		assert.throws(() => parseTriggerArgs([]), /--pr is required/u);
		assert.throws(() => parseTriggerArgs(["--pr", "9", "--repo", "bad"]), /--repo must be owner\/repo/u);

		assert.deepEqual(parsePrTarget("https://github.com/acme/app/pull/9", undefined), {
			repo: REPO,
			number: 9,
			url: `https://github.com/${REPO}/pull/9`,
		});
		assert.deepEqual(parsePrTarget("acme/app#12", undefined).number, 12);
		assert.deepEqual(parsePrTarget("7", REPO), { repo: REPO, number: 7, url: `https://github.com/${REPO}/pull/7` });
		assert.throws(() => parsePrTarget("7", undefined), /numeric --pr requires/u);
		assert.throws(() => parsePrTarget("not-a-pr", REPO), /--pr must be/u);

		assert.equal(parseGitHubRemote("https://github.com/zhongmingLL/superagentteam.git"), "zhongmingLL/superagentteam");
		assert.equal(parseGitHubRemote("git@github.com:zhongmingLL/superagentteam.git"), "zhongmingLL/superagentteam");
		assert.equal(parseGitHubRemote("https://example.com/acme/app.git"), null);
	});

	it("decides dedupe, forced rounds, and the 5-round seal", () => {
		assert.deepEqual(decideCloudReviewTrigger({ pr: pr("closed") }), {
			status: "blocked",
			pr: `${REPO}#9`,
			headSha: HEAD,
			baseSha: BASE,
			reason: "pr_not_open",
		});

		const running = decideCloudReviewTrigger({
			pr: pr(),
			checkRuns: [{ id: 77, name: "Cloud Review", status: "in_progress", details_url: "https://github.com/acme/app/actions/runs/77" }],
		});
		assert.deepEqual(running, {
			status: "already_running",
			pr: `${REPO}#9`,
			headSha: HEAD,
			baseSha: BASE,
			runId: "77",
			runUrl: "https://github.com/acme/app/actions/runs/77",
			reason: "cloud_review_check_in_progress",
		});

		const cleanComment = { headSha: HEAD, round: 2, verdict: "approved", coverage: "complete", blocking: 0, createdAt: 10 };
		const reviewed = decideCloudReviewTrigger({ pr: pr(), cloudReviewComments: [cleanComment] });
		assert.equal(reviewed.status, "already_reviewed");
		assert.equal(reviewed.round, 2);

		const forced = decideCloudReviewTrigger({ pr: pr(), cloudReviewComments: [cleanComment], force: true });
		assert.equal(forced.status, "triggered");
		assert.equal(forced.round, 3);

		const dirty = decideCloudReviewTrigger({
			pr: pr(),
			cloudReviewComments: [{ ...cleanComment, headSha: OLD_HEAD }],
		});
		assert.equal(dirty.status, "triggered");
		assert.equal(dirty.round, 3);

		const sealed = decideCloudReviewTrigger({
			pr: pr(),
			cloudReviewComments: [{ ...cleanComment, round: 5, verdict: "changes_requested", blocking: 1 }],
		});
		assert.equal(sealed.status, "blocked");
		assert.equal(sealed.reason, "sealed_round_limit");
		assert.equal(sealed.round, 5);

		const overridden = decideCloudReviewTrigger({
			pr: pr(),
			cloudReviewComments: [{ ...cleanComment, round: 5, verdict: "changes_requested", blocking: 1 }],
			overrideSeal: true,
		});
		assert.equal(overridden.status, "triggered");
		assert.equal(overridden.round, 6);
	});

	it("dispatches with round/focus and reports the created workflow run", async () => {
		const calls = [];
		const execGh = async (args) => {
			calls.push(args);
			const joined = args.join(" ");
			if (joined.startsWith("pr view")) return JSON.stringify(view());
			if (joined.includes("/check-runs")) return JSON.stringify([{ total_count: 0, check_runs: [] }]);
			if (joined.includes("/issues/9/comments")) return JSON.stringify([[]]);
			if (joined.startsWith("api repos/acme/app --jq")) return "superagentteam-work\n";
			if (joined.startsWith("workflow run")) return "";
			if (joined.startsWith("run list")) {
				return JSON.stringify([
					{ databaseId: 9001, url: "https://github.com/acme/app/actions/runs/9001", createdAt: new Date(Date.now()).toISOString(), status: "queued" },
				]);
			}
			throw new Error(`unexpected gh args: ${joined}`);
		};
		const result = await runCloudReviewTrigger({
			pr: "acme/app#9",
			focus: "security boundary",
			execGh,
			clock: () => Date.now(),
		});
		assert.equal(result.status, "triggered");
		assert.equal(result.round, 1);
		assert.equal(result.ref, "superagentteam-work");
		assert.equal(result.runId, "9001");
		const dispatch = calls.find((args) => args[0] === "workflow" && args[1] === "run");
		assert.ok(dispatch);
		assert.ok(dispatch.includes("round=1"));
		assert.ok(dispatch.includes("focus=security boundary"));
		assert.ok(dispatch.includes("pr_number=9"));
		assert.ok(dispatch.includes("superagentteam-work"));
	});

	it("does not dispatch when a check is running, clean result exists, or sealed", async () => {
		const makeExec = ({ checkRuns = [], comments = [] }) => async (args) => {
			const joined = args.join(" ");
			if (joined.startsWith("pr view")) return JSON.stringify(view());
			if (joined.includes("/check-runs")) return JSON.stringify([{ check_runs: checkRuns }]);
			if (joined.includes("/issues/9/comments")) return JSON.stringify([comments]);
			if (joined.startsWith("workflow run")) throw new Error("must not dispatch");
			throw new Error(`unexpected gh args: ${joined}`);
		};

		const running = await runCloudReviewTrigger({
			pr: "acme/app#9",
			execGh: makeExec({
				checkRuns: [{ id: 5, name: "Cloud Review", status: "queued" }],
			}),
		});
		assert.equal(running.status, "already_running");

		const clean = await runCloudReviewTrigger({
			pr: "acme/app#9",
			execGh: makeExec({ comments: [comment(1, reviewComment(1, { verdict: "approved" }))] }),
		});
		assert.equal(clean.status, "already_reviewed");

		const sealed = await runCloudReviewTrigger({
			pr: "acme/app#9",
			execGh: makeExec({ comments: [comment(1, reviewComment(5))] }),
		});
		assert.equal(sealed.status, "blocked");
		assert.equal(sealed.reason, "sealed_round_limit");
	});

	it("supports dry-run, numeric --pr via git origin, and operator seal override", async () => {
		let dispatched = false;
		const execGh = async (args) => {
			const joined = args.join(" ");
			if (joined.startsWith("pr view")) return JSON.stringify(view());
			if (joined.includes("/check-runs")) return JSON.stringify([{ check_runs: [] }]);
			if (joined.includes("/issues/9/comments")) {
				return JSON.stringify([[comment(1, reviewComment(5)), comment(2, reviewComment(2))]]);
			}
			if (joined.startsWith("api repos/acme/app --jq")) return "superagentteam-work\n";
			if (joined.startsWith("workflow run")) {
				dispatched = true;
				return "";
			}
			if (joined.startsWith("run list")) return "[]";
			throw new Error(`unexpected gh args: ${joined}`);
		};
		const executed = [];
		const execGit = async (args) => {
			executed.push(args);
			return "https://github.com/acme/app.git\n";
		};

		const dry = await runCloudReviewTrigger({ pr: "9", execGh, execGit, dryRun: true, overrideSeal: true });
		assert.equal(dry.status, "triggered");
		assert.equal(dry.round, 6);
		assert.equal(dry.dryRun, true);
		assert.equal(dispatched, false);
		assert.deepEqual(executed, [["remote", "get-url", "origin"]]);

		const overridden = await runCloudReviewTrigger({ pr: "9", execGh, execGit, overrideSeal: true });
		assert.equal(overridden.status, "triggered");
		assert.equal(overridden.round, 6);
		assert.equal(dispatched, true);
	});

	it("fails closed on unavailable PR truth and invalid arguments", async () => {
		await expectCode(
			() =>
				runCloudReviewTrigger({
					pr: "acme/app#9",
					execGh: async () => {
						throw new Error("gh unavailable");
					},
				}),
			"pr_view_failed",
		);
		await expectCode(
			() =>
				runCloudReviewTrigger({
					pr: "acme/app#9",
					execGh: async (args) => {
						if (args[0] === "pr" && args[1] === "view") {
							return JSON.stringify(view({ headRefOid: "short" }));
						}
						throw new Error("unexpected");
					},
				}),
			"pr_view_failed",
		);
	});
});
