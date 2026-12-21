import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createTestContext,
  expectValidModule,
  withTempDataDir,
} from "@backstage/module-kit/testing";

const steps = vi.hoisted(() => ({
  processConfirmations: vi.fn(),
  processInbound: vi.fn(),
}));

vi.mock("../confirm", () => ({
  processConfirmations: steps.processConfirmations,
}));
vi.mock("../ingest", () => ({
  processInbound: steps.processInbound,
}));

import module from "../module";
import { loadState, tryAcquireLock } from "../store";

function jobHandler() {
  const job = module.jobs?.[0];
  if (!job) throw new Error("job email-assistant absent");
  return job.handler;
}

describe("module assistant mail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    steps.processConfirmations.mockResolvedValue(undefined);
    steps.processInbound.mockResolvedValue(undefined);
  });

  it("declare un manifeste valide avec le job attendu", () => {
    expectValidModule(module);
    expect(module.id).toBe("email-assistant");
    expect(module.jobs).toHaveLength(1);
    const job = module.jobs?.[0];
    expect(job?.id).toBe("email-assistant");
    expect(job?.cron).toBe("*/2 * * * *");
    expect(job?.handler).toBeTypeOf("function");
  });

  it("traite les confirmations puis les entrants et libere le verrou", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({ moduleId: "email-assistant" });
      const order: string[] = [];
      let lockDuringConfirmations: string | undefined;

      steps.processConfirmations.mockImplementation(async () => {
        order.push("confirmations");
        lockDuringConfirmations = (await loadState()).lock?.owner;
      });
      steps.processInbound.mockImplementation(async () => {
        order.push("entrants");
      });

      await jobHandler()(ctx);

      expect(order).toEqual(["confirmations", "entrants"]);
      expect(lockDuringConfirmations).toMatch(/^email-assistant:/);
      expect((await loadState()).lock).toBeNull();
      expect(ctx.logs.filter((entry) => entry.level === "error")).toHaveLength(0);
    });
  });

  it("ne fait rien quand le verrou est deja detenu", async () => {
    await withTempDataDir(async () => {
      expect(await tryAcquireLock("autre-processus", 60_000)).toBe(true);
      const ctx = createTestContext({ moduleId: "email-assistant" });

      await jobHandler()(ctx);

      expect(steps.processConfirmations).not.toHaveBeenCalled();
      expect(steps.processInbound).not.toHaveBeenCalled();
      expect((await loadState()).lock?.owner).toBe("autre-processus");
      expect(ctx.logs.some((entry) => entry.level === "info")).toBe(true);
    });
  });

  it("journalise l'echec des confirmations sans empecher les entrants et libere le verrou", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({ moduleId: "email-assistant" });
      steps.processConfirmations.mockRejectedValue(new Error("panne confirmation"));

      await expect(jobHandler()(ctx)).resolves.toBeUndefined();

      expect(steps.processConfirmations).toHaveBeenCalledTimes(1);
      expect(steps.processInbound).toHaveBeenCalledTimes(1);
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "error" && entry.message.includes("confirmations")
        )
      ).toBe(true);
      expect((await loadState()).lock).toBeNull();
    });
  });

  it("journalise l'echec des entrants et libere le verrou", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({ moduleId: "email-assistant" });
      steps.processInbound.mockRejectedValue(new Error("panne entrante"));

      await expect(jobHandler()(ctx)).resolves.toBeUndefined();

      expect(steps.processConfirmations).toHaveBeenCalledTimes(1);
      expect(steps.processInbound).toHaveBeenCalledTimes(1);
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "error" && entry.message.includes("messages entrants")
        )
      ).toBe(true);
      expect((await loadState()).lock).toBeNull();
    });
  });
});
