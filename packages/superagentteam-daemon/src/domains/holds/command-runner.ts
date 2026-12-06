import type { ChildProcess } from "node:child_process";
import * as cp from "node:child_process";
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";

import type { HoldCommand } from "@superagentteam/shared/types";

import type { HoldService } from "./service.ts";
import type { HoldStore } from "./store.ts";

const MAX_LOG_BYTES = 1 * 1024 * 1024;
const TAIL_BYTES = 8 * 1024;
const GRACE_MS = 5_000;
const SIG_TERM = "SIGTERM";
const SIG_FORCE = "SIGKILL";
const HOLD_ENV_ALLOW = ["PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "NODE_ENV"] as const;
const HOLD_ENV_PASSTHROUGH = "SUPERAGENTTEAM_HOLD_ENV_ALLOW";

export type RunProcess = (
	command: string,
	args: string[],
	options: {
		cwd: string;
		env: NodeJS.ProcessEnv;
		detached: boolean;
		stdio: ["ignore", "pipe", "pipe"];
		windowsHide: boolean;
	},
) => ChildProcess;

export interface HoldCommandRunnerDeps {
	store: HoldStore;
	holds: HoldService;
	dataDir: string;
	clock?: () => number;
	graceMs?: number;
	runProcess?: RunProcess;
}

interface ActiveCommand {
	child: ChildProcess;
	timeout: NodeJS.Timeout;
	grace: NodeJS.Timeout | null;
	pending: "cancelled" | "timed_out" | null;
	settled: boolean;
	logFd: number;
	logBytes: number;
	logTruncated: boolean;
	tail: Buffer;
	tailTruncated: boolean;
	startedAt: number;
}

/** Fresh env object: base allowlist + operator passthrough names only. */
export function buildHoldEnv(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const key of HOLD_ENV_ALLOW) {
		const value = source[key];
		if (value !== undefined) env[key] = value;
	}
	const passthrough = (source[HOLD_ENV_PASSTHROUGH] ?? "")
		.split(",")
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
	for (const key of new Set(passthrough)) {
		const value = source[key];
		if (value !== undefined) env[key] = value;
	}
	return env;
}

/** Linux process identity = pid + kernel starttime. Other platforms return null (never notify after restart). */
export function readProcessIdentity(pid: number): string | null {
	if (process.platform !== "linux") return null;
	try {
		const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
		const close = stat.lastIndexOf(")");
		if (close < 0) return null;
		const fields = stat
			.slice(close + 2)
			.trim()
			.split(/\s+/);
		const startTime = fields[19];
		return startTime ? `pid:${pid}:start:${startTime}` : null;
	} catch {
		return null;
	}
}

export function decodeOutputTail(buffer: Buffer, truncated: boolean): string {
	let start = 0;
	if (truncated) {
		while (start < Math.min(buffer.length, 3) && (buffer[start]! & 0xc0) === 0x80) start += 1;
	}
	const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer.subarray(start));
	return truncated && text.length > 0 ? `…${text}` : text;
}

function notifyGroup(pid: number, how: string): void {
	if (process.platform === "win32") {
		const later = cp.spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
			stdio: "ignore",
			windowsHide: true,
		});
		later.unref?.();
		return;
	}
	try {
		process.kill(-pid, how);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
	}
}

export class HoldCommandRunner {
	private readonly store: HoldStore;
	private readonly holds: HoldService;
	private readonly dataDir: string;
	private readonly clock: () => number;
	private readonly graceMs: number;
	private readonly runProcess: RunProcess;
	private readonly active = new Map<string, ActiveCommand>();

	constructor(deps: HoldCommandRunnerDeps) {
		this.store = deps.store;
		this.holds = deps.holds;
		this.dataDir = deps.dataDir;
		this.clock = deps.clock ?? Date.now;
		this.graceMs = Math.max(deps.graceMs ?? GRACE_MS, 0);
		this.runProcess = deps.runProcess ?? ((command, args, options) => cp.spawn(command, args, options));
	}

