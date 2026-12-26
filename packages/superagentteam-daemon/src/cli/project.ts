import { ensureProjectGovernance } from "../domains/sop-platform/project-bootstrap.ts";
import { ControlError } from "../shared/control/errors.ts";
import { flag, option, parseArgs } from "./args.ts";
import { writeJson, writeLine } from "./output.ts";

export function runProjectCommand(argv: readonly string[]): number {
	const args = parseArgs(argv, ["json", "dry-run"]);
	const [subcommand] = args.positionals;
	if (!subcommand || subcommand === "help") {
		writeLine("usage: superagentteam project bootstrap <project-path> [--dry-run] [--json]");
		return 0;
	}
	if (subcommand !== "bootstrap") {
		throw new ControlError("invalid_input", `unknown project command: ${subcommand}`);
	}
	const projectPath = option(args, "project-path") ?? args.positionals[1];
	if (!projectPath || projectPath.trim() === "") {
		throw new ControlError("invalid_input", "project path is required: project bootstrap <project-path>");
	}
	const result = ensureProjectGovernance(projectPath, {
		trigger: "manual",
		dryRun: flag(args, "dry-run"),
	});
	if (flag(args, "json")) {
		writeJson(result);
	} else {
		writeLine(`status: ${result.status}`);
		writeLine(`project: ${result.root} (${result.projectId || "unknown"})`);
		for (const action of result.actions) {
			const reason = action.reason ? ` (${action.reason})` : "";
			writeLine(`  ${action.action}: ${action.file}${reason}`);
		}
		for (const warning of result.warnings) writeLine(`warning: ${warning}`);
	}
	return result.profile === null ? 1 : 0;
}
