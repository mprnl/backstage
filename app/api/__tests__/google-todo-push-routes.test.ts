import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { requireSession: vi.fn(async () => ({ userId: "owner" })) };
const googleActions = {
  fetchGoogleCalendarEvents: vi.fn(),
  createGoogleCalendarEvent: vi.fn(),
  updateGoogleCalendarEvent: vi.fn(),
  deleteGoogleCalendarEvent: vi.fn(),
  fetchGmailMessages: vi.fn(),
  sendGmailReply: vi.fn(),
};
const googleClient = { hasGoogleTokens: vi.fn() };
const cache = {
  getServerCached: vi.fn(),
  setServerCached: vi.fn(),
  invalidateServerCache: vi.fn(),
  invalidateServerCachePattern: vi.fn(),
};
const microsoft = { microsoftGraphFetch: vi.fn() };
const subscriptions = {
  addSubscription: vi.fn(),
  removeSubscription: vi.fn(),
  getSubscriptions: vi.fn(),
};
const push = { configureVapid: vi.fn(), sendPushNotification: vi.fn() };

vi.mock("@/lib/session", () => session);
vi.mock("@/lib/google-actions", () => googleActions);
vi.mock("@/lib/google-client", () => googleClient);
vi.mock("@/lib/server-cache", () => cache);
vi.mock("@/lib/microsoft-client", () => microsoft);
vi.mock("@/lib/push-subscriptions", () => subscriptions);
vi.mock("@/lib/send-push", () => push);

const calendar = await import("@/app/api/calendar/route");
const gmail = await import("@/app/api/gmail/route");
const todo = await import("@/app/api/todo/route");
const pushRoute = await import("@/app/api/push/route");

function request(body: unknown) {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.requireSession.mockResolvedValue({ userId: "owner" });
  googleClient.hasGoogleTokens.mockResolvedValue(true);
  cache.getServerCached.mockReturnValue(null);
});

describe("calendrier", () => {
  it("cree un evenement valide et invalide le cache", async () => {
    googleActions.createGoogleCalendarEvent.mockResolvedValue("evt-1");

    const response = await calendar.POST(
      request({
        summary: "Concert",
        start: "2026-12-01T20:00:00Z",
        end: "2026-12-01T23:00:00Z",
        location: "Trabendo",
      })
    );

    expect(await json(response)).toEqual({ success: true, id: "evt-1" });
    expect(cache.invalidateServerCache).toHaveBeenCalledWith("calendar:list");
  });

  it("refuse un evenement sans titre ou avec des dates invalides", async () => {
    expect((await calendar.POST(request({ summary: " " }))).status).toBe(400);
    expect(
      (
        await calendar.POST(
          request({ summary: "X", start: "2026-12-02", end: "2026-12-01" })
        )
      ).status
    ).toBe(400);
  });

  it("modifie et supprime un evenement", async () => {
    googleActions.updateGoogleCalendarEvent.mockResolvedValue(undefined);
    googleActions.deleteGoogleCalendarEvent.mockResolvedValue(undefined);

    expect(await json(await calendar.PATCH(request({ eventId: "e1", summary: "X" })))).toEqual({
      success: true,
    });
    expect(await json(await calendar.DELETE(request({ eventId: "e1" })))).toEqual({
      success: true,
    });
    expect((await calendar.PATCH(request({}))).status).toBe(400);
    expect((await calendar.DELETE(request({}))).status).toBe(400);
  });
});

describe("gmail", () => {
  it("envoie une reponse et invalide le cache", async () => {
    googleActions.sendGmailReply.mockResolvedValue("msg-1");

    const response = await gmail.POST(request({ emailId: "m1", responseText: "Merci" }));

    expect(await json(response)).toEqual({ success: true, id: "msg-1" });
    expect(cache.invalidateServerCachePattern).toHaveBeenCalledWith(/^gmail:list/);
  });

  it("rend 500 quand l'envoi echoue", async () => {
    googleActions.sendGmailReply.mockRejectedValue(new Error("refus"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await gmail.POST(request({}))).status).toBe(500);
    spy.mockRestore();
  });
});

