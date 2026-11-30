import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleContext } from "@backstage/module-kit";

const scheduler = {
  checkReminders: vi.fn(),
  checkIntentions: vi.fn(),
  dismissReminderCard: vi.fn(),
};

vi.mock("@/lib/notification-scheduler", () => scheduler);

const { default: module } = await import("@/modules/reminders/module");

const ctx = { moduleId: "reminders" } as unknown as ModuleContext;

describe("module reminders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("declare un job toutes les minutes", () => {
    expect(module.jobs).toHaveLength(1);
    expect(module.jobs?.[0].id).toBe("reminders");
    expect(module.jobs?.[0].cron).toBe("* * * * *");
  });

  it("delegue le job au scheduler, rappels puis intentions", async () => {
    scheduler.checkReminders.mockResolvedValue(undefined);
    scheduler.checkIntentions.mockResolvedValue(undefined);

    await module.jobs?.[0].handler(ctx);

    expect(scheduler.checkReminders).toHaveBeenCalledTimes(1);
    expect(scheduler.checkIntentions).toHaveBeenCalledTimes(1);
  });

  it("declare ses actions sous les noms attendus par le noyau", () => {
    expect(Object.keys(module.actions ?? {}).sort()).toEqual([
      "create",
      "load",
      "markStatus",
      "remove",
      "update",
    ]);
  });
});
