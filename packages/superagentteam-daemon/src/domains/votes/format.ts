import type { RichMessageExtra, VoteCloseReason, VoteView } from "@superagentteam/shared/types";

import type { VoteRecord } from "./store.ts";

export function tallyVotes(options: readonly string[], ballots: Record<string, string>): Record<string, number> {
	const tally = Object.fromEntries(options.map((option) => [option, 0])) as Record<string, number>;
	for (const option of Object.values(ballots)) {
		if (Object.hasOwn(tally, option)) tally[option] = (tally[option] ?? 0) + 1;
	}
	return tally;
}

function orderedBallots(record: VoteRecord): Record<string, string> {
	return Object.fromEntries(
		record.voters
			.filter((voter) => Object.hasOwn(record.ballots, voter))
			.map((voter) => [voter, record.ballots[voter]!]),
	);
}

export function toVoteView(record: VoteRecord): VoteView {
	const ballots = orderedBallots(record);
	const totalVotes = Object.keys(ballots).length;
	const pendingVoterIds = record.voters.filter((voter) => !Object.hasOwn(ballots, voter));
	return {
		voteId: record.voteId,
		threadId: record.threadId,
		question: record.question,
		options: [...record.options],
		voters: [...record.voters],
		anonymous: record.anonymous,
		status: record.status,
		...(record.closeReason ? { closeReason: record.closeReason } : {}),
		initiatedByAgentId: record.initiatedByAgentId,
		promptMessageId: record.promptMessageId,
		...(record.resultMessageId ? { resultMessageId: record.resultMessageId } : {}),
		deadlineAt: record.deadlineAt,
		createdAt: record.createdAt,
		...(record.closedAt !== null ? { closedAt: record.closedAt } : {}),
		totalVotes,
		pendingCount: record.voters.length - totalVotes,
		tally: tallyVotes(record.options, ballots),
		...(record.anonymous ? {} : { ballots, pendingVoterIds }),
	};
}

function optionLines(options: readonly string[]): string {
	return options.map((option, index) => `${index + 1}. ${option}`).join("\n");
}

export function buildVotePrompt(record: VoteRecord): { content: string; rich: RichMessageExtra } {
	const deadline = new Date(record.deadlineAt).toISOString();
	const content = [
		`[Vote] ${record.question}`,
		"",
		"Options:",
		optionLines(record.options),
		"",
		`Voters: ${record.voters.join(", ")}`,
		`Vote with superagentteam_cast_vote({ voteId: "${record.voteId}", option: "<one of the options>" }).`,
		`Closes when all voters vote or at ${deadline} (${record.anonymous ? "anonymous" : "named"} vote).`,
	].join("\n");
	const rich: RichMessageExtra = {
		v: 1,
		blocks: [
			{
				id: `vote-prompt:${record.voteId}`,
				kind: "card",
				v: 1,
				title: `投票：${record.question}`,
				bodyMarkdown: `**选项**\n${optionLines(record.options)}\n\n请使用 \`superagentteam_cast_vote\` 投票。`,
				tone: "info",
				fields: [
					{ label: "Vote ID", value: record.voteId },
					{ label: "投票人", value: record.voters.join(", ") },
					{ label: "截止", value: deadline },
					{ label: "匿名", value: record.anonymous ? "是" : "否" },
				],
			},
		],
	};
	return { content, rich };
}

export function buildVoteResult(
	record: VoteRecord,
	reason: VoteCloseReason,
): { content: string; rich: RichMessageExtra } {
	const ballots = orderedBallots(record);
	const totalVotes = Object.keys(ballots).length;
	const tally = tallyVotes(record.options, ballots);
	const statusText = reason === "all_voted" ? "全员已投票" : "超时结束";
	const tallyLines = record.options
		.map((option) => {
			const count = tally[option] ?? 0;
			const percent = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
			return `- ${option}: ${count} 票 (${percent}%)`;
		})
		.join("\n");
	const ballotLines = record.anonymous
		? []
		: record.voters.filter((voter) => Object.hasOwn(ballots, voter)).map((voter) => `- ${voter}: ${ballots[voter]}`);
	const pendingVoters = record.voters.filter((voter) => !Object.hasOwn(ballots, voter));
	const bodyParts = [
		`${statusText} · ${totalVotes}/${record.voters.length} 票 · ${record.anonymous ? "匿名投票" : "实名投票"}`,
		"",
		tallyLines,
	];
	if (ballotLines.length > 0) bodyParts.push("", "投票明细：", ...ballotLines);
	if (!record.anonymous && pendingVoters.length > 0) bodyParts.push("", `未投票：${pendingVoters.join(", ")}`);
	const bodyMarkdown = bodyParts.join("\n");
	const content = `投票结果：${record.question}\n\n${bodyMarkdown}`;
	const rich: RichMessageExtra = {
		v: 1,
		blocks: [
			{
				id: `vote-result:${record.voteId}`,
				kind: "card",
				v: 1,
				title: `投票结果：${record.question}`,
				bodyMarkdown,
				tone: "info",
				fields: [
					{ label: "状态", value: statusText },
					{ label: "参与", value: `${totalVotes}/${record.voters.length}` },
					{ label: "Vote ID", value: record.voteId },
				],
			},
		],
	};
	return { content, rich };
}
