import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MessageList } from "@/components/chat/MessageList";
import type { MessageView } from "@/domains/chat/api";
import type { ThreadView } from "@/domains/thread/api";

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Alpha",
	titleSource: "user",
	createdBy: "operator:1",
	participants: ["agent:1"],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

function message(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:1",
		threadId: "thread:1",
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "hello",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

function listElement(overrides: Partial<React.ComponentProps<typeof MessageList>> = {}) {
	return (
		<MessageList
			thread={thread}
			messages={[message()]}
			status="ready"
			hasMore={false}
			loadingOlder={false}
			followingLatest
			pendingUserMessages={[]}
			onLoadOlder={() => {}}
			onRetry={() => {}}
			onResumeLatest={() => {}}
			{...overrides}
		/>
	);
}

function renderList(overrides: Partial<React.ComponentProps<typeof MessageList>> = {}) {
	return render(listElement(overrides));
}

describe("message list", () => {
	const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
	const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
	let scrollHeightValue = 1000;

	beforeEach(() => {
		window.sessionStorage.clear();
		scrollHeightValue = 1000;
		Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
			configurable: true,
			get: () => scrollHeightValue,
		});
		Object.defineProperty(HTMLElement.prototype, "clientHeight", {
			configurable: true,
			get: () => 500,
		});
	});

	afterEach(() => {
		if (originalScrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
		if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalClientHeight);
	});

	it("renders the execution record above the final answer", () => {
		renderList({
			messages: [
				message({
					type: "assistant",
					from: { kind: "agent", agentId: "agent:1" },
					content: "final answer",
					thinking: "check first",
					toolEvents: [
						{
							toolCallId: "tool:1",
							name: "Read",
							status: "completed",
							at: 1,
							endedAt: 2,
							result: { ok: true },
						},
					],
				}),
			],
		});

		const record = screen.getByTestId("message-execution-record");
		const answer = screen.getByText("final answer");
		expect(record.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("renders image attachments through the owner-checked attachment URL", () => {
		renderList({
			messages: [
				message({
					content: "",
					extra: {
						attachments: [{ id: "att_123", fileName: "shot.png", mimeType: "image/png", size: 12 }],
					},
				}),
			],
		});
		const image = screen.getByAltText("shot.png");
		expect(image).toHaveAttribute("src", "/api/attachments/att_123?threadId=thread%3A1");
		expect(screen.getByText("shot.png")).toBeInTheDocument();
	});

	it("F149: clicking an image attachment opens the lightbox (modifier-click keeps new-tab)", () => {
		renderList({
			messages: [
				message({
					content: "",
					extra: {
						attachments: [{ id: "att_123", fileName: "shot.png", mimeType: "image/png", size: 12 }],
					},
				}),
			],
		});
		const link = screen.getByTitle("shot.png · image/png");
		const plainClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
		fireEvent(link, plainClick);
		expect(plainClick.defaultPrevented).toBe(true);
		const dialog = screen.getByRole("dialog", { name: "图片预览" });
		expect(within(dialog).getByRole("img")).toHaveAttribute(
			"src",
			"/api/attachments/att_123?threadId=thread%3A1",
		);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();

		const metaClick = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, metaKey: true });
		fireEvent(link, metaClick);
		expect(metaClick.defaultPrevented).toBe(false);
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();
	});

	it("F151: folds a turn's records under the execution record with concrete labels", () => {
		const response = message({
			id: "msg:resp",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "the reply summary",
			thinking: "thinking through the review",
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv:1",
				turnExecutionId: "te:review",
				target: { kind: "agent", id: "a1" },
				status: "completed",
				startedAt: 1,
			},
		});
		const verdict = message({
			id: "msg:verdict",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "Review verdict: APPROVED @ head",
			extra: { producerTurnExecutionId: "te:review", reviewVerdict: { verdict: "approved" } },
		});
		const gate = message({
			id: "msg:gate",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "review_gate 通过",
			extra: { producerTurnExecutionId: "te:review", sopGate: { gateId: "review_gate" } },
		});
		const handoff = message({
			id: "msg:handoff",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "review approved → merge",
			lifecycle: { kind: "input", dispatchRefs: [] },
			extra: { producerTurnExecutionId: "te:review", targetAgentIds: ["agent:2"] },
		});
		const standalone = message({
			id: "msg:standalone",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "unrelated record",
			extra: { producerTurnExecutionId: "te:other" },
		});
		const { container } = renderList({
			messages: [response, verdict, gate, handoff, standalone],
			agentLabel: (agentId) => (agentId === "a1" ? "Agent A" : agentId === "agent:2" ? "Agent B" : agentId),
		});
		expect(container.querySelectorAll("article.st-message")).toHaveLength(2);
		expect(container.querySelector('article[data-message-id="msg:handoff"]')).toBeNull();
		expect(container.querySelector('article[data-message-id="msg:standalone"]')).not.toBeNull();
		const responseArticle = container.querySelector('article[data-message-id="msg:resp"]')!;
		const folds = responseArticle.querySelectorAll("details.st-turn-record");
		expect(folds).toHaveLength(3);
		for (const fold of folds) expect((fold as HTMLDetailsElement).open).toBe(false);
		expect(screen.getByText("review verdict · approved")).toBeInTheDocument();
		expect(screen.getByText("sop gate · review_gate")).toBeInTheDocument();
		expect(screen.getByText("post_message Agent A → Agent B")).toBeInTheDocument();
		expect(container.textContent).not.toContain("协议记录");
		expect(responseArticle.querySelector('details[data-message-id="msg:verdict"]')).not.toBeNull();
		expect(responseArticle.querySelector('details[data-message-id="msg:gate"]')).not.toBeNull();
		expect(responseArticle.querySelector('details[data-message-id="msg:handoff"]')).not.toBeNull();
		// order: execution record → turn records → response content
		const exec = responseArticle.querySelector('[data-testid="message-execution-record"]')!;
		const recordsEl = responseArticle.querySelector(".st-turn-records")!;
		const summaryText = Array.from(responseArticle.querySelectorAll("p")).find((el) =>
			el.textContent?.includes("the reply summary"),
		);
		expect(summaryText).not.toBeUndefined();
		expect(exec.compareDocumentPosition(recordsEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(recordsEl.compareDocumentPosition(summaryText!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("F151: focusMessageId jump (?message=) expands and highlights a folded protocol record", () => {
		const scrollIntoView = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
			configurable: true,
			value: scrollIntoView,
		});
		try {
			const response = message({
				id: "msg:resp",
				type: "assistant",
				from: { kind: "agent", agentId: "a1" },
				content: "## Review Verdict: APPROVED",
				lifecycle: {
					kind: "response",
					parentInvocationId: "inv:1",
					turnExecutionId: "te:review",
					target: { kind: "agent", id: "a1" },
					status: "completed",
					startedAt: 1,
				},
			});
			const verdict = message({
				id: "msg:verdict",
				type: "assistant",
				from: { kind: "agent", agentId: "a1" },
				content: "Review verdict: APPROVED @ head",
				extra: { producerTurnExecutionId: "te:review", reviewVerdict: { verdict: "approved" } },
			});
			const { container } = renderList({ messages: [response, verdict], focusMessageId: "msg:verdict" });
			const record = container.querySelector('details.st-turn-record[data-message-id="msg:verdict"]') as HTMLDetailsElement;
			expect(record.open).toBe(true);
			expect(record.className).toContain("is-jump-highlight");
			expect(scrollIntoView).toHaveBeenCalled();
		} finally {
			Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
		}
	});

	it("shows absolute MM/DD HH:mm message times instead of relative labels", () => {
		const ts = new Date(2027, 0, 2, 13, 28).getTime();
		renderList({
			messages: [message({ timestamp: ts, updatedAt: ts }), message({ id: "msg:2", timestamp: ts, updatedAt: ts })],
		});
		expect(screen.getAllByText("01/02 13:28").length).toBeGreaterThanOrEqual(2);
		expect(screen.queryByText(/小时前|分钟前|刚刚/)).toBeNull();
	});

	it("renders document attachments as a file link instead of an image", () => {
		renderList({
			messages: [
				message({
					content: "",
					extra: {
						attachments: [
							{
								id: "att_doc",
								fileName: "report.pdf",
								mimeType: "application/pdf",
								size: 2048,
							},
						],
					},
				}),
			],
		});
		const link = screen.getByTitle("report.pdf · application/pdf");
		expect(link).toHaveAttribute("href", "/api/attachments/att_doc?threadId=thread%3A1");
		expect(screen.getByText("report.pdf")).toBeInTheDocument();
		expect(screen.getByText("2KB")).toBeInTheDocument();
		expect(screen.queryByAltText("report.pdf")).not.toBeInTheDocument();
	});

	it("renders message text without interpreting HTML", () => {
		const { container } = renderList({
			messages: [message({ content: '<script>alert("x")</script>' })],
		});

		expect(screen.getByText('<script>alert("x")</script>')).toBeInTheDocument();
		expect(container.querySelector("script")).toBeNull();
	});

	it("renders fenced code blocks as text inside pre/code", () => {
		const { container } = renderList({
			messages: [message({ content: "before\n```ts\nconst x = 1;\n```\nafter" })],
		});

		expect(screen.getByText("before")).toBeInTheDocument();
		expect(screen.getByText("const x = 1;")).toBeInTheDocument();
		expect(container.querySelector("pre code")).toHaveTextContent("const x = 1;");
	});

	it("shows a processing placeholder for an in-flight response", () => {
		renderList({
			messages: [
				message({
					id: "msg:processing",
					type: "assistant",
					from: { kind: "agent", agentId: "agent:1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "agent:1" },
						status: "processing",
						startedAt: 1,
					},
				}),
			],
		});

		expect(screen.getByText("正在回复…")).toBeInTheDocument();
	});

	it("shows receipt-backed sends as pending, not as history", () => {
		renderList({
			messages: [],
			pendingUserMessages: [{ messageId: "msg:sent", content: "new message" }],
		});

		expect(screen.getByText("new message")).toBeInTheDocument();
		expect(screen.getByText("发送中…")).toBeInTheDocument();
	});

	it("renders an operator avatar on user and pending messages", () => {
		const { container } = renderList({
			messages: [message()],
			pendingUserMessages: [{ messageId: "msg:sent", content: "new message" }],
		});

		expect(container.querySelectorAll<HTMLElement>(".st-message-avatar.is-operator")).toHaveLength(2);
	});

	it("shows the fixed latest button only when the reader left the bottom", () => {
		const onResumeLatest = vi.fn();
		const { rerender } = renderList({ onResumeLatest });
		expect(screen.queryByRole("button", { name: "到最新" })).toBeNull();

		rerender(
			<MessageList
				thread={thread}
				messages={[message()]}
				status="ready"
				hasMore={false}
				loadingOlder={false}
				followingLatest={false}
				pendingUserMessages={[]}
				onLoadOlder={() => {}}
				onRetry={() => {}}
				onResumeLatest={onResumeLatest}
			/>,
		);
		const button = screen.getByRole("button", { name: "到最新" });
		expect(button).toHaveTextContent("到最新");
		fireEvent.click(button);
		expect(onResumeLatest).toHaveBeenCalledTimes(1);
	});

	it("shows the fixed latest button after scrolling away from the bottom", () => {
		const { container } = renderList();
		const scroll = container.querySelector<HTMLElement>(".st-message-scroll");
		expect(scroll).not.toBeNull();
		Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 500 });
		scroll!.scrollTop = 0;
		fireEvent.scroll(scroll!);
		expect(screen.getByRole("button", { name: "到最新" })).toBeInTheDocument();

		scroll!.scrollTop = 500;
		fireEvent.scroll(scroll!);
		expect(screen.queryByRole("button", { name: "到最新" })).toBeNull();
	});

	it("keeps a bottom anchor at latest after a remount", () => {
		const first = renderList({ messages: [message()] });
		const scroll = first.container.querySelector<HTMLElement>(".st-message-scroll");
		expect(scroll).not.toBeNull();
		Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 500 });
		scroll!.scrollTop = 500;
		fireEvent.scroll(scroll!);
		first.unmount();

		const second = renderList({ messages: [message()] });
		const restored = second.container.querySelector<HTMLElement>(".st-message-scroll");
		expect(restored).not.toBeNull();
		Object.defineProperty(restored, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(restored, "clientHeight", { configurable: true, value: 500 });
		expect(restored!.scrollTop).toBe(500);
	});

	it("keeps an offset anchor after a remount", () => {
		const first = renderList({ messages: [message()] });
		const scroll = first.container.querySelector<HTMLElement>(".st-message-scroll");
		expect(scroll).not.toBeNull();
		Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 500 });
		scroll!.scrollTop = 200;
		fireEvent.scroll(scroll!);
		first.unmount();

		const second = renderList({ messages: [message()] });
		const restored = second.container.querySelector<HTMLElement>(".st-message-scroll");
		expect(restored).not.toBeNull();
		Object.defineProperty(restored, "scrollHeight", { configurable: true, value: 1000 });
		Object.defineProperty(restored, "clientHeight", { configurable: true, value: 500 });
		expect(restored!.scrollTop).toBe(200);
	});

	it("does not jump an offset anchor when another message arrives", () => {
		window.sessionStorage.setItem(
			"superagentteam:scroll:thread:1",
			JSON.stringify({ top: 200, atBottom: false }),
		);
		const { container, rerender } = renderList({ messages: [message()] });
		const scroll = container.querySelector<HTMLElement>(".st-message-scroll");
		expect(scroll).not.toBeNull();
		expect(scroll!.scrollTop).toBe(200);

		rerender(
			<MessageList
				thread={thread}
				messages={[message(), message({ id: "msg:2", content: "arrived later" })]}
				status="ready"
				hasMore={false}
				loadingOlder={false}
				followingLatest
				pendingUserMessages={[]}
				onLoadOlder={() => {}}
				onRetry={() => {}}
				onResumeLatest={() => {}}
			/>,
		);

		expect(scroll!.scrollTop).toBe(200);
		expect(screen.getByRole("button", { name: "到最新" })).toBeInTheDocument();
	});

	it("shows the local snapshot notice", () => {
		renderList({ offlineSnapshot: true });
		expect(screen.getByRole("status")).toHaveTextContent("本地快照");
	});

	it("places agent and operator metadata above the bubble surface", () => {
		const { container } = renderList({
			messages: [
				message({
					id: "msg:agent",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "agent answer",
				}),
				message({ id: "msg:user", content: "operator question" }),
			],
		});

		for (const id of ["msg:agent", "msg:user"]) {
			const article = container.querySelector<HTMLElement>(`article[data-message-id="${id}"]`);
			const stack = article?.querySelector<HTMLElement>(".st-message-stack");
			const meta = stack?.querySelector<HTMLElement>(".st-message-meta");
			const body = stack?.querySelector<HTMLElement>(".st-message-body");
			expect(stack).not.toBeNull();
			expect(meta?.parentElement).toBe(stack);
			expect(body?.parentElement).toBe(stack);
			expect(meta?.nextElementSibling).toBe(body);
			expect(body?.querySelector(".st-message-meta")).toBeNull();
		}
	});

	it("puts the operator label next to the avatar (after the time) while agent keeps name first", () => {
		const ts = new Date(2027, 0, 2, 13, 28).getTime();
		const { container } = renderList({
			messages: [
				message({ id: "msg:user", timestamp: ts, updatedAt: ts, content: "hello" }),
				message({
					id: "msg:agent",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					timestamp: ts,
					updatedAt: ts,
					content: "answer",
				}),
			],
		});
		const order = (id: string) =>
			Array.from(
				container.querySelectorAll(
					`article[data-message-id="${id}"] .st-message-meta time, article[data-message-id="${id}"] .st-message-meta .st-message-sender`,
				),
			).map((el) => (el.tagName === "TIME" ? "time" : "sender"));
		expect(order("msg:user")).toEqual(["time", "sender"]);
		expect(order("msg:agent")).toEqual(["sender", "time"]);
	});

	it("labels operator messages as operator instead of 你", () => {
		renderList({ messages: [message()] });

		expect(screen.getByText("operator")).toBeInTheDocument();
		expect(screen.queryByText("你")).not.toBeInTheDocument();
	});

	it("labels pending operator messages as operator", () => {
		const { container } = renderList({
			messages: [],
			pendingUserMessages: [{ messageId: "msg:sent", content: "new message" }],
		});

		expect(screen.getByText("operator")).toBeInTheDocument();
		expect(screen.getByText("发送中…")).toBeInTheDocument();
		expect(screen.queryByText("你")).not.toBeInTheDocument();
		const meta = container.querySelector("article.is-pending .st-message-meta");
		expect(meta?.textContent).toBe("发送中…operator");
	});

	it("keeps live invocation metadata above its bubble surface", () => {
		const { container } = renderList({
			messages: [],
			liveInvocations: [
				{
					agentId: "a1",
					turnExecutionId: "turn:1",
					parentInvocationId: "inv:1",
					startedAt: Date.now(),
					childStatus: "running",
					responseStatus: "missing",
					evidenceRank: "record+tracker",
				},
			],
			agentLabel: (agentId) => (agentId === "a1" ? "Agent A1" : agentId),
		});

		const article = container.querySelector<HTMLElement>("article.st-message.is-live");
		const stack = article?.querySelector<HTMLElement>(".st-message-stack");
		const meta = stack?.querySelector<HTMLElement>(".st-message-meta");
		const body = stack?.querySelector<HTMLElement>(".st-message-body");
		expect(meta?.parentElement).toBe(stack);
		expect(body?.parentElement).toBe(stack);
		expect(meta?.nextElementSibling).toBe(body);
	});

	it("keeps agent content inside the nameplate surface", () => {
		const { container } = renderList({
			messages: [
				message({
					type: "assistant",
					from: { kind: "agent", agentId: "agent:1" },
					content: "final answer",
				}),
			],
		});

		const article = container.querySelector<HTMLElement>(".st-message.is-agent");
		expect(article).toHaveClass("is-nameplate");
		expect(article).toHaveTextContent("final answer");
	});

	it("shows a live placeholder when an agent accepted a turn but has not produced a response message", () => {
		renderList({
			messages: [],
			liveInvocations: [
				{
					agentId: "a1",
					turnExecutionId: "turn:1",
					parentInvocationId: "inv:1",
					startedAt: Date.now() - 60_000,
					childStatus: "running",
					responseStatus: "missing",
					evidenceRank: "record+tracker",
				},
			],
			agentLabel: (agentId) => (agentId === "a1" ? "Agent A1" : agentId),
		});

		expect(screen.getByText("Agent A1")).toBeInTheDocument();
		expect(screen.getByText("已受理")).toBeInTheDocument();
		expect(screen.getByText(/正在处理/)).toBeInTheDocument();
	});

	it("shows a visible terminal state when a response failed without content", () => {
		renderList({
			messages: [
				message({
					id: "msg:failed",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 1,
						endedAt: 2,
					},
				}),
			],
		});

		expect(screen.getByText("回复失败")).toBeInTheDocument();
	});

	it("folds automatic retry fragments and shows diagnostics on the final failure", () => {
		const diagnostics = {
			reasonCode: "auth_failed" as const,
			summary: "模型鉴权失败",
			hint: "检查账户 API Key 和权限；修好后点“重试”。这类错误不会自动重试。",
			safeExcerpt: "401 Unauthorized: invalid api key",
			retryable: false,
			attempt: 4,
			autoRetries: 3,
			maxAutoRetries: 3,
		};
		renderList({
			messages: [
				message({
					id: "msg:retry-fragment",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 1,
						endedAt: 2,
						retryFragment: true,
						diagnostics: { ...diagnostics, attempt: 1, autoRetries: 0, retryable: true },
					},
				}),
				message({
					id: "msg:final-failure",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:4",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 3,
						endedAt: 4,
						diagnostics,
					},
				}),
			],
		});

		expect(screen.getAllByText("回复失败 · 已自动重试 3 次")).toHaveLength(1);
		expect(screen.queryByText("尝试 1 次")).not.toBeInTheDocument();
		expect(screen.getByText("查看错误详情")).toBeInTheDocument();
		fireEvent.click(screen.getByText("查看错误详情"));
		expect(screen.getByText("模型鉴权失败")).toBeInTheDocument();
		expect(screen.getByText("auth_failed")).toBeInTheDocument();
		expect(screen.getByText("401 Unauthorized: invalid api key")).toBeInTheDocument();
		expect(screen.getByText("不会自动重试")).toBeInTheDocument();
	});

	it("retries a failed response through the invocation id", async () => {
		const onRetryInvocation = vi.fn(async () => {});
		renderList({
			messages: [
				message({
					id: "msg:failed",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 1,
						endedAt: 2,
					},
				}),
			],
			onRetryInvocation,
		});

		fireEvent.click(screen.getByRole("button", { name: "重试" }));

		await waitFor(() => expect(onRetryInvocation).toHaveBeenCalledWith("inv:1"));
		expect(await screen.findByText("已重新排队")).toBeInTheDocument();
	});

	it("shows a typed retry failure and keeps the action available", async () => {
		renderList({
			messages: [
				message({
					id: "msg:failed",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 1,
						endedAt: 2,
					},
				}),
			],
			onRetryInvocation: vi.fn(async () => Promise.reject(new Error("这条回复当前不能重试"))),
		});

		fireEvent.click(screen.getByRole("button", { name: "重试" }));

		expect(await screen.findByRole("alert")).toHaveTextContent("这条回复当前不能重试");
		expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument();
	});

	it("hides retry while the parent invocation is live", () => {
		renderList({
			messages: [
				message({
					id: "msg:failed",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "",
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "a1" },
						status: "failed",
						startedAt: 1,
						endedAt: 2,
					},
				}),
			],
			liveInvocations: [
				{
					agentId: "a1",
					turnExecutionId: "turn:2",
					parentInvocationId: "inv:1",
					startedAt: Date.now(),
					childStatus: "running",
					responseStatus: "missing",
					evidenceRank: "tracker-only",
				},
			],
			onRetryInvocation: vi.fn(async () => {}),
		});

		expect(screen.queryByRole("button", { name: "重试" })).not.toBeInTheDocument();
	});

	it("labels agent messages with the display name", () => {
		renderList({
			messages: [
				message({
					id: "msg:agent",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "hello from a1",
				}),
			],
			agentLabel: (agentId) => (agentId === "a1" ? "Agent A1" : agentId),
		});
		expect(screen.getByText("Agent A1")).toBeInTheDocument();
		expect(screen.queryByText("a1")).not.toBeInTheDocument();
	});

	it("shows cross-thread provenance and opens the source thread", () => {
		const onOpenThread = vi.fn();
		const { container } = renderList({
			messages: [
				message({
					id: "msg:cross",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "cross posted",
					extra: { crossPost: { sourceThreadId: "thread:0" }, targetAgentIds: ["a2"] },
					lifecycle: {
						kind: "input",
						dispatchRefs: [
							{
								target: { kind: "agent", id: "a2" },
								queueEntryId: "q:1",
								attempt: 1,
								phase: "settled",
								at: 2,
							},
						],
					},
				}),
			],
			agentLabel: (agentId) => (agentId === "a2" ? "Agent B" : agentId),
			threadLabel: (threadId) => (threadId === "thread:0" ? "Source thread" : threadId),
			onOpenThread,
		});
		const article = container.querySelector('article[data-message-id="msg:cross"]');
		expect(article?.className).toContain("is-cross-post");
		expect(article?.querySelector(".st-message-avatar")).toBeNull();
		expect(article).toHaveTextContent("cross_post_message");
		expect(article?.querySelector('[role="separator"]')).not.toBeNull();
		expect(article?.querySelector(".st-cross-post-sender .st-cross-post-source")).not.toBeNull();
		expect(screen.getAllByText("Agent B").length).toBeGreaterThan(0);
		expect(screen.getByText("跨线程来自")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Source thread" }));
		expect(onOpenThread).toHaveBeenCalledWith("thread:0");
	});

	it("marks multi-mention aggregates and operator mentions", () => {
		renderList({
			messages: [
				message({
					id: "msg:multi",
					type: "system",
					from: { kind: "system", service: "multi_mention" },
					content: "aggregate",
					extra: { multiMention: { status: "done", targetAgentIds: ["a1", "a2"] } },
					mentionsUser: true,
				}),
			],
		});
		expect(screen.getByTestId("multi-mention-card")).toBeInTheDocument();
		expect(screen.getByText("Multi-Mention")).toBeInTheDocument();
		expect(screen.getByText("0/2 已回复")).toBeInTheDocument();
		expect(screen.getByTestId("multi-mention-row-a1")).toBeInTheDocument();
		expect(screen.getByTestId("multi-mention-row-a2")).toBeInTheDocument();
		expect(screen.getByText("提到了你")).toBeInTheDocument();
	});

	it("renders agent messages as nameplates and keeps user messages as bubbles", () => {
		const { container } = renderList({
			messages: [
				message({ id: "msg:agent", type: "assistant", from: { kind: "agent", agentId: "a1" }, content: "short" }),
				message({ id: "msg:user", content: "hi" }),
			],
		});
		const agent = container.querySelector('article[data-message-id="msg:agent"]');
		const user = container.querySelector('article[data-message-id="msg:user"]');
		expect(agent?.className).toContain("is-nameplate");
		expect(user?.className).not.toContain("is-nameplate");
	});

	it("renders private A2A messages as recipient-labelled private bubbles", () => {
		const { container } = renderList({
			messages: [
				message({
					id: "msg:a2a",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "Agent B: please answer",
					extra: { targetAgentIds: ["a2"] },
					lifecycle: {
						kind: "input",
						dispatchRefs: [
							{
								target: { kind: "agent", id: "a2" },
								queueEntryId: "q:1",
								attempt: 1,
								phase: "settled",
								at: 2,
							},
						],
					},
				}),
			],
			agentLabel: (agentId) => (agentId === "a2" ? "Agent B" : agentId),
		});
		const a2a = screen.getByTestId("message-a2a-private");
		expect(a2a).toHaveTextContent("A2A");
		expect(a2a).toHaveTextContent("Agent B");
		expect(a2a).toHaveTextContent("post_message");
		expect(a2a).toHaveTextContent("私人消息");
		expect(a2a).toHaveTextContent("已回复");
		expect(a2a.querySelector(".st-message-avatar")).toBeNull();
		expect(a2a.querySelector('[role="separator"]')).not.toBeNull();
		expect(a2a.className).toContain("is-agent-column");
		expect(a2a.querySelector(".st-a2a-private-kind")).toHaveTextContent("post_message");
		expect(container.querySelector('[data-testid="message-dispatch-targets"]')).toBeNull();
	});

	it("uses the latest dispatch attempt for private A2A delivery state", () => {
		renderList({
			messages: [
				message({
					id: "msg:a2a-retry",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "Agent B: retry answer",
					extra: { targetAgentIds: ["a2"] },
					lifecycle: {
						kind: "input",
						dispatchRefs: [
							{
								target: { kind: "agent", id: "a2" },
								queueEntryId: "q:1",
								attempt: 1,
								phase: "dispatched",
								at: 1,
							},
							{
								target: { kind: "agent", id: "a2" },
								queueEntryId: "q:1",
								attempt: 2,
								phase: "settled",
								at: 2,
							},
						],
					},
				}),
			],
			agentLabel: (agentId) => (agentId === "a2" ? "Agent B" : agentId),
		});
		const a2a = screen.getByTestId("message-a2a-private");
		expect(a2a).toHaveTextContent("已回复");
		expect(a2a).not.toHaveTextContent("已送达");
	});

	it("keeps multi-mention responses visible alongside the summary card", () => {
		const { container } = renderList({
			messages: [
				message({
					id: "msg:multi",
					type: "system",
					from: { kind: "system", service: "multi_mention" },
					content: "## Multi-Mention 结果汇总\n\nQuestion: choose A or B\n- a1 [received]: A\n- a2 [received]: B",
					extra: {
						multiMention: {
							status: "done",
							callbackTo: "a3",
							targetAgentIds: ["a1", "a2"],
							responses: [
								{ targetAgentId: "a1", status: "received", responseMessageId: "resp:a1" },
								{ targetAgentId: "a2", status: "received", responseMessageId: "resp:a2" },
							],
						},
					},
				}),
				message({
					id: "resp:a1",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "A",
				}),
				message({
					id: "resp:a2",
					type: "assistant",
					from: { kind: "agent", agentId: "a2" },
					content: "B",
				}),
			],
			agentLabel: (agentId) => (agentId === "a1" ? "Agent A" : agentId === "a2" ? "Agent B" : "Agent C"),
		});
		const card = screen.getByTestId("multi-mention-card");
		expect(container.querySelector('article[data-message-id="msg:multi"]')?.className).toContain("is-agent-column");
		expect(card).toHaveTextContent("2/2 已回复");
		expect(card).toHaveTextContent("choose A or B");
		expect(card).toHaveTextContent("Agent A");
		expect(card).toHaveTextContent("Agent B");
		expect(card).toHaveTextContent("自动汇总 → Agent C");
		expect(container.querySelector('article[data-message-id="resp:a1"]')).not.toBeNull();
		expect(container.querySelector('article[data-message-id="resp:a2"]')).not.toBeNull();
	});

	it("renders rich blocks and a visible fallback for unknown kinds", () => {
		const { container } = renderList({
			messages: [
				message({
					id: "msg:rich",
					type: "assistant",
					from: { kind: "agent", agentId: "a1" },
					content: "see below",
					extra: {
						rich: {
							v: 1,
							blocks: [
								{
									id: "b1",
									v: 1,
									kind: "card",
									title: "Status",
									bodyMarkdown: '<script>alert("x")</script>',
									tone: "success",
									fields: [{ label: "CI", value: "5/5" }],
								},
								{ id: "b2", v: 1, kind: "checklist", items: [{ id: "i1", text: "done", checked: true }] },
								{ id: "b3", v: 1, kind: "diff", filePath: "a.ts", diff: "@@ -1 +1 @@\n-old\n+new" },
								{ id: "b4", v: 1, kind: "mystery" as never },
							],
						},
					},
				}),
			],
		});
		expect(screen.getByText("Status")).toBeInTheDocument();
		expect(screen.getByText('<script>alert("x")</script>')).toBeInTheDocument();
		expect(container.querySelector(".st-rich-card script")).toBeNull();
		expect(screen.getByText("done")).toBeInTheDocument();
		expect(container.querySelector(".st-diff-line.is-del")).toHaveTextContent("-old");
		expect(container.querySelector(".st-diff-line.is-add")).toHaveTextContent("+new");
		expect(screen.getByText(/无法展示 mystery/)).toBeInTheDocument();
	});
});

