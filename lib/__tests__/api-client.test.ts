import { beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/lib/api-client";

const fetchMock = vi.fn<typeof fetch>();

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function respondWith(body: unknown, init: ResponseInit = {}) {
  fetchMock.mockImplementation(async () => jsonResponse(body, init));
}

function sseResponse(chunks: string[]) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function lastCall() {
  return fetchMock.mock.calls.at(-1) as [string, RequestInit];
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("api — lecture JSON", () => {
  it("appelle la route avec les en-tetes et l'origine de session", async () => {
    respondWith({ gmail: true, calendar: false });

    await expect(api.googleStatus()).resolves.toEqual({ gmail: true, calendar: false });

    const [url, init] = lastCall();
    expect(url).toBe("/api/auth/google/status");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
  });

  it("rend null pour un corps vide", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 200 }));

    await expect(api.schedule.get()).resolves.toBeNull();
  });

  it("remonte le message d'erreur JSON avec sa reference", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: "Calendrier non lie" },
        { status: 409, headers: { "x-request-id": "req-42" } }
      )
    );

    await expect(api.googleHealth()).rejects.toThrow(
      "Calendrier non lie (réf. req:req-42)"
    );
  });

  it("garde un message generique pour un corps d'erreur non JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>500</html>", { status: 500 }));

    await expect(api.microsoftStatus()).rejects.toThrow("Erreur 500");
  });
});

describe("api — routes de domaine", () => {
  it("construit les routes emploi du temps", async () => {
    respondWith({ ok: true });

    await api.schedule.get();
    expect(lastCall()[0]).toBe("/api/schedule");
    expect(lastCall()[1].method).toBeUndefined();

    await api.schedule.sync();
    expect(lastCall()[1].method).toBe("POST");
  });

  it("lit le rail des modules et les listes Microsoft To Do", async () => {
    respondWith({ items: [] });

    await api.moduleRail();
    expect(lastCall()[0]).toBe("/api/modules/rail");

    await api.todo.lists();
    expect(lastCall()[0]).toBe("/api/todo");
  });

  it("encode la liste et la tache Microsoft To Do", async () => {
    respondWith({ tasks: [] });

    await api.todo.tasks("liste 1");
    expect(lastCall()[0]).toBe("/api/todo?listId=liste%201");

    await api.todo.complete("liste 1", "tache 2", true);
    expect(lastCall()[1].method).toBe("PATCH");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      listId: "liste 1",
      taskId: "tache 2",
      completed: true,
    });
  });

  it("encode la recherche Gmail et le corps d'envoi", async () => {
    respondWith({ messages: [] });

    await api.gmail.list("is:unread");
    expect(lastCall()[0]).toBe("/api/gmail?q=is%3Aunread");

    await api.gmail.list();
    expect(lastCall()[0]).toBe("/api/gmail");

    await api.gmail.send("msg-1", "Merci");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      emailId: "msg-1",
      responseText: "Merci",
    });
  });

  it("encode la fenetre du calendrier et les mutations", async () => {
    respondWith({ success: true });

    await api.calendar.list("2026-11-30T00:00:00Z", "2026-12-01T00:00:00Z");
    expect(lastCall()[0]).toBe(
      "/api/calendar?timeMin=2026-11-30T00%3A00%3A00Z&timeMax=2026-12-01T00%3A00%3A00Z"
    );

    await api.calendar.create({ summary: "Point", start: "a", end: "b" });
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      summary: "Point",
      start: "a",
      end: "b",
    });

    await api.calendar.update("evt-1", { summary: "Modifie" });
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      eventId: "evt-1",
      summary: "Modifie",
    });

    await api.calendar.remove("evt-1");
    expect(lastCall()[1].method).toBe("DELETE");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({ eventId: "evt-1" });
  });

  it("poste une action confirmee et un lot d'actions", async () => {
    respondWith({ ok: true });

    await api.chat.confirmAction("add", { title: "X" });
    expect(lastCall()[0]).toBe("/api/chat/confirm");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      name: "add",
      arguments: { title: "X" },
    });

    await api.chat.confirmBatch([{ name: "add", arguments: {} }], "sess-1");
    expect(lastCall()[0]).toBe("/api/chat/confirm-batch");
    expect(JSON.parse(lastCall()[1].body as string)).toEqual({
      actions: [{ name: "add", arguments: {} }],
      sessionId: "sess-1",
    });
  });
});

describe("api.chat.stream", () => {
  it("transmet les evenements SSE valides et ignore le bruit", async () => {
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"type":"text","delta":"Bon"}\n\n',
        "data: \n\n",
        'data: {"type":"text","delta":"jour"}\n\n',
        "data: pas-json\n\n",
        "event: ping\n\n",
      ])
    );
    const events: unknown[] = [];

    await api.chat.stream(
      [{ role: "user", content: "Salut" }],
      (event) => events.push(event),
      undefined,
      "sess-1",
      "ctx"
    );

    expect(events).toEqual([
      { type: "text", delta: "Bon" },
      { type: "text", delta: "jour" },
    ]);
    const body = JSON.parse(lastCall()[1].body as string);
    expect(body).toMatchObject({ model: "general", sessionId: "sess-1", actionContext: "ctx" });
  });

  it("leve une erreur lisible quand la route refuse", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: "Generation deja active" }, { status: 429 })
    );

    await expect(api.chat.stream([], () => undefined)).rejects.toThrow(
      "Generation deja active"
    );
  });
});

describe("api.chat.resume et stop", () => {
  it("rend false sur 204 et true quand un flux est disponible", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(api.chat.resume("sess-1", () => undefined)).resolves.toBe(false);

    fetchMock.mockResolvedValueOnce(sseResponse(['data: {"type":"done"}\n\n']));
    const events: unknown[] = [];
    await expect(
      api.chat.resume("sess-1", (event) => events.push(event))
    ).resolves.toBe(true);
    expect(events).toEqual([{ type: "done" }]);
    expect(lastCall()[0]).toBe("/api/chat/stream?sessionId=sess-1");
  });

  it("leve une erreur de reprise quand la route repond en echec", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 500 }));

    await expect(api.chat.resume("sess-1", () => undefined)).rejects.toThrow("Erreur 500");
  });

  it("avale un echec reseau du bouton Stop", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));

    await expect(api.chat.stop("sess-1")).resolves.toBeUndefined();
    expect(lastCall()[1]).toMatchObject({ method: "POST", keepalive: true });
  });
});
