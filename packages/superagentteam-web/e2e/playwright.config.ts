import { defineConfig, devices } from "@playwright/test";

const webPort = Number(process.env.SUPERAGENTTEAM_E2E_WEB_PORT ?? "3007");
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
	testDir: "./tests",
	outputDir: "./test-results",
	fullyParallel: false,
	workers: 1,
	timeout: 45_000,
	expect: { timeout: 10_000 },
	reporter: process.env.CI ? [["github"], ["line"]] : [["list"]],
	use: {
		baseURL: `http://localhost:${webPort}`,
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				...(executablePath ? { launchOptions: { executablePath } } : {}),
			},
		},
	],
	webServer: {
		command: "node harness/stack.mjs",
		url: `http://127.0.0.1:${webPort}/`,
		reuseExistingServer: false,
		timeout: 120_000,
		stdout: "pipe",
		stderr: "pipe",
		gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
	},
});
