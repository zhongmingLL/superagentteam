import type { ProviderFailureDiagnostics, ProviderFailureReasonCode } from "@superagentteam/shared/types";

/** F078: automatic retries after the first attempt (1 + 3 = 4 attempts max). */
export const MAX_PROVIDER_AUTO_RETRIES = 3;

const MAX_EXCERPT_CHARS = 400;

export interface ProviderFailureClassification {
	reasonCode: ProviderFailureReasonCode;
	summary: string;
	hint: string;
	retryable: boolean;
	safeExcerpt?: string;
}

interface ReasonText {
	summary: string;
	hint: string;
	retryable: boolean;
}

const REASON_TEXT: Record<ProviderFailureReasonCode, ReasonText> = {
	auth_failed: {
		summary: "模型鉴权失败",
		hint: "检查账户 API Key 和权限；修好后点“重试”。这类错误不会自动重试。",
		retryable: false,
	},
	model_access_denied: {
		summary: "当前账户无权访问该模型",
		hint: "在 Settings 里更换账户或模型，或为该账户开通模型权限；修好后点“重试”。这类错误不会自动重试。",
		retryable: false,
	},
	model_not_found: {
		summary: "模型不存在或未开通",
		hint: "检查账户模型列表和 agent 的 defaultModel；修好后点“重试”。这类错误不会自动重试。",
		retryable: false,
	},
	invalid_config: {
		summary: "模型地址或 provider 配置无效",
		hint: "检查 API URL、provider 协议和账户配置；修好后点“重试”。这类错误不会自动重试。",
		retryable: false,
	},
	context_window_exceeded: {
		summary: "上下文超出模型上限",
		hint: "新建对话、缩短上下文或换更大上下文的模型；这类错误不会自动重试。",
		retryable: false,
	},
	incompatible_arguments: {
		summary: "模型调用参数不兼容",
		hint: "检查 provider 协议、CLI 版本和 agent 参数；这类错误不会自动重试。",
		retryable: false,
	},
	policy_reject: {
		summary: "模型侧内容策略拒绝",
		hint: "调整请求内容或换一个模型；这类错误不会自动重试。",
		retryable: false,
	},
	quota_exceeded: {
		summary: "账户配额或速率受限",
		hint: "稍后再试，或检查账户配额/限流设置。",
		retryable: true,
	},
	server_overloaded: {
		summary: "模型服务暂时过载",
		hint: "稍后再试；也可以换一个模型或账户。",
		retryable: true,
	},
	network_error: {
		summary: "网络连接失败",
		hint: "检查网络、代理和 API URL 是否可达；修好后可点“重试”。",
		retryable: true,
	},
	timeout: {
		summary: "模型响应超时",
		hint: "稍后再试；如果持续超时，换一个模型或缩短任务。",
		retryable: true,
	},
	stream_disconnected: {
		summary: "模型响应流中断",
		hint: "稍后再试；如果持续中断，检查网络或代理。",
		retryable: true,
	},
	provider_error: {
		summary: "模型调用失败",
		hint: "展开查看错误详情；可以点“重试”或更换模型。",
		retryable: true,
	},
};

interface ClassifierRule {
	reasonCode: ProviderFailureReasonCode;
	pattern: RegExp;
}