describe("message list scroll loading", () => {
	const originalScrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
	const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
	let scrollHeightValue = 1000;

	beforeEach(() => {
		window.sessionStorage.clear();
		scrollHeightValue = 1000;
		Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
			configurable: true,
			get: () => scrollHeightValue,
		});
		Object.defineProperty(HTMLElement.prototype, "clientHeight", {
			configurable: true,
			get: () => 500,
		});
	});

	afterEach(() => {
		if (originalScrollHeight) Object.defineProperty(HTMLElement.prototype, "scrollHeight", originalScrollHeight);
		if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, "clientHeight", originalClientHeight);
	});

	it("loads older messages at the top and keeps the visual anchor", () => {
		const onLoadOlder = vi.fn();
		const messages = [message({ id: "msg:2" }), message({ id: "msg:3" })];
		const view = renderList({ messages, hasMore: true, onLoadOlder });
		const element = document.querySelector(".st-message-scroll") as HTMLElement;
		expect(screen.queryByRole("button", { name: /载入更早/ })).not.toBeInTheDocument();

		element.scrollTop = 0;
		fireEvent.scroll(element);
		expect(onLoadOlder).toHaveBeenCalledTimes(1);

		view.rerender(listElement({ messages, hasMore: true, loadingOlder: true, onLoadOlder }));
		expect(screen.getByRole("status")).toHaveTextContent("正在载入更早的消息…");

		scrollHeightValue = 1200;
		const older = message({ id: "msg:1" });
		view.rerender(listElement({ messages: [older, ...messages], hasMore: false, onLoadOlder }));
		expect(element.scrollTop).toBe(200);
	});

	it("does not request older messages when there are none", () => {
		const onLoadOlder = vi.fn();
		renderList({ hasMore: false, onLoadOlder });
		const element = document.querySelector(".st-message-scroll") as HTMLElement;
		element.scrollTop = 0;
		fireEvent.scroll(element);
		expect(onLoadOlder).not.toHaveBeenCalled();
	});
});