	/** Launch only a queued command; replay/terminal states are no-ops. */
	launch(commandJobId: string): boolean {
		const command = this.store.getCommand(commandJobId);
		if (!command || command.status !== "queued") return false;
		const logDir = join(this.dataDir, "hold-logs");
		mkdirSync(logDir, { recursive: true, mode: 0o700 });
		try {
			chmodSync(logDir, 0o700);
		} catch {
			// Best-effort permission tightening.
		}
		const logPath = join(logDir, `${commandJobId.replace(/[^A-Za-z0-9._-]/gu, "_")}.log`);
		const logFd = openSync(logPath, "a", 0o600);
		try {
			chmodSync(logPath, 0o600);
		} catch {
			// Best-effort permission tightening.
		}
		const now = this.clock();
		if (!this.store.markCommandRunning({ commandJobId, pid: null, processIdentity: null, logPath, now })) {
			closeSync(logFd);
			return false;
		}
		let child: ChildProcess;
		try {
			child = this.runProcess(command.argv[0]!, command.argv.slice(1), {
				cwd: command.cwd,
				env: buildHoldEnv(process.env),
				detached: process.platform !== "win32",
				stdio: ["ignore", "pipe", "pipe"],
				windowsHide: true,
			});
		} catch {
			closeSync(logFd);
			this.store.markCommandTerminal({ commandJobId, status: "failed", now: this.clock() });
			this.holds.failCommandHold(command.holdId, "hold_command_spawn_failed", this.clock(), "failed");
			return false;
		}
		const active: ActiveCommand = {
			child,
			timeout: setTimeout(() => this.endJob(commandJobId, "timed_out"), command.timeoutMs),
			grace: null,
			pending: null,
			settled: false,
			logFd,
			logBytes: 0,
			logTruncated: false,
			tail: Buffer.alloc(0),
			tailTruncated: false,
			startedAt: now,
		};
		active.timeout.unref?.();
		this.active.set(commandJobId, active);
		child.once("spawn", () => {
			const pid = child.pid ?? null;
			this.store.setCommandProcess(commandJobId, {
				pid,
				processIdentity: pid === null ? null : readProcessIdentity(pid),
				now: this.clock(),
			});
		});
		child.stdout?.on("data", (chunk: Buffer) => this.appendChunk(active, chunk));
		child.stderr?.on("data", (chunk: Buffer) => this.appendChunk(active, chunk));
		child.once("error", () => {
			if (active.settled) return;
			active.settled = true;
			this.cleanup(active);
			this.active.delete(commandJobId);
			this.store.markCommandTerminal({ commandJobId, status: "failed", now: this.clock() });
			this.holds.failCommandHold(command.holdId, "hold_command_spawn_failed", this.clock(), "failed");
		});
		child.once("close", (code) => this.finish(commandJobId, code, active));
		return true;
	}

	/** End a command for a hold; safe when the hold was already cancelled. */
	cancelByHold(holdId: string): void {
		const command = this.store.getCommandByHold(holdId);
		if (!command) return;
		if (command.status === "queued") {
			this.store.markCommandTerminal({
				commandJobId: command.commandJobId,
				status: "cancelled",
				now: this.clock(),
				cancelled: true,
			});
			return;
		}
		if (command.status === "running") this.endJob(command.commandJobId, "cancelled");
	}

	/** Startup recovery: never arm again; queued/lost rows become visible terminal holds. */
	recover(now = this.clock()): void {
		for (const command of this.store.listCommandsByStatus(["queued", "running"])) {
			if (command.status === "running" && command.pid !== null && command.processIdentity !== null) {
				const identity = readProcessIdentity(command.pid);
				if (identity !== null && identity === command.processIdentity) {
					try {
						notifyGroup(command.pid, SIG_TERM);
						const later = setTimeout(() => {
							try {
								notifyGroup(command.pid!, SIG_FORCE);
							} catch {
								// Process already gone.
							}
						}, this.graceMs);
						later.unref?.();
					} catch {
						// Identity matched but the process is already gone; leave it alone.
					}
				}
			}
			this.holds.failCommandHold(command.holdId, "hold_command_runner_lost_process_may_still_run", now, "lost");
		}
	}

