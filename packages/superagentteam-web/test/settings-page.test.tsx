import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingsPage } from "@/app/SettingsPage";
import { ThreadSidebar } from "@/components/threads/ThreadSidebar";
import { accountApi } from "@/domains/account/api";
import { useAgentStore } from "@/domains/agent/store";
import { useThreadStore } from "@/domains/thread/store";

vi.mock("@/domains/account/api", () => ({
	accountApi: {
		list: vi.fn(async () => ({ accounts: [] })),
		providers: vi.fn(async () => ({ providers: [] })),
		create: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
	},
}));

const ACCOUNT = {
	ref: "main",
	provider: "kimi-coding",
	providerLabel: "Kimi For Coding",
	models: ["kimi-for-coding"],
	credential: { kind: "stored" as const },
	boundAgentIds: ["a1"],
};

function resetStore(): void {
	useAgentStore.setState({
		agents: [],
		status: "ready",
		error: undefined,
		accounts: [],
		accountsStatus: "ready",
		accountsError: undefined,
		load: vi.fn(async () => {}),
		refresh: vi.fn(async () => true),
		loadAccounts: vi.fn(async () => {}),
		create: vi.fn(),
		update: vi.fn(),
	});
}

afterEach(resetStore);
afterEach(() => {
	window.localStorage.clear();
});

