import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThreadSopBinding } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

function validBinding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: "0.8.0",
		sopRevision: "rev",
		roleAssignments: { coder: { agents: ["coder"], signer: "coder" } },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
		bulletin: { stage: "impl", version: 1, updatedAt: 1, updatedBy: "u1" },
	};
}

function withStore<T>(run: (store: ThreadStore) => T): T {
	const dir = mkdtempSync(join(tmpdir(), "f091-stage-guard-"));
	const database = new F018Database({ path: join(dir, "f091.db") });
	try {
		const store = new ThreadStore(database.db);
		store.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
		return run(store);
	} finally {
		database.close();
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("F091 SOP stage guard", () => {
	it("drops a persisted bulletin whose stage is not a compiled stage", () => {
		withStore((store) => {
			const binding = validBinding();
			const invalid = {
				...binding,
				bulletin: { ...binding.bulletin!, stage: "impl\n## injected" },
			} as unknown as ThreadSopBinding;
			store.setSopBinding("t1", invalid, 2);
			expect(store.get("t1")?.sopBinding?.sopDefinitionId).toBe("development");
			expect(store.get("t1")?.sopBinding?.bulletin).toBeUndefined();
		});
	});

	it("accepts a valid persisted stage and rejects an unknown stage on write", () => {
		withStore((store) => {
			store.setSopBinding("t1", validBinding(), 2);
			expect(store.get("t1")?.sopBinding?.bulletin?.stage).toBe("impl");

			const rejected = store.updateSopBulletin("t1", { stage: "not-a-stage" }, "u1", 3);
			expect(rejected).toEqual({ outcome: "stage_unknown", stage: "not-a-stage" });

			const updated = store.updateSopBulletin("t1", { stage: "review" }, "u1", 4);
			expect(updated.outcome).toBe("updated");
			if (updated.outcome === "updated") {
				expect(updated.bulletin.stage).toBe("review");
				expect(updated.bulletin.version).toBe(2);
			}
		});
	});
});