	getCommand(holdId: string): HoldCommand | null {
		return this.store.getCommandByHold(holdId);
	}

	private appendChunk(active: ActiveCommand, chunk: Buffer): void {
		const remaining = MAX_LOG_BYTES - active.logBytes;
		if (remaining > 0) {
			const slice = chunk.subarray(0, remaining);
			try {
				writeSync(active.logFd, slice);
			} catch {
				// A log write failure must not pretend the process failed.
			}
			active.logBytes += slice.length;
			if (slice.length < chunk.length) active.logTruncated = true;
		} else {
			active.logTruncated = true;
		}
		active.tail = Buffer.concat([active.tail, chunk]);
		if (active.tail.length > TAIL_BYTES) {
			active.tail = active.tail.subarray(active.tail.length - TAIL_BYTES);
			active.tailTruncated = true;
		}
	}

	private endJob(commandJobId: string, kind: "cancelled" | "timed_out"): void {
		const command = this.store.getCommand(commandJobId);
		if (!command || (command.status !== "queued" && command.status !== "running")) return;
		const active = this.active.get(commandJobId);
		if (!active) {
			if (command.status === "queued") {
				this.store.markCommandTerminal({
					commandJobId,
					status: kind === "timed_out" ? "timed_out" : "cancelled",
					now: this.clock(),
					timedOut: kind === "timed_out",
					cancelled: kind === "cancelled",
				});
			}
			return;
		}
		if (active.pending !== null) return;
		active.pending = kind;
		const pid = active.child.pid;
		if (pid === undefined) return;
		try {
			notifyGroup(pid, SIG_TERM);
		} catch {
			// Process already gone; close handler will settle.
		}
		active.grace = setTimeout(() => {
			try {
				notifyGroup(pid, SIG_FORCE);
			} catch {
				// Process already gone.
			}
		}, this.graceMs);
		active.grace.unref?.();
	}

	private finish(commandJobId: string, exitCode: number | null, active: ActiveCommand): void {
		if (active.settled) return;
		active.settled = true;
		this.cleanup(active);
		this.active.delete(commandJobId);
		const command = this.store.getCommand(commandJobId);
		if (!command) return;
		const now = this.clock();
		const durationMs = now - active.startedAt;
		if (command.status === "cancelled") {
			this.store.recordCommandExit(commandJobId, { exitCode, durationMs, now });
			return;
		}
		const status = active.pending ?? "completed";
		const outputTail = decodeOutputTail(active.tail, active.tailTruncated);
		const changed = this.store.markCommandTerminal({
			commandJobId,
			status,
			now,
			exitCode,
			timedOut: status === "timed_out",
			cancelled: status === "cancelled",
			durationMs,
			outputTail,
			outputTruncated: active.tailTruncated || active.logTruncated,
		});
		if (!changed) {
			this.store.recordCommandExit(commandJobId, { exitCode, durationMs, now });
			return;
		}
		if (status === "cancelled") return;
		const hold = this.store.get(command.holdId);
		if (!hold || hold.status !== "active") return;
		try {
			this.holds.wake({
				holdId: hold.holdId,
				triggerId: hold.schedulerTriggerId ?? `sched:hold:${hold.holdId}`,
				runId: `command:${commandJobId}`,
				now,
			});
		} catch {
			this.holds.failCommandHold(hold.holdId, "hold_command_wake_failed", now, "failed");
		}
	}

	private cleanup(active: ActiveCommand): void {
		clearTimeout(active.timeout);
		if (active.grace) clearTimeout(active.grace);
		try {
			closeSync(active.logFd);
		} catch {
			// Best effort.
		}
	}
}
