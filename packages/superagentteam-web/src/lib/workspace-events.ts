// F067: cross-surface workspace navigation events.

export interface WorkspaceOpenRequest {
	path: string;
	line?: number;
}

export interface QuoteToComposerRequest {
	text: string;
	path?: string;
	line?: number;
}

const OPEN_EVENT = "superagentteam:workspace-open";
const QUOTE_EVENT = "superagentteam:quote-to-composer";

export function requestWorkspaceOpen(path: string, line?: number): void {
	window.dispatchEvent(new CustomEvent<WorkspaceOpenRequest>(OPEN_EVENT, { detail: { path, line } }));
}

export function onWorkspaceOpen(handler: (request: WorkspaceOpenRequest) => void): () => void {
	const listener = (event: Event): void => {
		handler((event as CustomEvent<WorkspaceOpenRequest>).detail);
	};
	window.addEventListener(OPEN_EVENT, listener);
	return () => window.removeEventListener(OPEN_EVENT, listener);
}

export function requestQuoteToComposer(request: QuoteToComposerRequest): void {
	window.dispatchEvent(new CustomEvent<QuoteToComposerRequest>(QUOTE_EVENT, { detail: request }));
}

export function onQuoteToComposer(handler: (request: QuoteToComposerRequest) => void): () => void {
	const listener = (event: Event): void => {
		handler((event as CustomEvent<QuoteToComposerRequest>).detail);
	};
	window.addEventListener(QUOTE_EVENT, listener);
	return () => window.removeEventListener(QUOTE_EVENT, listener);
}
