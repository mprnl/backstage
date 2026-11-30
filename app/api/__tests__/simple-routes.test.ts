import { beforeEach, describe, expect, it, vi } from "vitest";

const session = {
  requireSession: vi.fn(async () => ({ userId: "owner" })),
  getSession: vi.fn(async () => ({ userId: "owner" })),
  clearSession: vi.fn(async () => undefined),
};
const fsPromises = {
  readdir: vi.fn(),
  readFile: vi.fn(),
  rm: vi.fn(),
  unlink: vi.fn(),
};
const storage = {
  getGallery: vi.fn(),
  updateGalleryItem: vi.fn(),
  getSchedule: vi.fn(),
  syncSchedule: vi.fn(),
  logActivity: vi.fn(),
  readJsonSafe: vi.fn(),
  findSimilarMemoryFacts: vi.fn(),
  addMemoryFact: vi.fn(),
};
const google = { getGoogleHealth: vi.fn() };
const microsoft = { isMicrosoftLinked: vi.fn() };
const cache = {
  getServerCached: vi.fn(),
  setServerCached: vi.fn(),
  invalidateServerCache: vi.fn(),
};
const push = { getVapidDetails: vi.fn() };
const fcm = { authenticateDevice: vi.fn(), redeemPairCode: vi.fn() };
const config = { getConfig: vi.fn() };
const dedup = { hasNewInformation: vi.fn() };
const logger = { serverLog: vi.fn() };
const brief = { generateDailyBrief: vi.fn() };
const reminders = {
  completeReminder: vi.fn(),
  recurReminder: vi.fn(),
  snoozeReminder: vi.fn(),
};
const nextCache = { revalidatePath: vi.fn() };

vi.mock("fs", () => ({ promises: fsPromises }));
vi.mock("@/lib/session", () => session);
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/google-client", () => google);
vi.mock("@/lib/microsoft-client", () => microsoft);
vi.mock("@/lib/server-cache", () => cache);
vi.mock("@/lib/send-push", () => push);
vi.mock("@/lib/fcm-devices", () => fcm);
vi.mock("@/lib/config", () => config);
vi.mock("@/lib/memory-dedup", () => dedup);
vi.mock("@/lib/logger", () => logger);
vi.mock("@/lib/daily-brief", () => brief);
vi.mock("@/modules/reminders", () => reminders);
vi.mock("next/cache", () => nextCache);

const account = await import("@/app/api/account/delete/route");
const googleHealth = await import("@/app/api/auth/google/health/route");
const microsoftStatus = await import("@/app/api/auth/microsoft/status/route");
const logout = await import("@/app/api/auth/logout/route");
const sessionRoute = await import("@/app/api/auth/session/route");
const dailyBrief = await import("@/app/api/daily-brief/route");
const exportRoute = await import("@/app/api/export/route");
const gallery = await import("@/app/api/gallery/route");
const remember = await import("@/app/api/memory/remember/route");
const vapid = await import("@/app/api/push/vapid-key/route");
const pair = await import("@/app/api/push/fcm/pair/route");
const schedule = await import("@/app/api/schedule/route");
const done = await import("@/app/api/reminders/[id]/done/route");
const recur = await import("@/app/api/reminders/[id]/recur/route");
const snooze = await import("@/app/api/reminders/[id]/snooze/route");

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function body(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.requireSession.mockResolvedValue({ userId: "owner" });
  session.getSession.mockResolvedValue({ userId: "owner" });
});

describe("routes d'authentification", () => {
  it("vide la session et rend ok", async () => {
    const response = await logout.POST();
    expect(await body(response)).toEqual({ ok: true });
    expect(session.clearSession).toHaveBeenCalled();
  });

  it("annonce la session authentifiee ou absente", async () => {
    expect(await body(await sessionRoute.GET())).toEqual({ authenticated: true });
    session.getSession.mockResolvedValue(null as never);
    expect(await body(await sessionRoute.GET())).toEqual({ authenticated: false });
  });

  it("rend les empreintes Android", async () => {
    config.getConfig.mockReturnValue({ ANDROID_CERT_SHA256: " aa:bb " });
    const response = await (await import("@/app/api/assetlinks/route")).GET();
    const payload = (await body(response)) as unknown as { target: { sha256_cert_fingerprints: string[] } }[];
    expect(payload[0].target.sha256_cert_fingerprints).toEqual(["AA:BB"]);
  });
});