// Ordered most-specific first. The final fallback stays retryable but bounded.
const RULES: readonly ClassifierRule[] = [
	{
		reasonCode: "policy_reject",
		pattern: /flagged for possible cybersecurity risk|content[_ ]?policy|policy violation|moderation/i,
	},
	{
		reasonCode: "model_access_denied",
		pattern: /model_access_denied|no permission to access model|not authorized to access (?:the )?model/i,
	},
	{
		reasonCode: "auth_failed",
		pattern:
			/\b401\b|\b403\b|unauthorized|invalid api key|authentication failed|authentication required|forbidden|permission denied|profile is not authenticated/i,
	},
	{
		reasonCode: "model_not_found",
		pattern:
			/model.*not found|unknown model|no available channel for model|model.*not supported|deployment.*not found|neither planmodel nor requestedmodel specified/i,
	},
	{
		reasonCode: "context_window_exceeded",
		pattern:
			/context[_ ]?(?:length|window)|maximum context|context_length_exceeded|prompt too long|tokens? exceed|ran out of room|input tokens?.*exceeds/i,
	},
	{
		reasonCode: "incompatible_arguments",
		pattern: /unknown option|unrecognized argument|invalid argument|cannot combine|unsupported (?:argument|flag)/i,
	},
	{
		reasonCode: "invalid_config",
		pattern:
			/invalid (?:base )?url|err_invalid_url|unsupported protocol|error loading config|invalid transport|failed to parse config|config.*(?:invalid|malformed)|\b404\b|\b400\b/i,
	},
	{
		reasonCode: "quota_exceeded",
		pattern: /\b429\b|quota|rate limit|too many requests|usage limit|insufficient_quota/i,
	},
	{
		reasonCode: "server_overloaded",
		pattern:
			/\b5\d{2}\b|overloaded|server (?:error|busy)|service unavailable|bad gateway|gateway timeout|temporarily/i,
	},
	{
		reasonCode: "timeout",
		pattern: /timed? ?out|timeout|deadline exceeded|etimedout/i,
	},
	{
		reasonCode: "network_error",
		pattern:
			/econnreset|econnrefused|enotfound|eai_again|socket hang up|fetch failed|network error|connection (?:reset|refused|closed)|premature close/i,
	},
	{
		reasonCode: "stream_disconnected",
		pattern: /stream ended without finish_reason|stream disconnected|stream.*(?:ended|closed) before completion/i,
	},
];

function textOf(raw: unknown): string {
	if (typeof raw === "string") return raw;
	if (raw instanceof Error) return raw.message;
	if (raw === undefined || raw === null) return "";
	try {
		return JSON.stringify(raw);
	} catch {
		return String(raw);
	}
}

export function sanitizeProviderExcerpt(raw: unknown): string | undefined {
	let text = textOf(raw).replace(/\r\n?/g, "\n").trim();
	if (!text) return undefined;
	text = text
		.replace(/sk-[A-Za-z0-9_-]{16,}/g, "[redacted-key]")
		.replace(/(authorization\s*[:=]\s*)(?:(?:bearer|basic|digest|negotiate)\s+)?[^\s"',}]+/gi, "$1[redacted]")
		.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
		.replace(
			/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|secret|credentials?)\s*[:=]\s*["']?)[^"'\s,}]+/gi,
			"$1[redacted]",
		)
		.replace(/([?&](?:api[_-]?key|key|token|access_token|password|secret)=)[^&\s"']+/gi, "$1[redacted]")
		.replace(/(https?:\/\/[^?\s"']+)\?[^\s"']+/gi, "$1?<redacted>")
		.replace(/\/home\/[^/\s"']+/g, "~")
		.replace(/\/Users\/[^/\s"']+/g, "~")
		.replace(/\s+/g, " ")
		.trim();
	if (!text) return undefined;
	return text.length <= MAX_EXCERPT_CHARS ? text : `${text.slice(0, MAX_EXCERPT_CHARS - 1)}…`;
}

export function classifyProviderFailure(raw: unknown): ProviderFailureClassification {
	const text = textOf(raw);
	const matched = RULES.find((rule) => rule.pattern.test(text));
	const reasonCode = matched?.reasonCode ?? "provider_error";
	const reason = REASON_TEXT[reasonCode];
	const safeExcerpt = sanitizeProviderExcerpt(raw);
	return {
		reasonCode,
		summary: reason.summary,
		hint: reason.hint,
		retryable: reason.retryable,
		...(safeExcerpt ? { safeExcerpt } : {}),
	};
}

export function buildProviderFailureDiagnostics(input: {
	raw: unknown;
	attempt: number;
	autoRetries: number;
	maxAutoRetries?: number;
}): ProviderFailureDiagnostics {
	const classification = classifyProviderFailure(input.raw);
	return {
		reasonCode: classification.reasonCode,
		summary: classification.summary,
		hint: classification.hint,
		...(classification.safeExcerpt ? { safeExcerpt: classification.safeExcerpt } : {}),
		retryable: classification.retryable,
		attempt: Math.max(1, input.attempt),
		autoRetries: Math.max(0, input.autoRetries),
		maxAutoRetries: input.maxAutoRetries ?? MAX_PROVIDER_AUTO_RETRIES,
	};
}
