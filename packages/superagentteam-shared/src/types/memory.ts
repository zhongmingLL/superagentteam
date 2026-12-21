// F110 Memory Hub — read-only HTTP DTOs over the F109 evidence memory index.
// memory.db is a derived, rebuildable index; source documents/messages/sessions are the truth.

export type MemorySearchScope = "docs" | "threads" | "sessions" | "all";

export type MemoryEvidenceKind =
	| "feature"
	| "decision"
	| "plan"
	| "lesson"
	| "architecture"
	| "thread"
	| "session"
	| "research"
	| "discussion"
	| "task"
	| "artifact"
	| "review"
	| "verification"
	| "merge";

export type MemoryEvidenceStatus =
	| "active"
	| "done"
	| "archived"
	| "review"
	| "invalidated"
	| "superseded"
	| "drifted"
	| "stale"
	| "historical"
	| "retired";

export type MemoryProvenanceTier = "authoritative" | "derived" | "soft_clue";

export type MemoryIndexStatus = "fresh" | "degraded" | "interrupted" | "failed" | "indexing" | "never_run";

export interface MemoryCoverage {
	readonly workspaceId: string;
	readonly collectionId: string;
	readonly scope: "indexed_scope_only";
	readonly indexRunId: string | null;
	readonly indexedAt: number | null;
	readonly indexStatus: MemoryIndexStatus;
	readonly stale: boolean;
	readonly degraded: boolean;
	readonly reasons: readonly string[];
	readonly counts: {
		readonly evidence: number;
		readonly file: number;
		readonly control: number;
		readonly message: number;
		readonly session: number;
	};
}

export type MemorySourceRef =
	| {
			readonly kind: "file";
			readonly ref: string;
			readonly path: string;
			readonly sha256?: string;
			readonly updatedAt?: number;
	  }
	| {
			readonly kind: "control";
			readonly ref: string;
			readonly table: string;
			readonly id: string;
			readonly sha256?: string;
			readonly updatedAt?: number;
	  }
	| {
			readonly kind: "message";
			readonly ref: string;
			readonly threadId: string;
			readonly messageId: string;
			readonly seq?: number;
			readonly sha256?: string;
			readonly updatedAt?: number;
	  }
	| {
			readonly kind: "session";
			readonly ref: string;
			readonly sessionId: string;
			readonly threadId: string;
			readonly agentId: string;
			readonly seq?: number;
			readonly sha256?: string;
			readonly updatedAt?: number;
	  };

export type MemoryDrillDown =
	| { readonly kind: "file"; readonly sourceRef: string; readonly path: string; readonly line?: number }
	| { readonly kind: "control"; readonly sourceRef: string; readonly table: string; readonly id: string }
	| {
			readonly kind: "message";
			readonly sourceRef: string;
			readonly threadId: string;
			readonly messageId: string;
	  }
	| {
			readonly kind: "session";
			readonly sourceRef: string;
			readonly sessionId: string;
			readonly threadId: string;
			readonly agentId: string;
			readonly seq: number;
	  };

export interface MemorySearchHit {
	readonly anchor: string;
	readonly kind: MemoryEvidenceKind;
	readonly title: string;
	readonly snippet: string;
	readonly score: number;
	readonly match: "fts" | "lexical_fallback";
	readonly sourceRef: string;
	readonly drillDown: MemoryDrillDown;
	readonly stale: boolean;
	readonly staleReasons: readonly string[];
	readonly updatedAt: number;
	readonly threadId?: string;
}

export interface MemorySearchResult {
	readonly query: string;
	readonly scope: MemorySearchScope;
	readonly effectiveMode: "lexical";
	readonly degraded: boolean;
	readonly degradeReason?: "hybrid_unavailable_v1";
	readonly hits: readonly MemorySearchHit[];
	readonly coverage: MemoryCoverage;
}

export interface MemoryReadItem {
	readonly anchor: string;
	readonly kind: MemoryEvidenceKind;
	readonly status: string;
	readonly title: string;
	readonly summary: string | null;
	readonly source: MemorySourceRef;
	readonly drillDown: MemoryDrillDown;
	readonly provenanceTier: MemoryProvenanceTier;
	readonly updatedAt: number;
}

export type MemoryReadResult =
	| {
			readonly found: true;
			readonly anchor: string;
			readonly item: MemoryReadItem;
			readonly content: string;
			readonly truncated: boolean;
			readonly redacted: boolean;
			readonly redactionFindings: readonly string[];
			readonly stale: boolean;
			readonly staleReasons: readonly string[];
			readonly coverage: MemoryCoverage;
	  }
	| {
			readonly found: false;
			readonly anchor: string;
			readonly reason: "not_indexed";
			readonly coverage: MemoryCoverage;
	  };

export interface MemoryRecentItem {
	readonly anchor: string;
	readonly kind: MemoryEvidenceKind;
	readonly status: string;
	readonly title: string;
	readonly summary: string | null;
	readonly sourceRef: string;
	readonly drillDown: MemoryDrillDown;
	readonly updatedAt: number;
	readonly threadId?: string;
	readonly threadTitle?: string | null;
	readonly threadLastActiveAt?: number;
	readonly authorKind?: string;
	readonly authorId?: string;
	readonly sessionId?: string;
	readonly agentId?: string;
}

export interface MemoryRecentResult {
	readonly scope: MemorySearchScope;
	readonly since: string | null;
	readonly items: readonly MemoryRecentItem[];
	readonly coverage: MemoryCoverage;
}

export interface MemoryIndexRunSummary {
	readonly id: string;
	readonly sourceKind: string;
	readonly mode: string;
	readonly status: string;
	readonly startedAt: number;
	readonly endedAt: number | null;
	readonly durationMs: number | null;
	readonly sourceCount: number;
	readonly skippedCount: number;
	readonly errorCount: number;
}

export interface MemoryIndexErrorSummary {
	readonly runId: string;
	readonly sourcePath: string | null;
	readonly errorKind: string;
	readonly detail: string | null;
	readonly at: number;
}

export interface MemoryStatusResult {
	readonly available: boolean;
	readonly reason: "memory_db_absent" | null;
	readonly coverage: MemoryCoverage;
	readonly runs: readonly MemoryIndexRunSummary[];
	readonly errors: readonly MemoryIndexErrorSummary[];
	readonly cursors: {
		readonly messageThreads: number;
		readonly sessions: number;
	};
	readonly refreshedAt: number;
}
