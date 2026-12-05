import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { ThreadRow } from "@/components/threads/ThreadRow";
import { useA2AStore } from "@/domains/a2a/store";
import { useAgentStore } from "@/domains/agent/store";
import type { ThreadView } from "@/domains/thread/api";

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Alpha",
	titleSource: "user",
	createdBy: "operator:1",
	participants: [],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

afterEach(() => {
	useA2AStore.getState().reset();
	useAgentStore.setState({ agents: [], status: "ready", error: undefined });
});

describe("thread row live presence", () => {
	it("marks only the active thread as running", () => {
		useA2AStore.setState({
			threadId: "thread:1",
			live: [
				{
					agentId: "a1",
					turnExecutionId: "turn:1",
					parentInvocationId: "inv:1",
					startedAt: 1,
					childStatus: "running",
					responseStatus: "missing",
					evidenceRank: "record+tracker",
				},
			],
		});
		render(
			<MemoryRouter>
				<ThreadRow thread={thread} onOpenSettings={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.getByText("执行中")).toBeInTheDocument();
	});

	it("does not mark a thread that is not the active live thread", () => {
		useA2AStore.setState({ threadId: "thread:2", live: [] });
		render(
			<MemoryRouter>
				<ThreadRow thread={thread} onOpenSettings={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.queryByText("执行中")).not.toBeInTheDocument();
	});

	it("renders compact time and member avatars in the thread row", () => {
		useAgentStore.setState({
			agents: ["a1", "a2", "a3", "a4", "a5"].map((id) => ({
				id,
				displayName: `Agent ${id.toUpperCase()}`,
				enabled: true,
			})),
			status: "ready",
		});
		const withMembers: ThreadView = {
			...thread,
			participants: ["a1", "a2", "a3", "a4", "a5"],
			lastActiveAt: Date.now() - 2 * 86_400_000,
		};
		render(
			<MemoryRouter>
				<ThreadRow thread={withMembers} onOpenSettings={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.getByText("2天前")).toBeInTheDocument();
		expect(screen.getByTitle("Agent A1")).toBeInTheDocument();
		expect(screen.getByTitle("Agent A4")).toBeInTheDocument();
		expect(screen.getByTitle("另有 1 位成员")).toHaveTextContent("+1");
		const title = screen.getByText("Alpha").closest(".st-thread-title");
		expect(title).not.toBeNull();
		expect(within(title as HTMLElement).getByRole("button", { name: "置顶 Alpha" })).toBeInTheDocument();
	});
});
