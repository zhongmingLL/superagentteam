// F068: bounded syntax highlighting for the workspace text viewer.

import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

export const MAX_HIGHLIGHT_LINES = 1500;

const DEFINITIONS = {
	typescript,
	javascript,
	json,
	css,
	xml,
	python,
	go,
	rust,
	bash,
	markdown,
	yaml,
	sql,
} as const;

type LanguageName = keyof typeof DEFINITIONS;

const EXTENSIONS: Record<string, LanguageName> = {
	".ts": "typescript",
	".tsx": "typescript",
	".mts": "typescript",
	".cts": "typescript",
	".js": "javascript",
	".jsx": "javascript",
	".mjs": "javascript",
	".cjs": "javascript",
	".json": "json",
	".css": "css",
	".scss": "css",
	".html": "xml",
	".htm": "xml",
	".xml": "xml",
	".svg": "xml",
	".py": "python",
	".go": "go",
	".rs": "rust",
	".sh": "bash",
	".bash": "bash",
	".zsh": "bash",
	".md": "markdown",
	".mdx": "markdown",
	".yml": "yaml",
	".yaml": "yaml",
	".sql": "sql",
};

const registered = new Set<LanguageName>();

export function languageForPath(path: string): LanguageName | undefined {
	const dot = path.lastIndexOf(".");
	return dot >= 0 ? EXTENSIONS[path.slice(dot).toLowerCase()] : undefined;
}

function ensureRegistered(language: LanguageName): void {
	if (registered.has(language)) return;
	hljs.registerLanguage(language, DEFINITIONS[language]);
	registered.add(language);
}

/** Returns highlighted HTML for one line, or undefined when the line is plain text. */
export function highlightSourceLine(line: string, language: LanguageName | undefined): string | undefined {
	if (language === undefined) return undefined;
	if (line.trim() === "") return " ";
	ensureRegistered(language);
	try {
		return hljs.highlight(line, { language, ignoreIllegals: true }).value;
	} catch {
		return undefined;
	}
}
