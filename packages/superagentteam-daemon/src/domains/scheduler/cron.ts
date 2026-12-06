// F086: minimal 5-field cron parser for the scheduled trigger engine.
// Supports *, numbers, ranges, lists and /step. DOM/DOW use the standard
// "either field may match when both are restricted" rule. DST fall-back can
// produce two UTC instants for the same local wall clock; the scheduler treats
// them as distinct fire slots (documented v1 limitation).

const MINUTE_MS = 60_000;
const MAX_SEARCH_MINUTES = 366 * 24 * 60;

export class CronError extends Error {
	readonly code = "scheduler_invalid_cron";
	constructor(message: string) {
		super(message);
		this.name = "CronError";
	}
}

export interface CronField {
	readonly values: ReadonlySet<number>;
	readonly wildcard: boolean;
}

export interface CronSpec {
	readonly minute: CronField;
	readonly hour: CronField;
	readonly dayOfMonth: CronField;
	readonly month: CronField;
	readonly dayOfWeek: CronField;
}

interface FieldParseOptions {
	readonly min: number;
	readonly max: number;
	readonly normalize?: (value: number) => number;
}

function parseNumeric(raw: string, options: FieldParseOptions, field: string): number {
	if (!/^\d+$/u.test(raw)) throw new CronError(`${field}: invalid number "${raw}"`);
	const value = Number(raw);
	if (value < options.min || value > options.max) {
		throw new CronError(`${field}: ${value} outside ${options.min}-${options.max}`);
	}
	return options.normalize ? options.normalize(value) : value;
}

function addRange(values: Set<number>, start: number, end: number, step: number, field: string): void {
	if (start > end) throw new CronError(`${field}: range ${start}-${end} is descending`);
	for (let value = start; value <= end; value += step) values.add(value);
}

function parseField(raw: string, options: FieldParseOptions, field: string): CronField {
	const wildcard = raw === "*";
	const values = new Set<number>();
	for (const part of raw.split(",")) {
		if (part === "") throw new CronError(`${field}: empty list item`);
		const pieces = part.split("/");
		if (pieces.length > 2) throw new CronError(`${field}: invalid step "${part}"`);
		const base = pieces[0];
		const stepRaw = pieces[1];
		if (base === undefined || base === "") throw new CronError(`${field}: invalid item "${part}"`);
		const step = stepRaw === undefined ? 1 : parseNumeric(stepRaw, { min: 1, max: 10_000 }, `${field} step`);
		if (base === "*") {
			addRange(values, options.min, options.max, step, field);
			continue;
		}
		const range = base.match(/^(\d+)-(\d+)$/u);
		if (range) {
			const start = parseNumeric(range[1]!, options, field);
			const end = parseNumeric(range[2]!, options, field);
			addRange(values, start, end, step, field);
			continue;
		}
		const single = parseNumeric(base, options, field);
		if (stepRaw === undefined) {
			values.add(single);
		} else {
			addRange(values, single, options.max, step, field);
		}
	}
	if (values.size === 0) throw new CronError(`${field}: no values`);
	return { values, wildcard };
}

export function parseCronExpression(expression: string): CronSpec {
	const parts = expression.trim().split(/\s+/u);
	if (parts.length !== 5) throw new CronError("cron expression must have exactly 5 fields");
	const [minute, hour, dayOfMonth, month, dayOfWeek] = parts as [string, string, string, string, string];
	return {
		minute: parseField(minute, { min: 0, max: 59 }, "minute"),
		hour: parseField(hour, { min: 0, max: 23 }, "hour"),
		dayOfMonth: parseField(dayOfMonth, { min: 1, max: 31 }, "day-of-month"),
		month: parseField(month, { min: 1, max: 12 }, "month"),
		dayOfWeek: parseField(
			dayOfWeek,
			{ min: 0, max: 7, normalize: (value) => (value === 7 ? 0 : value) },
			"day-of-week",
		),
	};
}

export function validateTimezone(timezone: string): void {
	if (!timezone.trim()) throw new CronError("timezone is required");
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date());
	} catch {
		throw new CronError(`invalid timezone "${timezone}"`);
	}
}

interface LocalParts {
	month: number;
	day: number;
	hour: number;
	minute: number;
	dayOfWeek: number;
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function createFormatter(timezone: string): Intl.DateTimeFormat {
	return new Intl.DateTimeFormat("en-US", {
		timeZone: timezone,
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
		weekday: "short",
	});
}

function localParts(ms: number, formatter: Intl.DateTimeFormat): LocalParts {
	const parts = formatter.formatToParts(new Date(ms));
	const value = (type: string): string | undefined => parts.find((part) => part.type === type)?.value;
	const month = Number(value("month"));
	const day = Number(value("day"));
	const hourRaw = Number(value("hour"));
	const minute = Number(value("minute"));
	const weekdayRaw = value("weekday");
	const dayOfWeek = weekdayRaw === undefined ? Number.NaN : WEEKDAY[weekdayRaw];
	if (![month, day, hourRaw, minute, dayOfWeek].every((item) => Number.isFinite(item))) {
		throw new CronError("could not read local date parts");
	}
	return { month, day, hour: hourRaw === 24 ? 0 : hourRaw, minute, dayOfWeek };
}

function matches(spec: CronSpec, parts: LocalParts): boolean {
	if (!spec.minute.values.has(parts.minute)) return false;
	if (!spec.hour.values.has(parts.hour)) return false;
	if (!spec.month.values.has(parts.month)) return false;
	const domMatch = spec.dayOfMonth.values.has(parts.day);
	const dowMatch = spec.dayOfWeek.values.has(parts.dayOfWeek);
	const domRestricted = !spec.dayOfMonth.wildcard;
	const dowRestricted = !spec.dayOfWeek.wildcard;
	if (domRestricted && dowRestricted) return domMatch || dowMatch;
	if (domRestricted) return domMatch;
	if (dowRestricted) return dowMatch;
	return true;
}

/** First matching minute strictly after `afterMs`, or null if none within 366 days. */
export function nextCronFire(spec: CronSpec, timezone: string, afterMs: number): number | null {
	if (!Number.isFinite(afterMs)) throw new CronError("afterMs must be finite");
	validateTimezone(timezone);
	const formatter = createFormatter(timezone);
	let candidate = Math.floor(afterMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
	for (let index = 0; index < MAX_SEARCH_MINUTES; index += 1) {
		if (matches(spec, localParts(candidate, formatter))) return candidate;
		candidate += MINUTE_MS;
	}
	return null;
}
