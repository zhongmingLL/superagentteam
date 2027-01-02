export function formatRelative(timestamp: number): string {
	const diff = Date.now() - timestamp;
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
	if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
	return new Intl.DateTimeFormat("zh-CN", { month: "short", day: "numeric" }).format(timestamp);
}

/** Compact, fixed-unit relative time for dense rows (1分前 / 1时前 / 1天前). */
export function formatRelativeCompact(timestamp: number, now = Date.now()): string {
	const diff = Math.max(0, now - timestamp);
	if (diff < 60_000) return "1分前";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}分前`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}时前`;
	if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}天前`;
	if (diff < 365 * 86_400_000) return `${Math.floor(diff / (30 * 86_400_000))}月前`;
	return `${Math.floor(diff / (365 * 86_400_000))}年前`;
}

/** Absolute local message timestamp: MM/DD HH:mm (e.g. 01/02 13:28). */
export function formatMessageTime(timestamp: number): string {
	const date = new Date(timestamp);
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	const hh = String(date.getHours()).padStart(2, "0");
	const mi = String(date.getMinutes()).padStart(2, "0");
	return `${mm}/${dd} ${hh}:${mi}`;
}

export function formatElapsed(startedAt: number, now = Date.now()): string {
	const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000));
	if (minutes < 1) return "不到 1 分";
	if (minutes < 60) return `${minutes} 分`;
	const hours = Math.floor(minutes / 60);
	return `${hours} 时`;
}
