import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = {
  readJsonSafe: vi.fn(),
  writeJsonAtomic: vi.fn(),
  isScheduleStale: vi.fn(),
  syncSchedule: vi.fn(),
};
const config = { getConfig: vi.fn() };
const webpush = { setVapidDetails: vi.fn(), sendNotification: vi.fn() };
const logger = { serverLog: vi.fn() };
const microsoft = {
  isMicrosoftLinked: vi.fn(),
  deleteMicrosoftTodoTask: vi.fn(),
};
const cache = { invalidateServerCachePattern: vi.fn() };

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/config", () => config);
vi.mock("web-push", () => ({ default: webpush }));
vi.mock("@/lib/logger", () => logger);
vi.mock("@/lib/microsoft-client", () => microsoft);
vi.mock("@/lib/server-cache", () => cache);

const consent = await import("@/lib/consent");
const focus = await import("@/lib/focus");
const push = await import("@/lib/send-push");
const schedule = await import("@/lib/notification-schedule");
const reminderSync = await import("@/lib/reminder-sync");
const auth = await import("@/lib/auth");

beforeEach(() => {
  vi.clearAllMocks();
  storage.writeJsonAtomic.mockResolvedValue(undefined);
  webpush.sendNotification.mockResolvedValue(undefined);
});

describe("consentement IA", () => {
  it("lit un consentement absent ou partiel", async () => {
    storage.readJsonSafe.mockResolvedValue(undefined);
    await expect(consent.getAiConsent()).resolves.toEqual({
      aiConsent: false,
      consentedAt: undefined,
    });

    storage.readJsonSafe.mockResolvedValue({ aiConsent: true, consentedAt: 42 });
    await expect(consent.getAiConsent()).resolves.toEqual({
      aiConsent: true,
      consentedAt: undefined,
    });
  });

  it("enregistre l'acceptation et le refus", async () => {
    const accepted = await consent.setAiConsent(true);
    expect(accepted.aiConsent).toBe(true);
    expect(accepted.consentedAt).toBeDefined();
    expect(storage.writeJsonAtomic).toHaveBeenCalledWith("consent.json", accepted);

    const refused = await consent.setAiConsent(false);
    expect(refused).toEqual({ aiConsent: false });
  });
});

describe("mode focus", () => {
  it("lit un etat absent", async () => {
    storage.readJsonSafe.mockResolvedValue(undefined);
    await expect(focus.getFocusState()).resolves.toEqual({
      active: false,
      startedAt: undefined,
      durationMin: undefined,
      endsAt: undefined,
    });
  });

  it("borne la duree demandee", async () => {
    const short = await focus.startFocus(1);
    expect(short.durationMin).toBe(5);
    expect(short.active).toBe(true);

    const long = await focus.startFocus(999);
    expect(long.durationMin).toBe(180);
  });

  it("arrete la session", async () => {
    await expect(focus.stopFocus()).resolves.toEqual({ active: false });
    expect(storage.writeJsonAtomic).toHaveBeenCalledWith("focus.json", { active: false });
  });
});

describe("web push", () => {
  it("lit les details VAPID", () => {
    config.getConfig.mockReturnValue({
      VAPID_SUBJECT: "mailto:a@b.fr",
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub",
      VAPID_PRIVATE_KEY: "priv",
    });

    expect(push.getVapidDetails()).toEqual({
      subject: "mailto:a@b.fr",
      publicKey: "pub",
      privateKey: "priv",
    });
  });

  it("configure web-push seulement avec les deux cles", () => {
    config.getConfig.mockReturnValue({
      VAPID_SUBJECT: "mailto:a@b.fr",
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: "pub",
      VAPID_PRIVATE_KEY: "priv",
    });
    push.configureVapid();
    expect(webpush.setVapidDetails).toHaveBeenCalledWith("mailto:a@b.fr", "pub", "priv");

    config.getConfig.mockReturnValue({
      VAPID_SUBJECT: "mailto:a@b.fr",
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: "",
      VAPID_PRIVATE_KEY: "",
    });
    push.configureVapid();
    expect(webpush.setVapidDetails).toHaveBeenCalledTimes(1);
  });

  it("envoie avec les options par defaut ou fournies", async () => {
    await push.sendPushNotification("https://push.example/1", { p256dh: "p", auth: "a" }, "{}");
    expect(webpush.sendNotification).toHaveBeenLastCalledWith(
      { endpoint: "https://push.example/1", keys: { p256dh: "p", auth: "a" } },
      "{}",
      { urgency: "high", TTL: 3600 }
    );

    await push.sendPushNotification(
      "https://push.example/1",
      { p256dh: "p", auth: "a" },
      "{}",
      { urgency: "low", ttl: 60 }
    );
    expect(webpush.sendNotification).toHaveBeenLastCalledWith(
      expect.anything(),
      "{}",
      { urgency: "low", TTL: 60 }
    );
  });
});

