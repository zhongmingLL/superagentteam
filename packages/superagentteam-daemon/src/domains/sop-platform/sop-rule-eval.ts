import type { SopRuleEvalResult, StoredMessage, WorkflowRuleEvaluation } from "@superagentteam/shared/types";

export interface SopEvalCommand {
	command: string;
	isError?: boolean;
	messageId?: string;
	at?: number;
}

export interface SopEvalTrace {
	commands: SopEvalCommand[];
}

export interface SopRuleLike {
	readonly id: string;
	readonly stage: string;
	readonly kind: "hard_rule" | "pitfall";
	readonly severity: "blocker" | "warn" | "info";
	readonly predicate: {
		readonly type: string;
		readonly must_match?: string;
		readonly reason?: string;
	};
}

const SHELL_TOOL_NAMES = new Set(["bash", "powershell"]);
const MAX_TRACE_COMMANDS = 200;

export function extractCommandTrace(messages: readonly StoredMessage[]): SopEvalCommand[] {
	const commands: SopEvalCommand[] = [];
	for (const message of messages) {
		for (const event of message.toolEvents ?? []) {
			if (event.status !== "completed" || !SHELL_TOOL_NAMES.has(event.name)) continue;
			const args = event.args;
			if (typeof args !== "object" || args === null) continue;
			const command = (args as { command?: unknown }).command;
			if (typeof command !== "string" || command.trim() === "") continue;
			commands.push({
				command,
				...(typeof event.isError === "boolean" ? { isError: event.isError } : {}),
				messageId: message.id,
				at: event.endedAt ?? event.at,
			});
		}
	}
	return commands.slice(-MAX_TRACE_COMMANDS);
}

export function evaluateSopRules(rules: readonly SopRuleLike[], trace: SopEvalTrace): SopRuleEvalResult[] {
	const results: SopRuleEvalResult[] = [];
	for (const rule of rules) {
		if (rule.predicate.type === "manual_only") continue;
		const base = {
			ruleId: rule.id,
			stage: rule.stage,
			kind: rule.kind,
			severity: rule.severity,
			predicateType: rule.predicate.type,
		};
		if (rule.predicate.type === "command_pattern") {
			const pattern = rule.predicate.must_match;
			if (typeof pattern !== "string" || pattern.trim() === "") {
				results.push({ ...base, status: "unknown", message: "command_pattern has no must_match pattern" });
				continue;
			}
			let regex: RegExp;
			try {
				regex = new RegExp(pattern);
			} catch {
				results.push({ ...base, status: "unknown", message: "command_pattern must_match is not a valid regex" });
				continue;
			}
			if (trace.commands.length === 0) {
				results.push({ ...base, status: "unknown", message: "no shell command trace in recent thread messages" });
				continue;
			}
			const matches = trace.commands.filter((command) => regex.test(command.command));
			if (matches.length === 0) {
				results.push({
					...base,
					status: "violation",
					message: `no recorded command matches ${pattern}`,
					evidence: [],
				});
				continue;
			}
			const succeeded = matches.filter((command) => command.isError === false);
			if (succeeded.length > 0) {
				results.push({
					...base,
					status: "pass",
					message: `matched ${succeeded.length} successful command(s)`,
					evidence: succeeded.map((command) => command.command).slice(0, 5),
				});
				continue;
			}
			const failed = matches.filter((command) => command.isError === true);
			if (failed.length > 0) {
				results.push({
					...base,
					status: "violation",
					message: `matching command(s) failed (${failed.length})`,
					evidence: failed.map((command) => command.command).slice(0, 5),
				});
				continue;
			}
			results.push({
				...base,
				status: "unknown",
				message: "matching command recorded without isError status",
				evidence: matches.map((command) => command.command).slice(0, 5),
			});
			continue;
		}
		results.push({
			...base,
			status: "unknown",
			message: `no runtime evaluator for predicate type ${rule.predicate.type}`,
		});
	}
	return results;
}

export function buildWorkflowRuleEvaluation(
	definition: { readonly rules: readonly SopRuleLike[] },
	messages: readonly StoredMessage[],
	now = Date.now(),
): WorkflowRuleEvaluation {
	const commands = extractCommandTrace(messages);
	const rules = evaluateSopRules(Array.isArray(definition.rules) ? definition.rules : [], { commands });
	return { evaluatedAt: now, commandCount: commands.length, rules };
}
