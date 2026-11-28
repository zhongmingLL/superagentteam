/** F058: thread-level artifact projection derived from message rich blocks. */
export type ThreadArtifactType = "image" | "file" | "audio" | "code" | "text";

export interface ThreadArtifact {
	id: string;
	type: ThreadArtifactType;
	name: string;
	sourceMessageId: string;
	createdAt: number;
	agentId?: string;
	url?: string;
	fileName?: string;
	mimeType?: string;
	fileSize?: number;
	text?: string;
	languageHint?: string;
}

export interface ThreadArtifactsView {
	artifacts: ThreadArtifact[];
	scannedMessages: number;
	truncated: boolean;
}
