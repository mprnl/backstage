import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleContext } from "@backstage/module-kit";

const scheduler = { syncScheduleIfStale: vi.fn(), checkScheduleNotifs: vi.fn() };
const followupJob = { runAccreditationFollowUpCheck: vi.fn() };

vi.mock("@/lib/notification-schedule", () => scheduler);
vi.mock("@/modules/accreditations/followup-job", () => followupJob);

const { default: scheduleModule } = await import("@/modules/schedule/module");
const { default: accreditationsModule } = await import("@/modules/accreditations/module");
const { scanAccreditationsAction } = await import("@/modules/accreditations/actions");

const ctx = { moduleId: "test", log: () => {}, emit: () => {} } as unknown as ModuleContext;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("jobs des modules", () => {
  it("synchronise puis notifie les cours", async () => {
    scheduler.syncScheduleIfStale.mockResolvedValue(undefined);
    scheduler.checkScheduleNotifs.mockResolvedValue(undefined);

    await scheduleModule.jobs?.[0]?.handler(ctx);

    expect(scheduler.syncScheduleIfStale).toHaveBeenCalledTimes(1);
    expect(scheduler.checkScheduleNotifs).toHaveBeenCalledTimes(1);
  });

  it("lance la relance des accreditations", async () => {
    followupJob.runAccreditationFollowUpCheck.mockResolvedValue(undefined);

    await accreditationsModule.jobs?.[0]?.handler(ctx);

    expect(followupJob.runAccreditationFollowUpCheck).toHaveBeenCalledWith(ctx);
  });
});

describe("action de scan", () => {
  it("delegue a l'outil et rend son erreur sans IA", async () => {
    const result = await scanAccreditationsAction.run({}, ctx);

    expect(result).toMatchObject({ status: "error" });
  });
});
