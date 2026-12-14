import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NewThreadDialog } from "@/components/threads/NewThreadDialog";
import { useAgentStore } from "@/domains/agent/store";
import type { ThreadSettingsPatch, ThreadView } from "@/domains/thread/api";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { useThreadStore } from "@/domains/thread/store";
import { projectApi } from "@/domains/project/api";
import { ApiError } from "@/lib/api/client";

const created: ThreadView = {
	id: "thread:new",
	projectPath: "/tmp/new",
	title: null,
	titleSource: undefined,
	createdBy: "operator:1",
	participants: [],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

function thread(overrides: Partial<ThreadView> = {}): ThreadView {
	return {
		...created,
		id: "thread:existing",
		projectPath: "/tmp/project-a",
		title: "Existing",
		...overrides,
	};
}

afterEach(() => {
	vi.restoreAllMocks();
	useThreadStore.setState({
		threads: [],
		status: "ready",
		error: undefined,
		query: "",
		load: vi.fn(async () => {}),
		refresh: vi.fn(async () => true),
		create: vi.fn(),
		updateSettings: vi.fn(async (threadId: string, patch: ThreadSettingsPatch): Promise<ThreadView> => ({
			...created,
			id: threadId,
			...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? 1 : null } : {}),
			...(patch.preferredAgents !== undefined ? { preferredAgents: patch.preferredAgents } : {}),
		})),
	});
	useAgentStore.setState({ agents: [], status: "ready", error: undefined, load: vi.fn(async () => {}) });
	useNewThreadDialog.setState({ open: false, presetProjectPath: undefined });
});

