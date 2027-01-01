/** F058: thread-level artifact projection (message rich blocks + F137 PR task links). */
export type ThreadArtifactType = "image" | "file" | "audio" | "code" | "text" | "pr";
export type ThreadArtifactScope = "thread" | "global";

export interface ThreadArtifact {
	id: string;
	type: ThreadArtifactType;
	name: string;
	sourceMessageId: string;
	createdAt: number;
	agentId?: string;
	/** F083: source thread for global aggregation. */
	threadId?: string;
	threadTitle?: string;
	/** F083: safe relative workspace path for "open in files". */
	workspacePath?: string;
	url?: string;
	fileName?: string;
	mimeType?: string;
	fileSize?: number;
	text?: string;
	languageHint?: string;
	/** F140: file-touch artifact ops (Clowder filesTouched parity: create/edit/delete). */
	fileOps?: string[];
}

export interface ThreadArtifactsView {
	artifacts: ThreadArtifact[];
	scannedMessages: number;
	truncated: boolean;
	scope?: ThreadArtifactScope;
	threadCount?: number;
}
