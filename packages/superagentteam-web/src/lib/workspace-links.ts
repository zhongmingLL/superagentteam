const EXTERNAL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export function isExternalWorkspaceLink(href: string): boolean {
	const raw = href.trim();
	return raw.startsWith("//") || EXTERNAL_SCHEME.test(raw);
}

/**
 * Resolve a Markdown link inside a workspace file to a workspace-relative path.
 *
 * Returns null for external links, anchors and paths that escape the workspace
 * root. The caller treats null as "do not navigate" for relative links, while
 * external/anchor links keep their default browser behavior.
 */
export function resolveWorkspaceLink(currentPath: string, href: string): string | null {
	const raw = href.trim();
	if (raw === "" || raw.startsWith("#")) return null;
	if (isExternalWorkspaceLink(raw)) return null;
	const pathPart = raw.split("#")[0]?.split("?")[0] ?? "";
	if (pathPart === "") return null;
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathPart);
	} catch {
		return null;
	}
	if (decoded.includes("\u0000") || decoded.includes("\\")) return null;
	const rootRelative = decoded.startsWith("/");
	const base = rootRelative ? [] : currentPath.split("/").slice(0, -1);
	const segments = [...base, ...decoded.split("/")];
	const normalized: string[] = [];
	for (const segment of segments) {
		if (segment === "" || segment === ".") continue;
		if (segment === "..") {
			if (normalized.length === 0) return null;
			normalized.pop();
			continue;
		}
		normalized.push(segment);
	}
	return normalized.length > 0 ? normalized.join("/") : null;
}
