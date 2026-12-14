import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const skillsRoot = join(fileURLToPath(new URL(".", import.meta.url)), "..", "skills");

function walkFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...walkFiles(full));
		else if (entry.isFile()) files.push(full);
	}
	return files;
}

function refsLinks(text: string): string[] {
	const links: string[] = [];
	for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
		const target = match[1]?.trim() ?? "";
		if (target === "" || /^[a-z]+:/i.test(target) || target.startsWith("#")) continue;
		const path = target.split("#")[0] ?? "";
		if (path.includes("refs/")) links.push(path);
	}
	return links;
}

describe("shipped skill refs", () => {
	const allFiles = walkFiles(skillsRoot);
	const markdownFiles = allFiles.filter((file) => file.endsWith(".md"));

	it("resolves every relative refs/ link inside the skills tree", () => {
		const missing: string[] = [];
		for (const file of markdownFiles) {
			for (const link of refsLinks(readFileSync(file, "utf8"))) {
				const resolved = resolve(dirname(file), link);
				const inside = resolved === skillsRoot || resolved.startsWith(`${skillsRoot}${sep}`);
				if (!inside) {
					missing.push(`${relative(skillsRoot, file)} -> ${link} (escapes skills root)`);
					continue;
				}
				if (!existsSync(resolved) || !statSync(resolved).isFile()) {
					missing.push(`${relative(skillsRoot, file)} -> ${link}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it("keeps every file under a skill refs/ directory referenced", () => {
		const refFiles = allFiles.filter((file) => file.includes(`${sep}refs${sep}`));
		const linked = new Set<string>();
		for (const file of markdownFiles) {
			for (const link of refsLinks(readFileSync(file, "utf8"))) {
				linked.add(resolve(dirname(file), link));
			}
		}
		const orphans = refFiles.filter((file) => !linked.has(file)).map((file) => relative(skillsRoot, file));
		expect(orphans).toEqual([]);
	});
});