describe("message receipts", () => {
	const agentLabel = (agentId: string): string =>
		agentId === "agent:1" ? "Agent A" : agentId === "agent:2" ? "Agent B" : agentId;

	function receiptMessage(overrides: Partial<MessageView> = {}): MessageView {
		return message({
			id: "msg:receipt",
			content: "please reply",
			timestamp: 1_000,
			extra: { targetAgentIds: ["agent:1"] },
			lifecycle: {
				kind: "input",
				dispatchRefs: [
					{
						target: { kind: "agent", id: "agent:1" },
						queueEntryId: "queue:1",
						attempt: 1,
						phase: "settled",
						turnExecutionId: "turn:1",
						at: 2_000,
					},
				],
			},
			...overrides,
		});
	}

	function responseMessage(overrides: Partial<MessageView> = {}): MessageView {
		return message({
			id: "msg:reply",
			type: "assistant",
			from: { kind: "agent", agentId: "agent:1" },
			content: "the reply",
			timestamp: 3_000,
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv:1",
				turnExecutionId: "turn:1",
				target: { kind: "agent", id: "agent:1" },
				status: "completed",
				startedAt: 2_000,
				endedAt: 3_000,
			},
			...overrides,
		});
	}

	it("shows a user receipt and jumps to the exact reply", () => {
		const { container } = renderList({
			messages: [receiptMessage(), responseMessage()],
			agentLabel,
		});
		const receipt = screen.getByTestId("message-receipts");
		expect(receipt).toHaveTextContent("Agent A");
		expect(receipt).toHaveTextContent("收到，已回复");
		fireEvent.click(screen.getByRole("button", { name: "看回复 ↓" }));
		expect(container.querySelector('article[data-message-id="msg:reply"]')).toHaveClass("is-jump-highlight");
	});

	it("shows processing, failed, and waiting states from lifecycle truth", () => {
		const processing = renderList({
			messages: [
				receiptMessage({
					lifecycle: {
						kind: "input",
						dispatchRefs: [
							{
								target: { kind: "agent", id: "agent:1" },
								queueEntryId: "queue:1",
								attempt: 1,
								phase: "dispatched",
								turnExecutionId: "turn:1",
								at: 2_000,
							},
						],
					},
				}),
				responseMessage({
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "agent:1" },
						status: "processing",
						startedAt: 2_000,
					},
				}),
			],
			agentLabel,
		});
		expect(screen.getByTestId("message-receipts")).toHaveTextContent("收到，正在回…");
		processing.unmount();

		const failed = renderList({
			messages: [
				receiptMessage(),
				responseMessage({
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:1",
						turnExecutionId: "turn:1",
						target: { kind: "agent", id: "agent:1" },
						status: "failed",
						startedAt: 2_000,
						endedAt: 3_000,
					},
				}),
			],
			agentLabel,
		});
		expect(screen.getByTestId("message-receipts")).toHaveTextContent("收到，回复失败");
		failed.unmount();

		renderList({
			messages: [message({ id: "msg:waiting", extra: { targetAgentIds: ["agent:1"] } })],
			agentLabel,
		});
		expect(screen.getByTestId("message-receipts")).toHaveTextContent("等待送达");
	});

	it("keeps the private A2A label while showing the handoff receipt", () => {
		renderList({
			messages: [
				message({
					id: "msg:a2a",
					type: "assistant",
					from: { kind: "agent", agentId: "agent:1" },
					content: "private handoff",
					extra: { targetAgentIds: ["agent:2"] },
					lifecycle: {
						kind: "input",
						dispatchRefs: [
							{
								target: { kind: "agent", id: "agent:2" },
								queueEntryId: "queue:2",
								attempt: 1,
								phase: "settled",
								turnExecutionId: "turn:2",
								at: 2_000,
							},
						],
					},
				}),
				message({
					id: "msg:a2a-reply",
					type: "assistant",
					from: { kind: "agent", agentId: "agent:2" },
					content: "private reply",
					timestamp: 3_000,
					lifecycle: {
						kind: "response",
						parentInvocationId: "inv:2",
						turnExecutionId: "turn:2",
						target: { kind: "agent", id: "agent:2" },
						status: "completed",
						startedAt: 2_000,
						endedAt: 3_000,
					},
				}),
			],
			agentLabel,
		});
		const a2a = screen.getByTestId("message-a2a-private");
		expect(a2a).toHaveTextContent("私人消息");
		expect(a2a).toHaveTextContent("交给");
		expect(a2a).toHaveTextContent("Agent B");
		expect(a2a).toHaveTextContent("收到，已回复");
	});

	it("shows the handoff receipt under the source agent response", () => {
		const sourceResponse = message({
			id: "msg:source-response",
			type: "assistant",
			from: { kind: "agent", agentId: "agent:1" },
			content: "handoff done",
			timestamp: 4_000,
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv:source",
				turnExecutionId: "turn:source",
				target: { kind: "agent", id: "agent:1" },
				status: "completed",
				startedAt: 3_000,
				endedAt: 4_000,
			},
		});
		const handoff = message({
			id: "msg:handoff",
			type: "assistant",
			from: { kind: "agent", agentId: "agent:1" },
			content: "to agent B",
			timestamp: 4_100,
			extra: { targetAgentIds: ["agent:2"], producerTurnExecutionId: "turn:source" },
			lifecycle: {
				kind: "input",
				dispatchRefs: [
					{
						target: { kind: "agent", id: "agent:2" },
						queueEntryId: "queue:handoff",
						attempt: 1,
						phase: "settled",
						turnExecutionId: "turn:target",
						at: 4_100,
					},
				],
			},
		});
		const targetResponse = responseMessage({
			id: "msg:target-response",
			from: { kind: "agent", agentId: "agent:2" },
			content: "target reply",
			timestamp: 5_000,
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv:target",
				turnExecutionId: "turn:target",
				target: { kind: "agent", id: "agent:2" },
				status: "completed",
				startedAt: 4_200,
				endedAt: 5_000,
			},
		});
		const { container } = renderList({ messages: [sourceResponse, handoff, targetResponse], agentLabel });
		const sourceRow = container.querySelector('article[data-message-id="msg:source-response"]')!;
		const sourceReceipt = sourceRow.querySelector('[data-testid="message-receipts"]');
		expect(sourceReceipt).toHaveTextContent("交给");
		expect(sourceReceipt).toHaveTextContent("Agent B");
		expect(sourceReceipt).toHaveTextContent("收到，已回复");
		expect(screen.queryByTestId("message-a2a-private")).toBeNull();
		const fold = sourceRow.querySelector('details.st-turn-record[data-message-id="msg:handoff"]');
		expect(fold).not.toBeNull();
		expect(fold?.querySelector("summary")?.textContent).toContain("post_message Agent A → Agent B");
	});

	it("shows the reply source pill on an agent response and expands it", () => {
		const source = message({ id: "msg:source", content: "please reply", timestamp: 1_000 });
		const response = message({
			id: "msg:source-response",
			type: "assistant",
			from: { kind: "agent", agentId: "agent:1" },
			content: "the reply",
			timestamp: 2_000,
			replyTo: "msg:source",
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv:source",
				turnExecutionId: "turn:source",
				target: { kind: "agent", id: "agent:1" },
				status: "completed",
				startedAt: 1_500,
				endedAt: 2_000,
			},
		});
		const { container } = renderList({ messages: [source, response], agentLabel });
		const row = container.querySelector('article[data-message-id="msg:source-response"]')!;
		const pill = row.querySelector('[data-testid="message-reply-source-pill"]');
		expect(pill).toHaveTextContent("operator");
		expect(pill).toHaveTextContent("please reply");
		fireEvent.click(pill!);
		const block = row.querySelector('[data-testid="message-reply-source-block"]');
		expect(block).toHaveTextContent("please reply");
		fireEvent.click(block!);
		expect(row.querySelector('[data-testid="message-reply-source-pill"]')).not.toBeNull();
	});

	it("jumps from a reply quote to the original message", () => {
		const { container } = renderList({
			messages: [
				message({ id: "msg:original", content: "original text" }),
				message({ id: "msg:reply-quote", content: "quoting", replyTo: "msg:original" }),
			],
		});
		fireEvent.click(screen.getByRole("button", { name: "跳到原文" }));
		expect(container.querySelector('article[data-message-id="msg:original"]')).toHaveClass("is-jump-highlight");
	});
});
