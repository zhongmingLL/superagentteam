import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Composer } from "@/components/chat/Composer";
import type { AgentView } from "@/domains/agent/api";
import { requestQuoteToComposer } from "@/lib/workspace-events";

afterEach(() => {
	window.sessionStorage.clear();
});

function agent(id: string, displayName: string, mentionPatterns: string[], roleDescription = "角色描述"): AgentView {
	return { id, displayName, mentionPatterns, roleDescription, enabled: true, status: "idle" };
}

function pngFile(name = "shot.png"): File {
	return new File(
		[new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])],
		name,
		{ type: "image/png" },
	);
}

describe("composer", () => {
	it("inserts a quoted workspace selection on demand", () => {
		render(<Composer threadId="thread:1" onSend={vi.fn(async () => {})} />);
		act(() => {
			requestQuoteToComposer({ text: "const x = 1;", path: "src/app.ts", line: 2 });
		});
		expect(screen.getByLabelText("消息内容")).toHaveValue("`src/app.ts:2`\n> const x = 1;\n\n");
	});

	it("sends on Enter and clears the draft after success", async () => {
		const onSend = vi.fn(async () => {});
		render(<Composer threadId="thread:1" onSend={onSend} />);
		const input = screen.getByLabelText("消息内容");

		fireEvent.change(input, { target: { value: "hello" } });
		fireEvent.keyDown(input, { key: "Enter" });

		await waitFor(() => expect(onSend).toHaveBeenCalledWith("hello", expect.any(String)));
		await waitFor(() => expect(input).toHaveValue(""));
	});

	it("keeps a newline for Shift+Enter instead of sending", () => {
		const onSend = vi.fn(async () => {});
		render(<Composer threadId="thread:1" onSend={onSend} />);
		const input = screen.getByLabelText("消息内容");

		fireEvent.change(input, { target: { value: "hello" } });
		fireEvent.keyDown(input, { key: "Enter", shiftKey: true });

		expect(onSend).not.toHaveBeenCalled();
	});

	it("disables an empty send and never double-submits", async () => {
		let finish: () => void = () => {};
		const onSend = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finish = resolve;
				}),
		);
		render(<Composer threadId="thread:1" onSend={onSend} />);
		const input = screen.getByLabelText("消息内容");
		expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();

		fireEvent.change(input, { target: { value: "hello" } });
		fireEvent.keyDown(input, { key: "Enter" });
		fireEvent.keyDown(input, { key: "Enter" });

		await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
		finish();
	});

	it("keeps the draft and reuses the same key after a failure", async () => {
		const onSend = vi.fn().mockRejectedValueOnce(new Error("daemon down")).mockResolvedValueOnce(undefined);
		render(<Composer threadId="thread:1" onSend={onSend} />);
		const input = screen.getByLabelText("消息内容");

		fireEvent.change(input, { target: { value: "hello" } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(await screen.findByText(/发送失败/)).toBeInTheDocument();
		expect(input).toHaveValue("hello");

		fireEvent.keyDown(input, { key: "Enter" });

		await waitFor(() => expect(onSend).toHaveBeenCalledTimes(2));
		expect(onSend.mock.calls[0]?.[1]).toBe(onSend.mock.calls[1]?.[1]);
		await waitFor(() => expect(input).toHaveValue(""));
	});

	it("restores a per-thread draft after remount", () => {
		const onSend = vi.fn(async () => {});
		const first = render(<Composer threadId="thread:1" onSend={onSend} />);
		fireEvent.change(screen.getByLabelText("消息内容"), { target: { value: "unfinished" } });
		first.unmount();

		render(<Composer threadId="thread:1" onSend={onSend} />);
		expect(screen.getByLabelText("消息内容")).toHaveValue("unfinished");
	});

	it("has no target picker and hides disabled agents from mentions", () => {
		const agents: AgentView[] = [
			agent("a1", "Agent A1", ["@a1"]),
			{ ...agent("a2", "Agent A2", ["@a2"]), enabled: false, status: "offline" },
		];
		render(<Composer threadId="thread:1" onSend={vi.fn(async () => {})} agents={agents} />);

		expect(screen.queryByLabelText("收件人")).not.toBeInTheDocument();
		expect(screen.queryByText("发给")).not.toBeInTheDocument();
		expect(screen.queryByText("自动")).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("消息内容"), { target: { value: "@", selectionStart: 1 } });
		expect(screen.getByTestId("mention-option-a1")).toBeInTheDocument();
		expect(screen.queryByTestId("mention-option-a2")).not.toBeInTheDocument();
	});

	it("opens the mention picker on @ and inserts one @-prefixed handle", () => {
		render(
			<Composer
				threadId="thread:1"
				onSend={vi.fn(async () => {})}
				agents={[agent("a1", "Agent A1", ["@a1"], "代码审查"), agent("a2", "Agent A2", ["@a2"])]}
			/>,
		);
		const input = screen.getByLabelText("消息内容");
		fireEvent.change(input, { target: { value: "@", selectionStart: 1 } });

		expect(screen.getByRole("listbox", { name: "选择要提到的成员" })).toBeInTheDocument();
		expect(screen.getByText("代码审查")).toBeInTheDocument();
		fireEvent.click(screen.getByTestId("mention-option-a1"));

		expect(input).toHaveValue("@a1 ");
		expect(screen.queryByRole("listbox", { name: "选择要提到的成员" })).not.toBeInTheDocument();
	});

	it("filters mentions and selects with the keyboard", () => {
		render(
			<Composer
				threadId="thread:1"
				onSend={vi.fn(async () => {})}
				agents={[agent("a1", "Agent A1", ["@a1"]), agent("a2", "Agent A2", ["@a2"])]}
			/>,
		);
		const input = screen.getByLabelText("消息内容");
		fireEvent.change(input, { target: { value: "@A2", selectionStart: 3 } });
		expect(screen.queryByTestId("mention-option-a1")).not.toBeInTheDocument();

		fireEvent.keyDown(input, { key: "Enter" });
		expect(input).toHaveValue("@a2 ");
	});

	it("opens the mention picker after CJK punctuation", () => {
		render(
			<Composer
				threadId="thread:1"
				onSend={vi.fn(async () => {})}
				agents={[agent("a1", "Agent A1", ["@a1"])]}
			/>,
		);
		const input = screen.getByLabelText("消息内容");
		fireEvent.change(input, { target: { value: "你好，@", selectionStart: 4 } });
		expect(screen.getByRole("listbox", { name: "选择要提到的成员" })).toBeInTheDocument();
	});

	it("supports image attachments from the plus menu and sends them", async () => {
		const onSend = vi.fn(async () => {});
		render(<Composer threadId="thread:1" onSend={onSend} />);

		fireEvent.click(screen.getByRole("button", { name: "添加附件" }));
		expect(screen.getByRole("menu", { name: "更多输入选项" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("menuitem", { name: /上传附件/ }));
		const fileInput = screen.getByTestId("composer-file-input");
		fireEvent.change(fileInput, { target: { files: [pngFile()] } });

		expect(await screen.findByAltText("shot.png")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() =>
			expect(onSend).toHaveBeenCalledWith(
				"",
				expect.any(String),
				undefined,
				[expect.objectContaining({ fileName: "shot.png", mimeType: "image/png" })],
			),
		);
	});

	it("accepts a document attachment and shows a file chip", async () => {
		const onSend = vi.fn(async () => {});
		render(<Composer threadId="thread:1" onSend={onSend} />);
		const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])], "report.pdf", {
			type: "application/pdf",
		});

		fireEvent.change(screen.getByTestId("composer-file-input"), { target: { files: [pdf] } });

		expect(await screen.findByText("report.pdf")).toBeInTheDocument();
		expect(screen.getByText("1KB")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() =>
			expect(onSend).toHaveBeenCalledWith(
				"",
				expect.any(String),
				undefined,
				[expect.objectContaining({ fileName: "report.pdf", mimeType: "application/pdf" })],
			),
		);
	});

	it("removes a pending image before sending", async () => {
		render(<Composer threadId="thread:1" onSend={vi.fn(async () => {})} />);
		const fileInput = screen.getByTestId("composer-file-input");
		fireEvent.change(fileInput, { target: { files: [pngFile()] } });
		expect(await screen.findByAltText("shot.png")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "移除 shot.png" }));
		expect(screen.queryByAltText("shot.png")).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "发送" })).toBeDisabled();
	});

	it("shows, clears, and sends a reply reference", async () => {
		const onSend = vi.fn(async () => {});
		const onClearReply = vi.fn();
		const { rerender } = render(
			<Composer threadId="thread:1" onSend={onSend} replyTo={null} onClearReply={onClearReply} />,
		);
		expect(screen.queryByText(/引用 Agent A/)).not.toBeInTheDocument();

		rerender(
			<Composer
				threadId="thread:1"
				onSend={onSend}
				replyTo={{ messageId: "msg:quoted", content: "quoted", senderLabel: "Agent A" }}
				onClearReply={onClearReply}
			/>,
		);
		expect(screen.getByText(/引用 Agent A/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "取消引用" }));
		expect(onClearReply).toHaveBeenCalled();

		fireEvent.change(screen.getByLabelText("消息内容"), { target: { value: "answer" } });
		fireEvent.keyDown(screen.getByLabelText("消息内容"), { key: "Enter" });
		await waitFor(() =>
			expect(onSend).toHaveBeenCalledWith("answer", expect.any(String), undefined, undefined, "msg:quoted"),
		);
	});
});