describe("todo", () => {
  function getRequest(listId?: string) {
    const url = new URL("http://localhost/api/todo");
    if (listId) url.searchParams.set("listId", listId);
    return { nextUrl: url } as never;
  }

  it("liste les taches d'une liste", async () => {
    microsoft.microsoftGraphFetch.mockResolvedValue({ value: [{ id: "t1" }] });

    const response = await todo.GET(getRequest("l1"));

    expect(await json(response)).toEqual({ tasks: [{ id: "t1" }] });
    expect(cache.setServerCached).toHaveBeenCalled();
  });

  it("liste les listes sans identifiant", async () => {
    microsoft.microsoftGraphFetch.mockResolvedValue({ value: [{ id: "l1" }] });

    expect(await json(await todo.GET(getRequest()))).toEqual({ lists: [{ id: "l1" }] });
  });

  it("marque une tache terminee ou non", async () => {
    microsoft.microsoftGraphFetch.mockResolvedValue(undefined);

    expect(await json(await todo.PATCH(request({ listId: "l1", taskId: "t1" })))).toEqual({
      success: true,
    });
    await todo.PATCH(request({ listId: "l1", taskId: "t1", completed: false }));
    expect(microsoft.microsoftGraphFetch).toHaveBeenLastCalledWith(
      expect.stringContaining("/tasks/t1"),
      expect.objectContaining({ body: JSON.stringify({ status: "notStarted" }) })
    );
    expect((await todo.PATCH(request({ listId: "l1" }))).status).toBe(400);
  });

  it("traduit une panne Graph en erreur externe", async () => {
    microsoft.microsoftGraphFetch.mockRejectedValue(new Error("Graph absent"));
    const response = await todo.GET(getRequest());
    expect(response.status).toBe(503);
  });
});

describe("push", () => {
  const endpoint = "https://push.example/1";
  const keys = { p256dh: "p", auth: "a" };

  it("compte les abonnements", async () => {
    subscriptions.getSubscriptions.mockResolvedValue([{ endpoint, keys }]);
    expect(await json(await pushRoute.GET())).toEqual({
      count: 1,
      endpoints: [`${endpoint.slice(0, 60)}...`],
    });
  });

  it("ajoute un abonnement valide", async () => {
    subscriptions.addSubscription.mockResolvedValue(undefined);
    expect(await json(await pushRoute.POST(request({ endpoint, keys })))).toEqual({ ok: true });
    expect((await pushRoute.POST(request({ endpoint: "pas une url", keys }))).status).toBe(400);
  });

  it("envoie une notification de test et separe succes et echecs", async () => {
    subscriptions.getSubscriptions.mockResolvedValue([
      { endpoint, keys },
      { endpoint: "https://push.example/2", keys },
    ]);
    push.sendPushNotification
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Object.assign(new Error("refus"), { statusCode: 410 }));

    const response = await pushRoute.PUT(request({ title: "T", message: "M" }));

    expect(await json(response)).toMatchObject({ sent: 1, failed: 1, count: 2 });
    expect(push.configureVapid).toHaveBeenCalled();
  });

  it("rend zero envoi sans abonnement", async () => {
    subscriptions.getSubscriptions.mockResolvedValue([]);
    expect(await json(await pushRoute.PUT(request({})))).toEqual({
      sent: 0,
      failed: 0,
      count: 0,
      endpoints: [],
    });
  });

  it("supprime un abonnement ou tous les abonnements", async () => {
    subscriptions.getSubscriptions.mockResolvedValue([{ endpoint, keys }]);
    subscriptions.removeSubscription.mockResolvedValue(undefined);

    expect(await json(await pushRoute.DELETE(request({ endpoint })))).toEqual({ ok: true });
    expect(await json(await pushRoute.DELETE(request({ all: true })))).toEqual({
      ok: true,
      cleared: "1 web push",
    });
    expect((await pushRoute.DELETE(request({}))).status).toBe(400);
  });
});

describe("push — corps illisible", () => {
  it("traite un PUT sans JSON comme un payload vide", async () => {
    subscriptions.getSubscriptions.mockResolvedValue([]);
    const response = await pushRoute.PUT(
      new Request("http://localhost/api/push", { method: "PUT", body: "{" }) as never
    );
    expect(response.status).toBe(200);
  });
});
