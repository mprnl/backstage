import { describe, expect, it, vi } from "vitest";

const core = { readJsonSafe: vi.fn(), writeJsonAtomic: vi.fn() };

vi.mock("@/lib/storage-core", () => core);
vi.mock("@/lib/logger", () => ({ serverLog: vi.fn() }));

const { isScheduleStale } = await import("@/lib/storage/schedule");

describe("isScheduleStale — date corrompue", () => {
  it("considere une date de synchronisation invalide comme perimee", async () => {
    core.readJsonSafe.mockResolvedValue({
      syncedAt: "pas-une-date",
      ok: true,
      courses: [{ uuid: "u1", start: 1, end: 2 }],
    });

    await expect(isScheduleStale()).resolves.toBe(true);
  });
});