describe("settings page", () => {
	it("resizes the settings sidebar and resets on double click", () => {
		const { container } = render(
			<MemoryRouter>
				<SettingsPage initialTab="agents" />
			</MemoryRouter>,
		);
		const page = container.querySelector(".st-settings-page") as HTMLElement;
		const separator = screen.getByRole("separator", { name: "调整 Settings 栏宽度" });
		expect(page.style.getPropertyValue("--st-sidebar-width")).toBe("260px");

		fireEvent.mouseDown(separator, { clientX: 260 });
		fireEvent.mouseMove(window, { clientX: 310 });
		fireEvent.mouseUp(window);
		expect(page.style.getPropertyValue("--st-sidebar-width")).toBe("310px");
		expect(window.localStorage.getItem("superagentteam:sidebar:width")).toBe("310");

		fireEvent.doubleClick(separator);
		expect(page.style.getPropertyValue("--st-sidebar-width")).toBe("260px");
	});

	it("reuses the persisted width for the thread sidebar", () => {
		const { container, unmount } = render(
			<MemoryRouter>
				<SettingsPage initialTab="agents" />
			</MemoryRouter>,
		);
		const separator = screen.getByRole("separator", { name: "调整 Settings 栏宽度" });
		fireEvent.mouseDown(separator, { clientX: 260 });
		fireEvent.mouseMove(window, { clientX: 320 });
		fireEvent.mouseUp(window);
		expect(container.querySelector(".st-settings-page")).toHaveStyle({ "--st-sidebar-width": "320px" });
		unmount();

		useThreadStore.setState({
			threads: [],
			status: "ready",
			query: "",
			labels: [],
			labelFilter: null,
			trashed: [],
			loadLabels: vi.fn(async () => {}),
			loadTrash: vi.fn(async () => {}),
		});
		const thread = render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);
		expect(thread.container.querySelector(".st-sidebar")?.getAttribute("style")).toContain(
			"--st-sidebar-width: 320px",
		);
	});

	it("saves a thinking level from the agent editor", async () => {
		const createdAgent = {
			id: "thinker-1",
			displayName: "Thinker",
			enabled: true,
			status: "idle" as const,
			accountRef: "main",
			defaultModel: "kimi-for-coding",
			mentionPatterns: ["@thinker"],
			roleId: "worker",
			roleDescription: "",
			thinkingLevel: "max" as const,
		};
		const create = vi.fn(async () => createdAgent);
		useAgentStore.setState({ agents: [], accounts: [ACCOUNT], accountsStatus: "ready", create });
		render(
			<MemoryRouter>
				<SettingsPage initialTab="agents" />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
		fireEvent.change(screen.getByLabelText("显示名"), { target: { value: "Thinker" } });
		fireEvent.change(screen.getByLabelText("呼叫别名"), { target: { value: "@thinker" } });
		fireEvent.click(screen.getByRole("button", { name: "添加" }));
		fireEvent.click(screen.getByRole("button", { name: "Account 与模型" }));
		fireEvent.change(screen.getByLabelText(/思考强度/), { target: { value: "max" } });
		fireEvent.click(screen.getByRole("button", { name: "创建" }));

		await waitFor(() =>
			expect(create).toHaveBeenCalledWith(expect.objectContaining({ thinkingLevel: "max" })),
		);
	});

	it("lists agents and opens the page editor", () => {
		useAgentStore.setState({
			agents: [
				{
					id: "a1",
					displayName: "Agent A1",
					enabled: true,
					status: "idle",
					accountRef: "main",
					defaultModel: "kimi-for-coding",
				},
			],
			accounts: [ACCOUNT],
		});
		render(
			<MemoryRouter>
				<SettingsPage initialTab="agents" />
			</MemoryRouter>,
		);

		expect(screen.getByText("Agent A1")).toBeInTheDocument();
		expect(screen.getByText(/a1 · main/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "新建 Agent" }));
		expect(screen.getByRole("heading", { name: "新建 Agent" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "返回列表" }));
		expect(screen.getByText("Agent A1")).toBeInTheDocument();
	});

	it("switches between accounts and agents sections", () => {
		render(
			<MemoryRouter>
				<SettingsPage initialTab="agents" />
			</MemoryRouter>,
		);

		expect(screen.getByRole("button", { name: /^Agents/ })).toHaveAttribute("aria-current", "page");
		fireEvent.click(screen.getByRole("button", { name: /^Accounts/ }));
		expect(screen.getByRole("button", { name: /^Accounts/ })).toHaveAttribute("aria-current", "page");
		expect(screen.getByRole("heading", { name: "Accounts" })).toBeInTheDocument();
	});

	it("uses the Clowder-style Settings header without a back link or brand eyebrow", () => {
		const { container } = render(
			<MemoryRouter>
				<SettingsPage />
			</MemoryRouter>,
		);

		expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: /Back to threads/ })).not.toBeInTheDocument();
		expect(container.querySelector(".st-settings-eyebrow")).toBeNull();
	});

	it("shows GLM model suggestions for the Z.AI provider", async () => {
		vi.mocked(accountApi.providers).mockResolvedValueOnce({
			providers: [
				{
					id: "zai",
					label: "Z.AI / 智谱 GLM",
					envName: "ZAI_API_KEY",
					supportsBaseUrl: true,
					suggestedModels: ["glm-5.2", "glm-4.7"],
					api: "openai-completions",
				},
			],
		});
		render(
			<MemoryRouter>
				<SettingsPage initialTab="accounts" />
			</MemoryRouter>,
		);
		const create = await screen.findByRole("button", { name: "新建账号" });
		await waitFor(() => expect(create).toBeEnabled());
		fireEvent.click(create);
		const suggestion = await screen.findByRole("button", { name: "+ glm-5.2" });
		fireEvent.click(suggestion);
		expect(screen.getByText("glm-5.2")).toBeInTheDocument();
	});

	it("creates an account with an explicit protocol and base URL", async () => {
		const create = vi.mocked(accountApi.create);
		create.mockClear();
		vi.mocked(accountApi.providers).mockResolvedValueOnce({
			providers: [
				{
					id: "zai",
					label: "Z.AI / 智谱 GLM",
					envName: "ZAI_API_KEY",
					supportsBaseUrl: true,
					suggestedModels: ["glm-5.2"],
					api: "openai-completions",
				},
			],
		});
		render(
			<MemoryRouter>
				<SettingsPage initialTab="accounts" />
			</MemoryRouter>,
		);
		const start = await screen.findByRole("button", { name: "新建账号" });
		await waitFor(() => expect(start).toBeEnabled());
		fireEvent.click(start);

		fireEvent.change(screen.getByRole("combobox", { name: /协议/ }), { target: { value: "openai-responses" } });
		fireEvent.change(screen.getByLabelText(/Base URL/), {
			target: { value: "https://api.z.ai/api/v1" },
		});
		fireEvent.click(await screen.findByRole("button", { name: "+ glm-5.2" }));
		fireEvent.change(screen.getByPlaceholderText("sk-…"), { target: { value: "sk-glm" } });
		fireEvent.click(screen.getByRole("button", { name: "创建账号" }));

		await waitFor(() =>
			expect(create).toHaveBeenCalledWith(
				expect.objectContaining({
					provider: "zai",
					protocol: "openai-responses",
					apiUrl: "https://api.z.ai/api/v1",
				}),
			),
		);
	});

	it("groups special-auth providers after the selectable ones", async () => {
		vi.mocked(accountApi.providers).mockResolvedValueOnce({
			providers: [
				{
					id: "amazon-bedrock",
					label: "Amazon Bedrock",
					envName: "",
					supportsBaseUrl: false,
					suggestedModels: [],
					authKind: "composite",
					selectable: false,
				},
				{
					id: "zai",
					label: "Z.AI / 智谱 GLM",
					envName: "ZAI_API_KEY",
					supportsBaseUrl: true,
					suggestedModels: [],
				},
			],
		});
		render(
			<MemoryRouter>
				<SettingsPage initialTab="accounts" />
			</MemoryRouter>,
		);
		const create = await screen.findByRole("button", { name: "新建账号" });
		await waitFor(() => expect(create).toBeEnabled());
		fireEvent.click(create);
		const select = (await screen.findByRole("combobox", { name: /Provider/ })) as HTMLSelectElement;
		const values = Array.from(select.options).map((option) => option.value);
		expect(values.indexOf("zai")).toBeLessThan(values.indexOf("amazon-bedrock"));
		const bedrock = Array.from(select.options).find((option) => option.value === "amazon-bedrock");
		expect(bedrock?.disabled).toBe(true);
		const special = select.querySelector('optgroup[label="需特殊认证（后续支持）"]');
		expect(special).not.toBeNull();
		expect(special).toContainElement(bedrock ?? null);
	});
});