describe("new thread dialog", () => {
	it("requires a project path before creating", async () => {
		const create = vi.fn(async () => created);
		useThreadStore.setState({ create });
		render(<NewThreadDialog open onClose={() => {}} onCreated={() => {}} />);

		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));
		expect(await screen.findByText("请选择项目或填写项目路径（daemon 需要一个真实目录）")).toBeInTheDocument();
		expect(create).not.toHaveBeenCalled();
	});

	it("creates with a manual project path and keeps the idempotency key stable across retry", async () => {
		const create = vi
			.fn(async (_input: { projectPath: string; title?: string; idempotencyKey: string }) => created)
			.mockRejectedValueOnce(new Error("temporary"))
			.mockResolvedValueOnce(created);
		useThreadStore.setState({ create });
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		fireEvent.change(screen.getByPlaceholderText("/path/to/project"), { target: { value: "/tmp/new" } });
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));
		expect(await screen.findByText("temporary")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
		expect(create).toHaveBeenCalledTimes(2);
		expect(create.mock.calls[0]?.[0]).toEqual(create.mock.calls[1]?.[0]);
	});

	it("selects an existing project and creates with that path", async () => {
		const create = vi.fn(async (input: { projectPath: string }) => ({ ...created, projectPath: input.projectPath }));
		useThreadStore.setState({
			threads: [
				thread({ id: "thread:a", projectPath: "/tmp/a", lastActiveAt: 30 }),
				thread({ id: "thread:b", projectPath: "/tmp/b", lastActiveAt: 10 }),
			],
			status: "ready",
			create,
		});
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		const pathInput = screen.getByPlaceholderText("/path/to/project");
		await waitFor(() => expect(pathInput).toHaveValue("/tmp/a"));
		expect(screen.getByRole("option", { name: /选择项目 a/ })).toHaveAttribute("aria-selected", "true");
		fireEvent.click(screen.getByRole("option", { name: /选择项目 b/ }));
		expect(pathInput).toHaveValue("/tmp/b");
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalled());
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ projectPath: "/tmp/b" }));
	});

	it("saves title, pin-on-create and preferred agents", async () => {
		const create = vi.fn(async () => created);
		const updateSettings = vi.fn(async (threadId: string, patch: ThreadSettingsPatch): Promise<ThreadView> => ({
			...created,
			id: threadId,
			...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? 1 : null } : {}),
			...(patch.preferredAgents !== undefined ? { preferredAgents: patch.preferredAgents } : {}),
		}));
		useThreadStore.setState({ threads: [thread({ projectPath: "/tmp/a" })], status: "ready", create, updateSettings });
		useAgentStore.setState({
			agents: [{ id: "agent:1", displayName: "Agent One", enabled: true }],
			status: "ready",
		});
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		fireEvent.change(screen.getByLabelText("对话标题"), { target: { value: "New title" } });
		fireEvent.click(screen.getByRole("checkbox", { name: "创建后置顶" }));
		fireEvent.click(screen.getByRole("button", { name: "默认 Agent（可选）" }));
		fireEvent.click(screen.getByRole("checkbox", { name: "Agent One" }));
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalled());
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ projectPath: "/tmp/a", title: "New title" }));
		expect(updateSettings).toHaveBeenCalledWith(created.id, { pinned: true, preferredAgents: ["agent:1"] });
	});

	it("creates with a lead architect SOP binding when selected", async () => {
		const create = vi.fn(async () => created);
		useThreadStore.setState({ threads: [thread({ projectPath: "/tmp/a" })], status: "ready", create });
		useAgentStore.setState({
			agents: [
				{ id: "agent:worker", displayName: "Worker", enabled: true, roleId: "worker" },
				{
					id: "agent:arch",
					displayName: "Dev Architect",
					enabled: true,
					roleId: "architect",
					sopDefinitionId: "development",
				},
			],
			status: "ready",
		});
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		fireEvent.change(screen.getByLabelText("主架构师"), { target: { value: "agent:arch" } });
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalled());
		expect(create).toHaveBeenCalledWith(
			expect.objectContaining({
				projectPath: "/tmp/a",
				sopBinding: { sopDefinitionId: "development", roleAssignments: { architect: "agent:arch" } },
			}),
		);
	});

	it("hides the lead architect selector when no SOP architect exists", () => {
		useAgentStore.setState({
			agents: [{ id: "agent:1", displayName: "Agent One", enabled: true }],
			status: "ready",
		});
		render(<NewThreadDialog open onClose={() => {}} onCreated={() => {}} />);
		expect(screen.queryByLabelText("主架构师")).not.toBeInTheDocument();
	});

	it("uses the project-group quick-create preset", async () => {
		useNewThreadDialog.setState({ open: true, presetProjectPath: "/tmp/preset" });
		useThreadStore.setState({ threads: [thread({ projectPath: "/tmp/other" })], status: "ready" });
		render(<NewThreadDialog open onClose={() => {}} onCreated={() => {}} />);

		await waitFor(() => expect(screen.getByPlaceholderText("/path/to/project")).toHaveValue("/tmp/preset"));
	});

	it("selects a project through the folder browser", async () => {
		vi.spyOn(projectApi, "browse").mockResolvedValue({
			current: "/tmp/browsed",
			parent: "/tmp",
			entries: [],
			truncated: false,
		});
		const create = vi.fn(async (input: { projectPath: string }) => ({ ...created, projectPath: input.projectPath }));
		useThreadStore.setState({ threads: [], status: "ready", create });
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		fireEvent.click(screen.getByRole("button", { name: "浏览文件夹…" }));
		expect(screen.getByRole("button", { name: "创建对话" })).toBeDisabled();
		fireEvent.click(await screen.findByRole("button", { name: "选择此文件夹" }));
		await waitFor(() => expect(screen.getByPlaceholderText("/path/to/project")).toHaveValue("/tmp/browsed"));
		expect(screen.getByRole("button", { name: "创建对话" })).toBeEnabled();
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalled());
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ projectPath: "/tmp/browsed" }));
	});

	it("does not create while the folder browser is open", async () => {
		vi.spyOn(projectApi, "browse").mockResolvedValue({
			current: "/tmp/browsed",
			parent: "/tmp",
			entries: [],
			truncated: false,
		});
		const create = vi.fn(async () => created);
		useThreadStore.setState({ threads: [], status: "ready", create });
		render(<NewThreadDialog open onClose={() => {}} onCreated={() => {}} />);

		fireEvent.click(screen.getByRole("button", { name: "浏览文件夹…" }));
		const form = screen.getByRole("dialog").querySelector("form");
		if (!form) throw new Error("missing dialog form");
		fireEvent.submit(form);

		expect(await screen.findByText("请先选择此文件夹，或返回项目列表。")).toBeInTheDocument();
		expect(create).not.toHaveBeenCalled();
	});

	it("retries only settings when the thread was already created", async () => {
		const create = vi.fn(async () => created);
		const updateSettings = vi
			.fn(async (): Promise<ThreadView> => ({ ...created, pinnedAt: 1 }))
			.mockRejectedValueOnce(new Error("settings down"));
		useThreadStore.setState({ threads: [thread({ projectPath: "/tmp/a" })], status: "ready", create, updateSettings });
		const onCreated = vi.fn();
		render(<NewThreadDialog open onClose={() => {}} onCreated={onCreated} />);

		fireEvent.click(screen.getByRole("checkbox", { name: "创建后置顶" }));
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));
		expect(await screen.findByText(/对话已创建，但保存设置失败/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		await waitFor(() => expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ pinnedAt: 1 })));
		expect(create).toHaveBeenCalledTimes(1);
		expect(updateSettings).toHaveBeenCalledTimes(2);
	});

	it("shows a human error when the daemon rejects the project path", async () => {
		const create = vi.fn(async () =>
			Promise.reject(new ApiError(422, "project_path_invalid", "projectPath does not exist", {})),
		);
		useThreadStore.setState({ create });
		render(<NewThreadDialog open onClose={() => {}} onCreated={() => {}} />);

		fireEvent.change(screen.getByPlaceholderText("/path/to/project"), { target: { value: "/missing" } });
		fireEvent.click(screen.getByRole("button", { name: "创建对话" }));

		expect(await screen.findByText("请填写一个存在的绝对目录路径")).toBeInTheDocument();
	});

	it("traps Tab inside the dialog and restores focus when it closes", () => {
		const trigger = document.createElement("button");
		trigger.textContent = "open";
		document.body.append(trigger);
		trigger.focus();

		const props = { onClose: () => {}, onCreated: () => {} };
		const view = render(<NewThreadDialog open {...props} />);
		const dialog = screen.getByRole("dialog");
		const focusable = dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])");
		const last = focusable[focusable.length - 1];
		last.focus();
		fireEvent.keyDown(window, { key: "Tab" });
		expect(document.activeElement).toBe(focusable[0]);

		view.rerender(<NewThreadDialog open={false} {...props} />);
		expect(document.activeElement).toBe(trigger);
		trigger.remove();
	});
});
