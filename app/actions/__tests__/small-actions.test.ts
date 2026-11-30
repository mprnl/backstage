import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { requireSession: vi.fn(async () => ({ userId: "owner" })) };
const cache = { revalidatePath: vi.fn() };
const fcm = { isFcmConfigured: vi.fn() };
const fcmDevices = {
  createPairCode: vi.fn(),
  listDevices: vi.fn(),
  removeDevice: vi.fn(),
};
const storage = {
  getSchedule: vi.fn(),
  syncSchedule: vi.fn(),
  logActivity: vi.fn(),
  resolveIntention: vi.fn(),
  getIntentions: vi.fn(),
  getChatHistory: vi.fn(),
  saveChatSession: vi.fn(),
  deleteChatSession: vi.fn(),
};
const focus = { getFocusState: vi.fn(), startFocus: vi.fn(), stopFocus: vi.fn() };
const consent = { getAiConsent: vi.fn(), setAiConsent: vi.fn() };
const pairing = { createPasskeyPairCode: vi.fn() };
const scheduler = { triggerDailyBrief: vi.fn() };
const ai = { chatCompletion: vi.fn() };
const appConfig = { getTitleModel: vi.fn() };

vi.mock("@/lib/session", () => session);
vi.mock("next/cache", () => cache);
vi.mock("@/lib/fcm", () => fcm);
vi.mock("@/lib/fcm-devices", () => fcmDevices);
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/focus", () => focus);
vi.mock("@/lib/consent", () => consent);
vi.mock("@/lib/passkey-pairing", () => pairing);
vi.mock("@/lib/notification-scheduler", () => scheduler);
vi.mock("@/lib/ai-providers", () => ai);
vi.mock("@/lib/app-config", () => appConfig);

const push = await import("@/app/actions/push");
const schedule = await import("@/app/actions/schedule");
const passkey = await import("@/app/actions/passkey");
const intentions = await import("@/app/actions/intentions");
const brief = await import("@/app/actions/daily-brief");
const consentActions = await import("@/app/actions/consent");
const focusActions = await import("@/app/actions/focus");
const history = await import("@/app/actions/chat-history");

beforeEach(() => {
  vi.clearAllMocks();
  session.requireSession.mockResolvedValue({ userId: "owner" });
});

describe("actions Android", () => {
  it("cree un lien d'appairage quand FCM est configure", async () => {
    fcm.isFcmConfigured.mockResolvedValue(true);
    fcmDevices.createPairCode.mockResolvedValue({ code: "a b", expiresAt: "2026-12-01" });

    const result = await push.createAndroidPairLink();

    expect(result).toEqual({
      code: "a b",
      deepLink: "backstage://pair?code=a b",
      androidIntent:
        "intent://pair?code=a%20b#Intent;scheme=backstage;package=com.personalbrain.backstage;end",
      expiresAt: "2026-12-01",
    });
  });

  it("refuse sans compte de service", async () => {
    fcm.isFcmConfigured.mockResolvedValue(false);

    await expect(push.createAndroidPairLink()).rejects.toThrow(
      "Envoi natif non configure"
    );
  });

  it("liste les appareils avec la derniere activite", async () => {
    fcmDevices.listDevices.mockResolvedValue([
      { lastSeenAt: "2026-11-01" },
      { lastSeenAt: "2026-11-20" },
      { lastSeenAt: "2026-11-05" },
    ]);

    await expect(push.loadAndroidDevices()).resolves.toEqual({
      count: 3,
      lastSeenAt: "2026-11-20",
    });

    fcmDevices.listDevices.mockResolvedValue([]);
    await expect(push.loadAndroidDevices()).resolves.toEqual({
      count: 0,
      lastSeenAt: null,
    });
  });

  it("oublie un appareil", async () => {
    await push.forgetAndroidDevice("jeton");

    expect(fcmDevices.removeDevice).toHaveBeenCalledWith("jeton");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/settings");
  });
});

describe("actions emploi du temps", () => {
  it("lit les donnees et les cours", async () => {
    storage.getSchedule.mockResolvedValue({
      courses: [{ uuid: "u1" }],
      ok: true,
      syncedAt: "2026-11-30",
    });

    await expect(schedule.getScheduleData()).resolves.toMatchObject({ ok: true });
    await expect(schedule.getScheduleCourses()).resolves.toEqual([{ uuid: "u1" }]);
  });

  it("synchronise et journalise", async () => {
    storage.syncSchedule.mockResolvedValue({ ok: true, courses: [{}, {}] });

    await schedule.syncScheduleNow();

    expect(storage.logActivity).toHaveBeenCalledWith(
      "schedule_synced",
      "Emploi du temps synchronise : 2 seances",
      "source CESAR"
    );
    expect(cache.revalidatePath).toHaveBeenCalledWith("/schedule");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/today");
  });

  it("refuse une synchronisation en echec", async () => {
    storage.syncSchedule.mockResolvedValue({ ok: false, error: "CESAR absent" });

    await expect(schedule.syncScheduleNow()).rejects.toThrow("CESAR absent");
  });
});

