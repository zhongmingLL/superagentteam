/** F106: read-only feature index entries derived from repo-native docs. */

export interface FeatureIndexPlanRef {
	path: string;
	title: string | null;
	status: string | null;
}

export interface FeatureIndexNoteRef {
	path: string;
	title: string | null;
}

export interface FeatureIndexEntry {
	id: string;
	title: string;
	/** Short status: BACKLOG first segment when present, else feature doc status. */
	status: string | null;
	/** Full BACKLOG status cell (kept verbatim so doc/backlog drift stays visible). */
	backlogStatus: string | null;
	owner: string | null;
	updated: string | null;
	docPath: string | null;
	relatedFeatures: string[];
	topics: string[];
	plans: FeatureIndexPlanRef[];
	notes: FeatureIndexNoteRef[];
}

export interface FeatureIndexSources {
	backlog: boolean;
	features: boolean;
	plans: boolean;
}

export interface FeatureIndexResult {
	query: string | null;
	featureId: string | null;
	status: string | null;
	total: number;
	truncated: boolean;
	results: FeatureIndexEntry[];
	sources: FeatureIndexSources;
}

export interface FeatureIndexInput {
	featureId?: string;
	query?: string;
	status?: string;
	limit?: number;
}