describe("routes de sante", () => {
  it("rend le cache Google quand il existe", async () => {
    cache.getServerCached.mockReturnValue({ gmail: {}, calendar: {} });
    const response = await googleHealth.GET();
    expect(await body(response)).toEqual({ gmail: {}, calendar: {} });
    expect(google.getGoogleHealth).not.toHaveBeenCalled();
  });

  it("calcule et met en cache la sante Google", async () => {
    cache.getServerCached.mockReturnValue(null);
    google.getGoogleHealth.mockResolvedValue({ linked: true });
    const response = await googleHealth.GET();
    expect(await body(response)).toEqual({ gmail: { linked: true }, calendar: { linked: true } });
    expect(cache.setServerCached).toHaveBeenCalled();
  });

  it("rend le statut Microsoft, depuis le cache ou le client", async () => {
    cache.getServerCached.mockReturnValueOnce({ linked: true });
    expect(await body(await microsoftStatus.GET())).toEqual({ linked: true });

    cache.getServerCached.mockReturnValueOnce(null);
    microsoft.isMicrosoftLinked.mockResolvedValue(false);
    expect(await body(await microsoftStatus.GET())).toEqual({ linked: false });
  });

  it("rend 500 quand Microsoft echoue", async () => {
    cache.getServerCached.mockReturnValue(null);
    microsoft.isMicrosoftLinked.mockRejectedValue(new Error("panne"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await microsoftStatus.GET();
    expect(response.status).toBe(500);
    expect(await body(response)).toEqual({ linked: false });
    spy.mockRestore();
  });
});

describe("routes gallery, agenda et brief", () => {
  it("lit et met a jour la galerie", async () => {
    storage.getGallery.mockResolvedValue({ items: [] });
    expect(await body(await gallery.GET())).toEqual({ items: [] });

    storage.updateGalleryItem.mockResolvedValue({ id: "g1" });
    expect(await body(await gallery.PATCH(jsonRequest({ id: "g1" }) as never))).toEqual({ id: "g1" });

    const missing = await gallery.PATCH(jsonRequest({}) as never);
    expect(missing.status).toBe(400);

    storage.updateGalleryItem.mockResolvedValue(null);
    const unknown = await gallery.PATCH(jsonRequest({ id: "absent" }) as never);
    expect(unknown.status).toBe(404);
  });

  it("lit et synchronise l'agenda", async () => {
    storage.getSchedule.mockResolvedValue({ ok: true, courses: [] });
    expect(await body(await schedule.GET())).toEqual({ ok: true, courses: [] });

    storage.syncSchedule.mockResolvedValue({ ok: true, courses: [{}] });
    storage.logActivity.mockResolvedValue(undefined);
    expect(await body(await schedule.POST({} as never))).toEqual({ ok: true, courses: [{}] });
    expect(storage.logActivity).toHaveBeenCalled();
  });

  it("signale une synchronisation en echec", async () => {
    storage.syncSchedule.mockResolvedValue({ ok: false, error: "CESAR absent" });
    const response = await schedule.POST({} as never);
    expect(response.status).toBe(502);
    expect(await body(response)).toEqual({ error: "CESAR absent" });
  });

  it("lit et genere le brief", async () => {
    storage.readJsonSafe.mockResolvedValue({ briefs: [{ date: "2026-11-30" }] });
    expect(await body(await dailyBrief.GET())).toEqual({ brief: { date: "2026-11-30" } });

    brief.generateDailyBrief.mockResolvedValue("Resume");
    expect(await body(await dailyBrief.POST())).toEqual({ brief: "Resume" });
  });
});

describe("routes memoire et push", () => {
  it("enregistre un fait nouveau", async () => {
    storage.findSimilarMemoryFacts.mockResolvedValue(null);
    dedup.hasNewInformation.mockReturnValue(true);
    storage.addMemoryFact.mockResolvedValue({ id: "f1" });
    storage.logActivity.mockResolvedValue(undefined);

    const response = await remember.POST(
      jsonRequest({ content: "Aime le jazz", category: "preference" }) as never
    );

    expect(await body(response)).toEqual({ fact: { id: "f1" }, alreadyExisted: false });
    expect(storage.addMemoryFact).toHaveBeenCalledWith("Aime le jazz", "preference", {
      source: "tool",
      confidence: undefined,
    });
  });

  it("rend le fait existant sans doublon", async () => {
    storage.findSimilarMemoryFacts.mockResolvedValue({ id: "f1", content: "Aime le jazz" });
    dedup.hasNewInformation.mockReturnValue(false);

    const response = await remember.POST(
      jsonRequest({ content: "Aime le jazz", category: "preference" }) as never
    );

    expect(await body(response)).toEqual({
      fact: { id: "f1", content: "Aime le jazz" },
      alreadyExisted: true,
    });
  });

  it("refuse un payload memoire invalide", async () => {
    const response = await remember.POST(jsonRequest({ content: "" }) as never);
    expect(response.status).toBe(400);
  });

  it("rend la cle VAPID ou une erreur", async () => {
    push.getVapidDetails.mockReturnValueOnce({ publicKey: "pub" });
    expect(await body(await vapid.GET())).toEqual({ key: "pub" });

    push.getVapidDetails.mockReturnValueOnce({ publicKey: "" });
    const response = await vapid.GET();
    expect(response.status).toBe(500);
  });

  it("appaire ou rafraichit un appareil Android", async () => {
    fcm.authenticateDevice.mockResolvedValue(true);
    expect(
      await body(await pair.POST(jsonRequest({ token: "x".repeat(20), secret: "y".repeat(20) })))
    ).toEqual({ ok: true, refreshed: true });

    fcm.redeemPairCode.mockResolvedValue({ secret: "secret" });
    expect(await body(await pair.POST(jsonRequest({ token: "x".repeat(20), code: "1234" })))).toEqual({
      ok: true,
      secret: "secret",
    });
  });

  it("refuse un JSON invalide, un secret inconnu et un code absent", async () => {
    const bad = await pair.POST(
      new Request("http://localhost/api", { method: "POST", body: "{" })
    );
    expect(bad.status).toBe(400);

    fcm.authenticateDevice.mockResolvedValue(false);
    const unknown = await pair.POST(
      jsonRequest({ token: "x".repeat(20), secret: "y".repeat(20) })
    );
    expect(unknown.status).toBe(401);

    const missing = await pair.POST(jsonRequest({ token: "x".repeat(20) }));
    expect(missing.status).toBe(400);
  });
});

describe("routes de rappels", () => {
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  it("marque un rappel fait", async () => {
    reminders.completeReminder.mockResolvedValue(true);
    const response = await done.POST({} as never, params("r1") as never);
    expect(await body(response)).toEqual({ ok: true });
    expect(nextCache.revalidatePath).toHaveBeenCalledWith("/reminders");
  });

  it("rend 404 pour un rappel inconnu", async () => {
    reminders.completeReminder.mockResolvedValue(false);
    const response = await done.POST({} as never, params("absent") as never);
    expect(response.status).toBe(404);
  });

  it("programme la recurrence ou rend le motif", async () => {
    reminders.recurReminder.mockResolvedValue({ ok: true, nextDue: "2026-12-01" });
    expect(await body(await recur.POST({} as never, params("r1") as never))).toEqual({
      ok: true,
      nextDue: "2026-12-01",
    });

    reminders.recurReminder.mockResolvedValue({ ok: false, reason: "Pas de récurrence" });
    expect(await body(await recur.POST({} as never, params("r1") as never))).toEqual({
      ok: false,
      reason: "Pas de récurrence",
    });

    reminders.recurReminder.mockResolvedValue({ ok: false, reason: "Rappel introuvable" });
    const response = await recur.POST({} as never, params("absent") as never);
    expect(response.status).toBe(404);
  });

  it("reporte un rappel", async () => {
    reminders.snoozeReminder.mockResolvedValue(true);
    expect(await body(await snooze.POST({} as never, params("r1") as never))).toEqual({ ok: true });

    reminders.snoozeReminder.mockResolvedValue(false);
    const response = await snooze.POST({} as never, params("absent") as never);
    expect(response.status).toBe(404);
  });
});

describe("suppression des donnees", () => {
  it("supprime fichiers et dossiers sauf les marqueurs d'infrastructure", async () => {
    fsPromises.readdir.mockResolvedValue([
      { name: "reminders.json", isDirectory: () => false },
      { name: "backups", isDirectory: () => true },
      { name: ".auth-secret", isDirectory: () => false },
    ]);
    fsPromises.unlink.mockResolvedValue(undefined);
    fsPromises.rm.mockResolvedValue(undefined);

    const response = await account.POST();
    expect(await body(response)).toEqual({ ok: true, removed: 2 });
    expect(fsPromises.unlink).toHaveBeenCalledTimes(1);
    expect(fsPromises.rm).toHaveBeenCalledTimes(1);
  });

  it("continue quand un fichier ne peut pas etre supprime", async () => {
    fsPromises.readdir.mockResolvedValue([{ name: "bloque", isDirectory: () => false }]);
    fsPromises.unlink.mockRejectedValue(new Error("refus"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await account.POST();
    expect(await body(response)).toEqual({ ok: true, removed: 0 });
    spy.mockRestore();
  });

  it("exporte les fichiers JSON sans les secrets", async () => {
    fsPromises.readdir.mockResolvedValue([
      { name: "reminders.json", isFile: () => true },
      { name: "users.json", isFile: () => true },
      { name: "dossier", isFile: () => false },
    ]);
    fsPromises.readFile.mockResolvedValue('{"reminders":[]}');

    const response = await exportRoute.GET();
    const text = await response.text();
    expect(text).toContain("reminders.json");
    expect(text).not.toContain("users.json");
    expect(response.headers.get("Content-Disposition")).toContain("backstage-export-");
  });
});
