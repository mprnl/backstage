import { beforeEach, describe, expect, it, vi } from "vitest";

const core = {
  readOrCreate: vi.fn(),
  readJsonSafe: vi.fn(),
  writeJsonAtomic: vi.fn(),
  mutateJson: vi.fn(),
  maybeBackup: vi.fn(),
  newId: vi.fn(() => "n1"),
};
const logger = { serverLog: vi.fn() };
const cesar = { fetchCesarSchedule: vi.fn() };

vi.mock("@/lib/storage-core", () => core);
vi.mock("@/lib/logger", () => logger);
vi.mock("@/lib/cesar-client", () => cesar);

const schedule = await import("@/lib/storage/schedule");
const photo = await import("@/lib/storage/photo-shoots");
const memory = await import("@/lib/storage/memory");
const leetcode = await import("@/lib/storage/leetcode");
const watchLater = await import("@/lib/storage/watch-later");

function course(overrides: Record<string, unknown> = {}) {
  return {
    uuid: "u1",
    subject: "Maths",
    teacher: "",
    room: "",
    start: Date.now() - 1000,
    end: Date.now() + 3_600_000,
    lessonType: "",
    cancelled: false,
    remote: false,
    description: "",
    group: "",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  core.writeJsonAtomic.mockResolvedValue(undefined);
  core.maybeBackup.mockResolvedValue(undefined);
  core.readOrCreate.mockResolvedValue({ shoots: [] });
  core.readJsonSafe.mockResolvedValue(schedule.emptySchedule());
  core.mutateJson.mockImplementation(
    async (_file: string, _fallback: unknown, mutator: (value: unknown) => unknown) => {
      const data = { items: [], shoots: [], facts: [], exercises: [], history: [], relationships: [] };
      mutator(data);
    }
  );
});

describe("storage emploi du temps", () => {
  it("rend un agenda vide par defaut", () => {
    expect(schedule.emptySchedule()).toEqual({ syncedAt: "", ok: false, courses: [] });
  });

  it("lit l'agenda et ses cours", async () => {
    core.readJsonSafe.mockResolvedValue({ syncedAt: "", ok: true, courses: [course()] });

    await expect(schedule.getSchedule()).resolves.toMatchObject({ ok: true });
    await expect(schedule.getCourses()).resolves.toHaveLength(1);
  });

  it("synchronise et enregistre les seances", async () => {
    cesar.fetchCesarSchedule.mockResolvedValue([course()]);

    const data = await schedule.syncSchedule();

    expect(data.ok).toBe(true);
    expect(data.courses).toHaveLength(1);
    expect(core.writeJsonAtomic).toHaveBeenCalledWith(
      "schedule.json",
      expect.objectContaining({ ok: true })
    );
  });

  it("partage une synchronisation concurrente", async () => {
    let resolve!: (courses: unknown[]) => void;
    cesar.fetchCesarSchedule.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );

    const first = schedule.syncSchedule();
    const second = schedule.syncSchedule();
    resolve([course()]);

    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(second).resolves.toBe(await first);
    expect(cesar.fetchCesarSchedule).toHaveBeenCalledTimes(1);
  });

  it("memorise l'echec de synchronisation", async () => {
    cesar.fetchCesarSchedule.mockRejectedValue(new Error("CESAR absent"));

    const data = await schedule.syncSchedule();

    expect(data.ok).toBe(false);
    expect(data.error).toBe("CESAR absent");
    expect(logger.serverLog).toHaveBeenCalledWith(
      "schedule",
      "error",
      "Sync CESAR en echec",
      expect.any(Error)
    );
  });

  it("detecte un agenda perime", async () => {
    core.readJsonSafe.mockResolvedValue({ syncedAt: "", ok: false, courses: [] });
    await expect(schedule.isScheduleStale()).resolves.toBe(true);

    core.readJsonSafe.mockResolvedValue({
      syncedAt: new Date(Date.now() - 7 * 3_600_000).toISOString(),
      ok: true,
      courses: [course()],
    });
    await expect(schedule.isScheduleStale()).resolves.toBe(true);

    core.readJsonSafe.mockResolvedValue({
      syncedAt: new Date().toISOString(),
      ok: false,
      courses: [course()],
    });
    await expect(schedule.isScheduleStale()).resolves.toBe(true);

    core.readJsonSafe.mockResolvedValue({
      syncedAt: new Date().toISOString(),
      ok: true,
      courses: [course()],
    });
    await expect(schedule.isScheduleStale()).resolves.toBe(false);
  });

  it("synchronise seulement un agenda perime", async () => {
    core.readJsonSafe.mockResolvedValue({
      syncedAt: new Date().toISOString(),
      ok: true,
      courses: [course()],
    });
    await schedule.ensureSchedule();
    expect(cesar.fetchCesarSchedule).not.toHaveBeenCalled();

    core.readJsonSafe.mockResolvedValue(schedule.emptySchedule());
    cesar.fetchCesarSchedule.mockResolvedValue([course()]);
    await schedule.ensureSchedule();
    expect(cesar.fetchCesarSchedule).toHaveBeenCalledTimes(1);
  });
});

describe("storage photo, memoire, leetcode et liens", () => {
  it("lit et sauvegarde les shootings", async () => {
    const data = { shoots: [{ id: "p1" }] };
    core.readOrCreate.mockResolvedValue(data);

    await expect(photo.getPhotoShoots()).resolves.toBe(data);
    await photo.savePhotoShoots(data as never);
    expect(core.maybeBackup).toHaveBeenCalledWith("photo-shoots.json");
    expect(core.writeJsonAtomic).toHaveBeenCalledWith("photo-shoots.json", data);
  });

  it("sauvegarde la memoire et rend ses relations", async () => {
    const data = { relationships: [{ id: "r1" }], profile: {}, facts: [] };
    core.readOrCreate.mockResolvedValue(data);

    await memory.saveMemory(data as never);
    expect(core.maybeBackup).toHaveBeenCalledWith("memory.json");
    expect(core.writeJsonAtomic).toHaveBeenCalledWith("memory.json", data);
    await expect(memory.getMemoryRelationships()).resolves.toEqual([{ id: "r1" }]);
  });

  it("sauvegarde leetcode", async () => {
    const data = { streak: 0, history: [], exercises: [] };
    await leetcode.saveLeetcode(data);
    expect(core.maybeBackup).toHaveBeenCalledWith("leetcode.json");
    expect(core.writeJsonAtomic).toHaveBeenCalledWith("leetcode.json", data);
  });

  it("deduit la categorie d'un lien", async () => {
    const item = await watchLater.addWatchLaterItem({
      url: "https://www.youtube.com/watch?v=1",
      title: "Video",
    });

    expect(item.category).toBe("video");
    expect(item.source).toBe("youtube.com");
  });
});
