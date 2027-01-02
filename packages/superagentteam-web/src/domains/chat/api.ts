import type {
	ApprovalCardExtra,
	ApprovalDecisionExtra,
	MessageAttachment,
	MessageAttachmentInput,
	MessageContent,
	MessageFrom,
	MessageLifecycle,
	RichMessageExtra,
	StoredToolEvent,
} from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface MessageView {
	id: string;
	threadId: string;
	type: "user" | "assistant" | "system" | "connector";
	from: MessageFrom;
	catId?: string;
	content: string;
	contentBlocks?: MessageContent[];
	toolEvents?: StoredToolEvent[];
	lifecycle?: MessageLifecycle;
	replyTo?: string;
	mentionsUser?: boolean;
	timestamp: number;
	updatedAt: number;
	thinking?: string;
	thinkingTruncated?: boolean;
	toolsTruncated?: boolean;
	extra?: {
		approval?: ApprovalCardExtra;
		approvalDecision?: ApprovalDecisionExtra;
		rich?: RichMessageExtra;
		crossPost?: { sourceThreadId: string; sourceTriggerMessageId?: string };
		multiMention?: {
			requestId?: string;
			status?: string;
			callbackTo?: string;
			targetAgentIds?: string[];
			responses?: Array<{
				targetAgentId: string;
				status: string;
				responseState?: string;
				responseMessageId?: string | null;
				reason?: string | null;
			}>;
			allFailed?: boolean;
		};
		targetAgentIds?: string[];
		producerTurnExecutionId?: string;
		attachments?: MessageAttachment[];
	} & Record<string, unknown>;
}

export interface MessageWindow {
	messages: MessageView[];
	hasMore: boolean;
	query_warnings?: string[];
}

export interface ListMessagesOptions {
	before?: string;
	limit?: number;
	lean?: boolean;
}

export interface SendMessageInput {
	threadId: string;
	content: string;
	idempotencyKey: string;
	targets?: string[];
	attachments?: MessageAttachmentInput[];
	replyTo?: string;
}

export interface SendMessageReceipt {
	status: "queued";
	userMessageId: string;
	entryId?: string;
	queuePosition?: number;
	merged?: boolean;
	targetAgentIds?: string[];
}

export interface RespondToRichBlockInput {
	messageId: string;
	blockId: string;
	selectedIds: string[];
	customInput?: string;
}

export interface RespondToRichBlockGroupAnswer {
	blockId: string;
	selectedIds: string[];
	customInput?: string;
}

export interface RespondToRichBlockGroupInput {
	messageId: string;
	groupId: string;
	answers: RespondToRichBlockGroupAnswer[];
}

export interface RespondToRichBlockGroupReceipt {
	status: "queued";
	userMessageId: string;
	entryId?: string;
	queuePosition?: number;
	targetAgentIds?: string[];
	blocks: Array<{ id: string; disabled: true; selectedIds: string[] }>;
	blockState: "persisted" | "stale";
}

export interface RespondToRichBlockReceipt {
	status: "queued";
	userMessageId: string;
	entryId?: string;
	queuePosition?: number;
	targetAgentIds?: string[];
	block: { id: string; disabled: true; selectedIds: string[] };
	blockState: "persisted" | "stale";
}

export interface MessageApi {
	list(threadId: string, options?: ListMessagesOptions): Promise<MessageWindow>;
	detail(messageId: string): Promise<{ message: MessageView }>;
	send(input: SendMessageInput): Promise<SendMessageReceipt>;
	delete(messageId: string): Promise<{ messageId: string; deletedAt: number }>;
	respondToRichBlock(input: RespondToRichBlockInput): Promise<RespondToRichBlockReceipt>;
	respondToRichBlockGroup(input: RespondToRichBlockGroupInput): Promise<RespondToRichBlockGroupReceipt>;
}

export function createMessageApi(client: Pick<ApiClient, "get" | "post" | "request">): MessageApi {
	return {
		list(threadId, options = {}) {
			const query = new URLSearchParams({ threadId });
			if (options.before !== undefined) query.set("before", options.before);
			if (options.limit !== undefined) query.set("limit", String(options.limit));
			if (options.lean === true) query.set("lean", "1");
			return client.get<MessageWindow>(`/api/messages?${query.toString()}`);
		},
		detail(messageId) {
			return client.get<{ message: MessageView }>(`/api/messages/${encodeURIComponent(messageId)}`);
		},
		send(input) {
			return client.post<SendMessageReceipt>("/api/messages", input);
		},
		delete(messageId) {
			return client.request<{ messageId: string; deletedAt: number }>(
				`/api/messages/${encodeURIComponent(messageId)}`,
				{ method: "DELETE" },
			);
		},
		respondToRichBlock(input) {
			const { messageId, blockId, ...body } = input;
			return client.post<RespondToRichBlockReceipt>(
				`/api/messages/${encodeURIComponent(messageId)}/rich-blocks/${encodeURIComponent(blockId)}/respond`,
				body,
			);
		},
		respondToRichBlockGroup(input) {
			const { messageId, groupId, answers } = input;
			return client.post<RespondToRichBlockGroupReceipt>(
				`/api/messages/${encodeURIComponent(messageId)}/rich-block-groups/${encodeURIComponent(groupId)}/respond`,
				{ answers },
			);
		},
	};
}

export const messageApi = createMessageApi(api);
