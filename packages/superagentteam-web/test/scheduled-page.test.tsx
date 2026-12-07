import type { ScheduledTrigger } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ScheduledPage } from "@/app/ScheduledPage";
import { useAgentStore } from "@/domains/agent/store";
import { schedulerApi } from "@/domains/scheduler/api";
import { useSchedulerStore } from "@/domains/scheduler/store";
import { useThreadStore } from "@/domains/thread/store";

const TRIGGER: ScheduledTrigger = {
	triggerId: "sched:op:1",
	kind: "cron",
	trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
	handlerKind: "message_wake",
	payload: { threadId: "thread:1", targetAgentId: "a1", content: "每日站会提醒" },
	owner: { kind: "operator", userId: "u1" },
	status: "active",
	enabled: true,
	nextFireAt: Date.now() + 3_600_000,
	deferCount: 0,
	revision: 1,
	createdAt: 1,
	updatedAt: 1,
	lastFiredAt: null,
};

afterEach(() => {
	vi.restoreAllMocks();
	useSchedulerStore.getState().reset();
});

describe("ScheduledPage", () => {
	it("lists operator schedules, pauses them, and opens the create dialog", async () => {
		const pause = vi.fn(async () => TRIGGER);
		useThreadStore.setState({
			threads: [{ id: "thread:1", title: "superagentteam-dev", deletedAt: null } as never],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useSchedulerStore.setState({
			triggers: [TRIGGER],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(async () => TRIGGER),
			pause,
			resume: vi.fn(async () => TRIGGER),
			remove: vi.fn(async () => TRIGGER),
		});
		vi.spyOn(schedulerApi, "preview").mockResolvedValue({
			next: [Date.now() + 3_600_000, Date.now() + 90_000_000, Date.now() + 176_400_000],
		});

		render(<ScheduledPage />);
		expect(screen.getByRole("heading", { name: "Scheduled" })).toBeInTheDocument();
		expect(screen.getByText("每日站会提醒")).toBeInTheDocument();
		expect(screen.getByText("每天 09:00")).toBeInTheDocument();

		fireEvent.click(screen.getByTitle("暂停"));
		await waitFor(() => expect(pause).toHaveBeenCalledWith("sched:op:1"));

		fireEvent.click(screen.getByTestId("scheduled-create"));
		expect(screen.getByTestId("schedule-dialog")).toBeInTheDocument();
		fireEvent.change(screen.getByPlaceholderText(/每日站会/), { target: { value: "新的每日提醒" } });
		await waitFor(() => expect(screen.getByTestId("schedule-preview")).toHaveTextContent("接下来 3 次"));
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		await waitFor(() => expect(useSchedulerStore.getState().create).toHaveBeenCalled());
	});

	it("shows the empty state when there are no schedules", async () => {
		useThreadStore.setState({ threads: [], status: "ready", load: vi.fn(async () => {}) });
		useAgentStore.setState({ agents: [], status: "ready", load: vi.fn(async () => {}) });
		useSchedulerStore.setState({
			triggers: [],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(),
			pause: vi.fn(),
			resume: vi.fn(),
			remove: vi.fn(),
		});
		render(<ScheduledPage />);
		expect(screen.getByText("还没有定时任务")).toBeInTheDocument();
	});
});
