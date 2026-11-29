import { describe, expect, it, vi } from "vitest";

import { createTestContext, expectValidModule } from "@backstage/module-kit/testing";

import module from "../module";

describe("module brief du jour", () => {
  it("declare un manifeste valide", () => {
    expectValidModule(module);
  });

  it("declenche l'envoi du brief depuis le cron", async () => {
    const run = vi.fn(async () => ({ sent: true, devices: 1 }));
    const ctx = createTestContext({ moduleId: "daily-brief", brief: { run } });

    const handler = module.jobs?.[0]?.handler;
    expect(handler).toBeTypeOf("function");
    await handler?.(ctx);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("cron");
  });

  it("journalise un avertissement quand la capacite brief est absente", async () => {
    const ctx = createTestContext({ moduleId: "daily-brief" });

    const handler = module.jobs?.[0]?.handler;
    expect(handler).toBeTypeOf("function");
    await expect(handler?.(ctx)).resolves.toBeUndefined();

    expect(ctx.logs).toHaveLength(1);
    expect(ctx.logs[0]?.level).toBe("warn");
    expect(ctx.logs[0]?.message).toContain("ctx.brief");
  });
});
