import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ScheduleDialog } from "@/components/scheduler/ScheduleDialog";
import { schedulerApi } from "@/domains/scheduler/api";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("ScheduleDialog", () => {
	it("renders preview slots in the selected IANA timezone", async () => {
		const next = Date.UTC(2026, 0, 1, 1, 0);
		const preview = vi.spyOn(schedulerApi, "preview").mockResolvedValue({ next: [next, next + 86_400_000, next + 172_800_000] });
		render(
			<ScheduleDialog
				threads={[{ id: "thread:1", title: "Thread One", deletedAt: null } as never]}
				agents={[{ id: "a1", displayName: "Agent A", enabled: true }]}
				onClose={vi.fn()}
				onCreate={vi.fn(async () => {})}
			/>,
		);
		fireEvent.change(screen.getByLabelText("IANA 时区"), { target: { value: "Asia/Shanghai" } });
		await waitFor(() => expect(preview).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Shanghai" })));
		await waitFor(() => expect(screen.getByTestId("schedule-preview-zone")).toHaveTextContent("Asia/Shanghai"));
		expect(screen.getByTestId("schedule-preview")).toHaveTextContent("09:00");
	});
});
