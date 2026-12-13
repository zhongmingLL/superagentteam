import { describe, expect, it } from "vitest";

import type { ThreadView } from "@/domains/thread/api";
import { listThreadProjects, projectDisplayName } from "@/domains/thread/projects";

function thread(overrides: Partial<ThreadView> = {}): ThreadView {
	return {
		id: "thread:1",
		projectPath: "/tmp/project-a",
		title: "A",
		createdBy: "operator:1",
		participants: [],
		lastActiveAt: 10,
		createdAt: 1,
		updatedAt: 10,
		deletedAt: null,
		...overrides,
	};
}

describe("project helpers", () => {
	it("derives a readable project name from posix and windows paths", () => {
		expect(projectDisplayName("/home/ming/agent/codeteam")).toBe("codeteam");
		expect(projectDisplayName("/home/ming/agent/codeteam/")).toBe("codeteam");
		expect(projectDisplayName("C:\\work\\superagentteam")).toBe("superagentteam");
		expect(projectDisplayName("/")).toBe("/");
	});

	it("groups threads by project, counts them and sorts by recent activity", () => {
		const projects = listThreadProjects([
			thread({ id: "thread:a1", projectPath: "/work/a", lastActiveAt: 5 }),
			thread({ id: "thread:b1", projectPath: "/work/b", lastActiveAt: 30 }),
			thread({ id: "thread:a2", projectPath: "/work/a", lastActiveAt: 20 }),
		]);

		expect(projects.map((project) => project.name)).toEqual(["b", "a"]);
		expect(projects.find((project) => project.path === "/work/a")).toMatchObject({
			name: "a",
			threadCount: 2,
			lastActiveAt: 20,
		});
	});
});
