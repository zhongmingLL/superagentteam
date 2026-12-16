import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CreateTaskFromMessageDialog } from "@/components/tasks/CreateTaskFromMessageDialog";
import type { AgentView } from "@/domains/agent/api";
import type { MessageView } from "@/domains/chat/api";
import { useTasksStore } from "@/domains/tasks/store";

const MESSAGE: MessageView = {
	id: "msg:source-1",
	threadId: "t1",
	type: "user",
	from: { kind: "user", userId: "u1" },
	content: "第一条：修 CI\n第二行细节",
	timestamp: 1,
	updatedAt: 1,
};

const AGENTS: AgentView[] = [
	{ id: "a1", displayName: "Agent A1", enabled: true, status: "idle" },
	{ id: "a2", displayName: "Agent A2", enabled: true, status: "idle" },
];

describe("F095.10 CreateTaskFromMessageDialog", () => {
	let create: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		create = vi.fn(async () => ({}));
		useTasksStore.setState({ threadId: "t1", create: create as never });
	});

	it("prefills title/why from the message and submits sourceMessageId", async () => {
		const onCreated = vi.fn();
		const onClose = vi.fn();
		render(
			<CreateTaskFromMessageDialog
				message={MESSAGE}
				agents={AGENTS}
				onClose={onClose}
				onCreated={onCreated}
			/>,
		);
		expect(screen.getByLabelText("任务标题")).toHaveValue("第一条：修 CI");
		expect(screen.getByLabelText("任务说明")).toHaveValue("第一条：修 CI\n第二行细节");
		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "F095" } });
		fireEvent.change(screen.getByLabelText("任务负责人"), { target: { value: "a1" } });
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		await waitFor(() =>
			expect(create).toHaveBeenCalledWith({
				title: "第一条：修 CI",
				why: "第一条：修 CI\n第二行细节",
				sourceMessageId: "msg:source-1",
				relatedFeatureId: "F095",
				ownerAgentId: "a1",
			}),
		);
		expect(onCreated).toHaveBeenCalled();
		expect(onClose).toHaveBeenCalled();
	});

	it("validates an empty title and an invalid feature id", async () => {
		render(<CreateTaskFromMessageDialog message={MESSAGE} agents={AGENTS} onClose={vi.fn()} />);
		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "  " } });
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		expect(screen.getByRole("alert")).toHaveTextContent("任务标题不能为空");

		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "有效标题" } });
		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "bad" } });
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		expect(screen.getByRole("alert")).toHaveTextContent("关联 Feature 需形如 F095");
		expect(create).not.toHaveBeenCalled();
	});
});
