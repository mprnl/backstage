import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getVapidDetails, createJobRunner, runner, jobRunnerModule } = vi.hoisted(() => {
  const runner = {
    start: vi.fn(),
    stop: vi.fn(),
    tick: vi.fn(),
    isRunning: vi.fn(() => false),
  };
  const createJobRunner = vi.fn(() => runner);
  return {
    getVapidDetails: vi.fn(),
    createJobRunner,
    runner,
    jobRunnerModule: { createJobRunner },
  };
});

vi.mock("@/lib/send-push", () => ({ getVapidDetails }));
vi.mock("@/lib/kernel/job-runner", () => jobRunnerModule);

const { startScheduler, stopScheduler } = await import("@/lib/notification-scheduler");

describe("lib/notification-scheduler", () => {
  let log: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // Le module garde un etat de module : on repart d'un scheduler arrete.
    stopScheduler();
    vi.clearAllMocks();
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    stopScheduler();
    log.mockRestore();
    warn.mockRestore();
  });

  it("demarre le runner du registre une seule fois", () => {
    getVapidDetails.mockReturnValue({ publicKey: "pub", privateKey: "priv" });

    startScheduler([]);
    startScheduler([]);

    expect(createJobRunner).toHaveBeenCalledTimes(1);
    expect(createJobRunner).toHaveBeenCalledWith({ jobs: [] });
    expect(runner.start).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("continue sans VAPID pour les notifications natives", () => {
    getVapidDetails.mockReturnValue({ publicKey: "", privateKey: "" });

    startScheduler([]);

    expect(runner.start).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("VAPID absent"));
  });

  it("arrete le runner et permet un nouveau demarrage", () => {
    getVapidDetails.mockReturnValue({ publicKey: "pub", privateKey: "priv" });

    startScheduler([]);
    stopScheduler();
    startScheduler([]);

    expect(runner.stop).toHaveBeenCalledTimes(1);
    expect(createJobRunner).toHaveBeenCalledTimes(2);
    expect(createJobRunner).toHaveBeenLastCalledWith({ jobs: [] });
  });

  it("ne fait rien si le scheduler n'a jamais demarre", () => {
    stopScheduler();
    expect(runner.stop).not.toHaveBeenCalled();
  });
});
