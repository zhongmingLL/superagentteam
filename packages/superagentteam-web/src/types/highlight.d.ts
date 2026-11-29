declare module "highlight.js/lib/core" {
	interface HighlightResult {
		value: string;
		language?: string;
		relevance: number;
	}
	interface HighlightOptions {
		language: string;
		ignoreIllegals?: boolean;
	}
	const hljs: {
		registerLanguage(name: string, language: unknown): void;
		highlight(code: string, options: HighlightOptions): HighlightResult;
	};
	export default hljs;
}

declare module "highlight.js/lib/languages/*" {
	const language: unknown;
	export default language;
}
