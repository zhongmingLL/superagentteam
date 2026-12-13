import type { MessageView } from "@/domains/chat/api";
import type { ThreadView } from "@/domains/thread/api";

export type SelectionExportFormat = "md" | "txt" | "png";

export type SelectionSender = (message: MessageView) => string;

const FALLBACK_CONTENT = "（无文字内容）";
const MAX_IMAGE_HEIGHT = 16_000;
const IMAGE_WIDTH = 720;
const IMAGE_PADDING = 32;
const IMAGE_DPR = 2;

function pad(value: number): string {
	return value.toString().padStart(2, "0");
}

export function formatSelectionTime(timestamp: number): string {
	const date = new Date(timestamp);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function selectionBody(message: MessageView): string {
	return message.content.trim() === "" ? FALLBACK_CONTENT : message.content.trim();
}

export function formatSelectionMarkdown(
	thread: Pick<ThreadView, "id" | "title">,
	messages: readonly MessageView[],
	senderOf: SelectionSender,
): string {
	const lines = [
		`# 精选聊天记录: ${thread.title || "未命名对话"}`,
		"",
		`- **来源 Thread**: ${thread.id}`,
		`- **消息数**: ${messages.length}`,
		"",
		"---",
		"",
	];
	for (const message of messages) {
		lines.push(`[${formatSelectionTime(message.timestamp)} ${senderOf(message)}]`);
		lines.push(selectionBody(message));
		lines.push(`*[来源消息: ${message.id}]*`, "");
	}
	lines.push("---", `*导出时间: ${formatSelectionTime(Date.now())}*`);
	return lines.join("\n");
}

export function formatSelectionText(
	thread: Pick<ThreadView, "id" | "title">,
	messages: readonly MessageView[],
	senderOf: SelectionSender,
): string {
	const lines = [
		`精选聊天记录: ${thread.title || "未命名对话"}`,
		"",
		`来源 Thread: ${thread.id}`,
		`消息数: ${messages.length}`,
		"",
		"---",
		"",
	];
	for (const message of messages) {
		lines.push(`[${formatSelectionTime(message.timestamp)} ${senderOf(message)}]`);
		lines.push(selectionBody(message));
		lines.push(`[来源消息: ${message.id}]`, "");
	}
	lines.push("---", `导出时间: ${formatSelectionTime(Date.now())}`);
	return lines.join("\n");
}

function safeFilenamePart(value: string): string {
	return (
		value
			.replace(/[\\/:*?"<>|\s]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "selection"
	);
}

function timestampSuffix(): string {
	return formatSelectionTime(Date.now()).replace(/[-: ]/g, "");
}

export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = filename;
	anchor.click();
	URL.revokeObjectURL(url);
}

export function exportSelectionText(
	format: "md" | "txt",
	thread: Pick<ThreadView, "id" | "title">,
	messages: readonly MessageView[],
	senderOf: SelectionSender,
): void {
	const text =
		format === "md"
			? formatSelectionMarkdown(thread, messages, senderOf)
			: formatSelectionText(thread, messages, senderOf);
	const mime = format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
	downloadBlob(
		new Blob([text], { type: mime }),
		`${safeFilenamePart(thread.title || "selection")}-${timestampSuffix()}.${format}`,
	);
}

function wrapLines(context: CanvasRenderingContext2D, text: string, maxWidth: number, font: string): string[] {
	context.font = font;
	const lines: string[] = [];
	for (const paragraph of text.split("\n")) {
		if (paragraph === "") {
			lines.push("");
			continue;
		}
		let line = "";
		for (const character of paragraph) {
			const next = line + character;
			if (line !== "" && context.measureText(next).width > maxWidth) {
				lines.push(line);
				line = character;
			} else {
				line = next;
			}
		}
		if (line !== "") lines.push(line);
	}
	return lines;
}

function roundedRect(
	context: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
): void {
	if (typeof context.roundRect === "function") {
		context.beginPath();
		context.roundRect(x, y, width, height, radius);
		return;
	}
	context.beginPath();
	context.rect(x, y, width, height);
}

export async function exportSelectionImage(
	thread: Pick<ThreadView, "id" | "title">,
	messages: readonly MessageView[],
	senderOf: SelectionSender,
): Promise<void> {
	const canvas = document.createElement("canvas");
	const context = canvas.getContext("2d");
	if (!context) throw new Error("当前浏览器不支持导出长图");

	const titleFont = "600 18px Inter, system-ui, sans-serif";
	const metaFont = "600 12px Inter, system-ui, sans-serif";
	const bodyFont = "13px Inter, system-ui, sans-serif";
	const contentWidth = IMAGE_WIDTH - IMAGE_PADDING * 2 - 28;
	const blocks = messages.map((message) => ({
		sender: senderOf(message),
		time: formatSelectionTime(message.timestamp),
		body: wrapLines(context, selectionBody(message), contentWidth, bodyFont),
	}));

	const titleLines = wrapLines(context, `精选聊天记录 · ${thread.title || "未命名对话"}`, contentWidth, titleFont);
	let height = IMAGE_PADDING + titleLines.length * 28 + 26;
	for (const block of blocks) {
		height += 54 + block.body.length * 20 + 18;
	}
	height += IMAGE_PADDING;
	if (height > MAX_IMAGE_HEIGHT) throw new Error("所选消息过多，长图会超出高度限制；请减少选择后重试");

	canvas.width = IMAGE_WIDTH * IMAGE_DPR;
	canvas.height = height * IMAGE_DPR;
	context.scale(IMAGE_DPR, IMAGE_DPR);
	context.fillStyle = "#f8fafc";
	context.fillRect(0, 0, IMAGE_WIDTH, height);

	let y = IMAGE_PADDING;
	context.fillStyle = "#0f172a";
	context.font = titleFont;
	for (const line of titleLines) {
		context.fillText(line, IMAGE_PADDING, y + 18);
		y += 28;
	}
	context.font = "11px Inter, system-ui, sans-serif";
	context.fillStyle = "#64748b";
	context.fillText(`来源 Thread: ${thread.id} · ${messages.length} 条消息`, IMAGE_PADDING, y + 8);
	y += 26;

	for (const block of blocks) {
		const blockHeight = 54 + block.body.length * 20 + 18;
		roundedRect(context, IMAGE_PADDING, y, IMAGE_WIDTH - IMAGE_PADDING * 2, blockHeight, 12);
		context.fillStyle = "#ffffff";
		context.fill();
		context.strokeStyle = "#e2e8f0";
		context.lineWidth = 1;
		context.stroke();

		context.fillStyle = "#0f172a";
		context.font = metaFont;
		context.fillText(block.sender, IMAGE_PADDING + 16, y + 22);
		const senderWidth = context.measureText(block.sender).width;
		context.fillStyle = "#94a3b8";
		context.font = "10px Inter, system-ui, sans-serif";
		context.fillText(block.time, IMAGE_PADDING + 16 + senderWidth + 8, y + 22);

		context.fillStyle = "#334155";
		context.font = bodyFont;
		let lineY = y + 44;
		for (const line of block.body) {
			context.fillText(line, IMAGE_PADDING + 16, lineY);
			lineY += 20;
		}
		y += blockHeight + 12;
	}

	context.fillStyle = "#94a3b8";
	context.font = "10px Inter, system-ui, sans-serif";
	context.fillText(`由 SuperAgentTeam 导出 · ${formatSelectionTime(Date.now())}`, IMAGE_PADDING, height - 16);

	const blob = await new Promise<Blob>((resolve, reject) => {
		canvas.toBlob((value) => {
			if (value) resolve(value);
			else reject(new Error("长图生成失败"));
		}, "image/png");
	});
	downloadBlob(blob, `${safeFilenamePart(thread.title || "selection")}-${timestampSuffix()}.png`);
}