describe("synchronisation de l'agenda", () => {
  it("synchronise seulement un agenda perime", async () => {
    storage.isScheduleStale.mockResolvedValue(true);
    storage.syncSchedule.mockResolvedValue({ ok: true, courses: [] });
    await schedule.syncScheduleIfStale();
    expect(storage.syncSchedule).toHaveBeenCalledTimes(1);

    storage.isScheduleStale.mockResolvedValue(false);
    await schedule.syncScheduleIfStale();
    expect(storage.syncSchedule).toHaveBeenCalledTimes(1);
  });

  it("avale une panne de synchronisation", async () => {
    storage.isScheduleStale.mockRejectedValue(new Error("panne"));

    await expect(schedule.syncScheduleIfStale()).resolves.toBeUndefined();
    expect(logger.serverLog).toHaveBeenCalledWith(
      "scheduler",
      "error",
      "syncScheduleIfStale failed",
      expect.any(Error)
    );
  });
});

describe("suppression Microsoft", () => {
  function reminder(overrides: Record<string, unknown> = {}) {
    return {
      id: "r1",
      title: "Rappel",
      dueAt: "2026-12-01",
      status: "pending",
      createdAt: "2026-11-01",
      updatedAt: "2026-11-01",
      microsoftTaskId: "task",
      microsoftListId: "list",
      ...overrides,
    };
  }

  it("ne fait rien sans liaison ou sans identifiant", async () => {
    microsoft.isMicrosoftLinked.mockResolvedValue(false);
    await reminderSync.pushReminderDeleteToMicrosoft(reminder() as never);
    expect(microsoft.deleteMicrosoftTodoTask).not.toHaveBeenCalled();

    microsoft.isMicrosoftLinked.mockResolvedValue(true);
    await reminderSync.pushReminderDeleteToMicrosoft(
      reminder({ microsoftTaskId: undefined }) as never
    );
    expect(microsoft.deleteMicrosoftTodoTask).not.toHaveBeenCalled();
  });

  it("supprime la tache et invalide le cache", async () => {
    microsoft.isMicrosoftLinked.mockResolvedValue(true);
    microsoft.deleteMicrosoftTodoTask.mockResolvedValue(undefined);

    await reminderSync.pushReminderDeleteToMicrosoft(reminder() as never);

    expect(microsoft.deleteMicrosoftTodoTask).toHaveBeenCalledWith("list", "task");
    expect(cache.invalidateServerCachePattern).toHaveBeenCalledWith(/^todo:/);
  });

  it("signale un echec sans lever", async () => {
    microsoft.isMicrosoftLinked.mockResolvedValue(true);
    microsoft.deleteMicrosoftTodoTask.mockRejectedValue(new Error("panne"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await expect(
      reminderSync.pushReminderDeleteToMicrosoft(reminder() as never)
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("bootstrap", () => {
  it("ouvert hors production seulement", () => {
    config.getConfig.mockReturnValue({ NODE_ENV: "development" });
    expect(auth.isOpenBootstrapAllowed()).toBe(true);

    config.getConfig.mockReturnValue({ NODE_ENV: "production" });
    expect(auth.isOpenBootstrapAllowed()).toBe(false);
  });
});