describe("actions simples", () => {
  it("cree un code d'appairage passkey", async () => {
    pairing.createPasskeyPairCode.mockResolvedValue({ code: "123", expiresAt: "2026-12-01" });

    await expect(passkey.createPasskeyPairing()).resolves.toEqual({
      code: "123",
      expiresAt: "2026-12-01",
    });
  });

  it("annule une intention et recharge la liste", async () => {
    storage.resolveIntention.mockResolvedValue(true);
    storage.getIntentions.mockResolvedValue({ intentions: [] });

    await expect(intentions.cancelIntention("i1")).resolves.toBe(true);
    expect(cache.revalidatePath).toHaveBeenCalledWith("/week");
    await expect(intentions.loadIntentions()).resolves.toEqual({ intentions: [] });
  });

  it("lance le brief en mode page-test", async () => {
    scheduler.triggerDailyBrief.mockResolvedValue({ sent: true, devices: 1 });

    await expect(brief.launchDailyBrief()).resolves.toEqual({ sent: true, devices: 1 });
    expect(scheduler.triggerDailyBrief).toHaveBeenCalledWith("page-test");
  });

  it("charge et enregistre le consentement IA", async () => {
    consent.getAiConsent.mockResolvedValue({ accepted: true });
    consent.setAiConsent.mockResolvedValue({ accepted: false });

    await expect(consentActions.loadAiConsent()).resolves.toEqual({ accepted: true });
    await expect(consentActions.acceptAiConsent(false)).resolves.toEqual({ accepted: false });
  });

  it("charge, demarre et arrete le focus", async () => {
    focus.getFocusState.mockResolvedValue({ active: false });
    focus.startFocus.mockResolvedValue({ active: true });
    focus.stopFocus.mockResolvedValue({ active: false });

    await expect(focusActions.loadFocus()).resolves.toEqual({ active: false });
    await expect(focusActions.startFocusSession(25)).resolves.toEqual({ active: true });
    await expect(focusActions.stopFocusSession()).resolves.toEqual({ active: false });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/focus");
  });
});

describe("actions historique", () => {
  it("lit, enregistre et supprime une session", async () => {
    const chatSession = {
      id: "s1",
      title: "Titre",
      messages: [],
      createdAt: "2026-11-30",
      updatedAt: "2026-11-30",
    };
    storage.getChatHistory.mockResolvedValue({ sessions: [] });
    storage.saveChatSession.mockResolvedValue(undefined);
    storage.deleteChatSession.mockResolvedValue(true);

    await expect(history.getChatHistory()).resolves.toEqual({ sessions: [] });
    await history.saveChatSession(chatSession as never);
    expect(storage.saveChatSession).toHaveBeenCalledWith(chatSession);
    await expect(history.deleteChatSession("s1")).resolves.toBe(true);
  });

  it("genere un titre court", async () => {
    appConfig.getTitleModel.mockResolvedValue("modele");
    ai.chatCompletion.mockResolvedValue({ content: '  "Rappel salle"  ' });

    await expect(history.generateConversationTitle("Bonjour")).resolves.toBe("Rappel salle");
  });

  it("retombe sur le contenu quand le modele echoue", async () => {
    appConfig.getTitleModel.mockResolvedValue("modele");
    ai.chatCompletion.mockRejectedValue(new Error("panne"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(history.generateConversationTitle("Un message simple")).resolves.toBe(
      "Un message simple"
    );
    spy.mockRestore();
  });

  it("tronque un contenu long sans titre exploitable", async () => {
    appConfig.getTitleModel.mockResolvedValue("modele");
    ai.chatCompletion.mockResolvedValue({ content: "x".repeat(100) });

    const title = await history.generateConversationTitle(
      "Un contenu tres long qui doit etre coupe proprement apres cinquante caracteres environ"
    );

    expect(title.endsWith("…")).toBe(true);
    expect(title.length).toBeLessThanOrEqual(51);
  });

  it("retombe sur le contenu quand la reponse est vide", async () => {
    appConfig.getTitleModel.mockResolvedValue("modele");
    ai.chatCompletion.mockResolvedValue({ content: "   " });

    await expect(history.generateConversationTitle("Titre simple")).resolves.toBe(
      "Titre simple"
    );
  });
});
