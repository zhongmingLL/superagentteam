import type {
	ApprovalDecisionInput,
	ApprovalDecisionResult,
	ApprovalItem,
	ApprovalRevisionInput,
	ApprovalWakeResult,
	NeedsMeListResponse,
	NeedsMeSummaryResponse,
} from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface ApprovalApi {
	needsMe(options?: {
		limit?: number;
		cursor?: string | null;
		includeSettled?: boolean;
	}): Promise<NeedsMeListResponse>;
	summary(): Promise<NeedsMeSummaryResponse>;
	markSeen(approvalId: string): Promise<{ approvalId: string; unread: false }>;
	get(approvalId: string): Promise<{ approval: ApprovalItem }>;
	listThread(threadId: string, includeSettled?: boolean): Promise<{ approvals: ApprovalItem[] }>;
	decide(approvalId: string, input: Omit<ApprovalDecisionInput, "approvalId">): Promise<ApprovalDecisionResult>;
	requestRevision(
		approvalId: string,
		input: ApprovalRevisionInput,
	): Promise<{ approval: ApprovalItem; messageId: string }>;
	notify(approvalId: string): Promise<{ wake: ApprovalWakeResult }>;
	materialize(approvalId: string): Promise<{ approval: ApprovalItem }>;
}

export function createApprovalApi(client: Pick<ApiClient, "get" | "post">): ApprovalApi {
	return {
		needsMe(options = {}) {
			const query = new URLSearchParams();
			if (options.limit !== undefined) query.set("limit", String(options.limit));
			if (options.cursor !== null && options.cursor !== undefined) query.set("cursor", options.cursor);
			if (options.includeSettled) query.set("includeSettled", "1");
			const text = query.toString();
			const suffix = text === "" ? "" : `?${text}`;
			return client.get<NeedsMeListResponse>(`/api/needs-me${suffix}`);
		},
		summary() {
			return client.get<NeedsMeSummaryResponse>("/api/needs-me/summary");
		},
		markSeen(approvalId) {
			return client.post<{ approvalId: string; unread: false }>(
				`/api/needs-me/${encodeURIComponent(approvalId)}/seen`,
				{},
			);
		},
		get(approvalId) {
			return client.get<{ approval: ApprovalItem }>(`/api/approvals/${encodeURIComponent(approvalId)}`);
		},
		listThread(threadId, includeSettled = true) {
			const query = new URLSearchParams({ threadId });
			if (includeSettled) query.set("includeSettled", "1");
			return client.get<{ approvals: ApprovalItem[] }>(`/api/approvals?${query.toString()}`);
		},
		decide(approvalId, input) {
			return client.post<ApprovalDecisionResult>(`/api/approvals/${encodeURIComponent(approvalId)}/decision`, input);
		},
		requestRevision(approvalId, input) {
			return client.post<{ approval: ApprovalItem; messageId: string }>(
				`/api/approvals/${encodeURIComponent(approvalId)}/request-revision`,
				input,
			);
		},
		notify(approvalId) {
			return client.post<{ wake: ApprovalWakeResult }>(
				`/api/approvals/${encodeURIComponent(approvalId)}/notify`,
				{},
			);
		},
		materialize(approvalId) {
			return client.post<{ approval: ApprovalItem }>(
				`/api/approvals/${encodeURIComponent(approvalId)}/materialize`,
				{},
			);
		},
	};
}

export const approvalApi = createApprovalApi(api);
