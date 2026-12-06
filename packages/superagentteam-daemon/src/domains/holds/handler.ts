import type { HoldWakePayload } from "@superagentteam/shared/types";

import type { SchedulerHandlerContext, SchedulerHandlerResult } from "../scheduler/handlers/message-wake.ts";
import type { SchedulerHandler } from "../scheduler/service.ts";
import type { HoldService } from "./service.ts";

/** F086 hold_wake handler: scheduler trigger -> HoldService.wake(). */
export class HoldWakeHandler implements SchedulerHandler {
	readonly kind = "hold_wake" as const;
	private readonly holds: HoldService;

	constructor(deps: { holds: HoldService }) {
		this.holds = deps.holds;
	}

	execute(ctx: SchedulerHandlerContext): SchedulerHandlerResult {
		const payload = ctx.trigger.payload as Partial<HoldWakePayload>;
		if (typeof payload.holdId !== "string" || !payload.holdId) {
			throw new Error("hold_wake_invalid_payload");
		}
		const result = this.holds.wake({
			holdId: payload.holdId,
			triggerId: ctx.trigger.triggerId,
			runId: ctx.run.runId,
			now: ctx.now,
		});
		if (result.outcome === "woken") {
			return {
				outcome: "delivered",
				delivery: { messageId: result.wakeMessageId, queueEntryId: result.queueEntryId },
			};
		}
		if (result.outcome === "skipped") return { outcome: "skipped", reason: result.reason };
		if (result.outcome === "expired") return { outcome: "skipped", reason: "hold_expired" };
		return { outcome: "skipped", reason: `hold_failed:${result.reason}` };
	}
}
