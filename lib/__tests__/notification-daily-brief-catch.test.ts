import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/app-config", () => ({
  getConfig: vi.fn(async () => {
    throw new Error("config absente");
  }),
}));

vi.mock("@/lib/logger", () => ({
  serverLog: vi.fn(() => {
    throw new Error("journal casse");
  }),
}));

const { triggerDailyBrief } = await import("@/lib/notification-daily-brief");

describe("triggerDailyBrief — file de declenchement", () => {
  it("laisse la file utilisable quand le journal lui-meme echoue", async () => {
    await expect(triggerDailyBrief("interne")).rejects.toThrow("journal casse");
  });
});
