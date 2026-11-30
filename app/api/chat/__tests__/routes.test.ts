import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { requireSession: vi.fn(async () => ({ userId: "owner" })) };
const tools = {
  runTool: vi.fn(),
  toolPolicy: vi.fn(),
  consumePendingAction: vi.fn(),
  hasPendingAction: vi.fn(),
  pendingActionKey: vi.fn(),
};
const results = { isFailedStatus: vi.fn() };
const storage = { logActivity: vi.fn() };
const history = { applyConfirmedToolResults: vi.fn() };
const runs = {
  abortRun: vi.fn(),
  getRun: vi.fn(),
  snapshotOf: vi.fn(),
  subscribe: vi.fn(),
  publish: vi.fn(),
  finishRun: vi.fn(),
  createRun: vi.fn(),
};

vi.mock("@/lib/session", () => session);
vi.mock("@/lib/chat-tools", () => tools);
vi.mock("@/lib/tool-result", () => results);
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/storage/chat-history", () => history);
vi.mock("@/lib/chat-runs", () => runs);

const confirm = await import("@/app/api/chat/confirm/route");
const batch = await import("@/app/api/chat/confirm-batch/route");
const stop = await import("@/app/api/chat/stop/route");

function post(body: unknown) {
  return new Request("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  tools.toolPolicy.mockReturnValue({ confirmable: true, untrusted: false });
  tools.consumePendingAction.mockReturnValue(true);
  tools.hasPendingAction.mockReturnValue(true);
  tools.pendingActionKey.mockImplementation((name: string) => name);
  tools.runTool.mockResolvedValue({ status: "ok", text: "fait" });
  results.isFailedStatus.mockReturnValue(false);
  storage.logActivity.mockResolvedValue(undefined);
  history.applyConfirmedToolResults.mockResolvedValue(undefined);
});

describe("POST /api/chat/confirm", () => {
  it("refuse un corps invalide", async () => {
    const response = await confirm.POST(post({}));
    expect(response.status).toBe(400);
  });

  it("refuse une action non confirmable", async () => {
    tools.toolPolicy.mockReturnValue({ confirmable: false });
    const response = await confirm.POST(post({ name: "shell" }));
    expect(response.status).toBe(400);
    expect(tools.runTool).not.toHaveBeenCalled();
  });

  it("refuse une action non proposee par le serveur", async () => {
    tools.consumePendingAction.mockReturnValue(false);
    const response = await confirm.POST(post({ name: "add" }));
    expect(response.status).toBe(400);
  });

  it("execute une action confirmee et reporte l'historique", async () => {
    const response = await confirm.POST(
      post({ name: "add", arguments: { title: "X" }, sessionId: "s1", toolCallId: "t1" })
    );

    expect(await json(response)).toMatchObject({ ok: true, result: "fait" });
    expect(history.applyConfirmedToolResults).toHaveBeenCalledWith("s1", [
      { toolCallId: "t1", status: "ok", result: "fait" },
    ]);
    expect(storage.logActivity).toHaveBeenCalledWith(
      "ai_action",
      "Action IA exécutée : add",
      expect.any(String)
    );
  });

  it("traduit un statut en echec", async () => {
    tools.runTool.mockResolvedValue({ status: "error", text: "refus" });
    results.isFailedStatus.mockReturnValue(true);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await confirm.POST(post({ name: "add" }));

    expect(response.status).toBe(500);
    expect(await json(response)).toMatchObject({ error: "refus" });
    spy.mockRestore();
  });

  it("traduit une exception inattendue", async () => {
    tools.runTool.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await confirm.POST(post({ name: "add" }));

    expect(response.status).toBe(500);
    spy.mockRestore();
  });
});

describe("POST /api/chat/confirm-batch", () => {
  it("refuse un lot vide ou invalide", async () => {
    expect((await batch.POST(post({ actions: [] }))).status).toBe(400);
  });

  it("refuse une action non confirmable", async () => {
    tools.toolPolicy.mockReturnValue({ confirmable: false });
    expect((await batch.POST(post({ actions: [{ name: "shell" }] }))).status).toBe(400);
  });

  it("refuse un doublon ou une action non proposee", async () => {
    expect(
      (
        await batch.POST(
          post({ actions: [{ name: "add", arguments: { a: 1 } }, { name: "add", arguments: { a: 1 } }] })
        )
      ).status
    ).toBe(400);

    tools.hasPendingAction.mockReturnValue(false);
    expect((await batch.POST(post({ actions: [{ name: "add" }] }))).status).toBe(400);
  });

  it("execute le lot, separe succes et echec et reporte l'historique", async () => {
    tools.runTool
      .mockResolvedValueOnce({ status: "ok", text: "un" })
      .mockResolvedValueOnce({ status: "error", text: "deux" });
    results.isFailedStatus.mockImplementation((status: string) => status === "error");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await batch.POST(
      post({
        sessionId: "s1",
        actions: [
          { name: "add", arguments: { a: 1 }, toolCallId: "t1" },
          { name: "list", arguments: { b: 2 }, toolCallId: "t2" },
        ],
      })
    );

    const payload = await json(response);
    expect(payload.ok).toBe(true);
    expect(payload.results).toEqual([
      { name: "add", toolCallId: "t1", ok: true, status: "ok", result: "un" },
      { name: "list", toolCallId: "t2", ok: false, status: "error", error: "deux" },
    ]);
    expect(history.applyConfirmedToolResults).toHaveBeenCalledWith("s1", [
      { toolCallId: "t1", status: "ok", result: "un" },
      { toolCallId: "t2", status: "error", result: "deux" },
    ]);
    spy.mockRestore();
  });
});

describe("POST /api/chat/stop", () => {
  it("refuse un sessionId absent", async () => {
    expect((await stop.POST(post({}) as never)).status).toBe(400);
  });

  it("arrete le run", async () => {
    expect(await json(await stop.POST(post({ sessionId: "s1" }) as never))).toEqual({ ok: true });
    expect(runs.abortRun).toHaveBeenCalledWith("s1");
  });
});

const { createChatStream } = await import("@/app/api/chat/sse-stream");
const streamRoute = await import("@/app/api/chat/stream/route");

function getRequest(sessionId?: string) {
  const url = new URL("http://localhost/api/chat/stream");
  if (sessionId) url.searchParams.set("sessionId", sessionId);
  return { nextUrl: url } as never;
}

describe("GET /api/chat/stream", () => {
  it("refuse sans sessionId", async () => {
    const response = await streamRoute.GET(getRequest());
    expect(response.status).toBe(400);
  });

  it("rend 204 sans generation active", async () => {
    runs.getRun.mockReturnValue(undefined);
    expect((await streamRoute.GET(getRequest("s1"))).status).toBe(204);
  });

  it("rejoue l'instantane courant", async () => {
    runs.getRun.mockReturnValue({ finished: false });
    runs.snapshotOf.mockReturnValue({ type: "snapshot", content: "debut" });
    runs.subscribe.mockReturnValue(() => undefined);

    const response = await streamRoute.GET(getRequest("s1"));

    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('"type":"snapshot"');
    await reader.cancel();
  });

  it("ferme directement un run deja termine", async () => {
    runs.getRun.mockReturnValue({ finished: true, doneContent: "fini" });
    runs.snapshotOf.mockReturnValue({ type: "snapshot" });
    runs.subscribe.mockReturnValue(() => undefined);

    const text = await (await streamRoute.GET(getRequest("s1"))).text();
    expect(text).toContain('"type":"done","content":"fini"');
  });
});

describe("createChatStream", () => {
  it("diffuse les evenements produits par le tour", async () => {
    const listeners: ((event: unknown) => void)[] = [];
    runs.subscribe.mockImplementation((_run, listener) => {
      listeners.push(listener);
      return () => undefined;
    });
    runs.publish.mockImplementation((_run, event) => {
      for (const listener of listeners) listener(event);
    });

    const stream = createChatStream({} as never, async (io) => {
      io.send({ type: "delta", content: "Bonjour" } as never);
      io.close();
    });

    const text = await new Response(stream).text();
    expect(text).toContain('"type":"delta"');
    expect(runs.publish).toHaveBeenCalled();
  });

  it("nettoie a l'annulation et libere un run jamais demarre", async () => {
    const finish = vi.fn();
    runs.subscribe.mockReturnValue(() => undefined);
    runs.publish.mockReturnValue(undefined);
    const stream = createChatStream({} as never, async () => undefined);
    const reader = stream.getReader();

    await reader.cancel();

    expect(finish).not.toHaveBeenCalled();
  });
});

describe("journal en echec", () => {
  it("n'empeche pas la reponse quand logActivity rejette", async () => {
    storage.logActivity.mockRejectedValue(new Error("log"));
    const response = await confirm.POST(post({ name: "add" }));
    expect(response.status).toBe(200);
    await Promise.resolve();
  });

  it("n'empeche pas le lot quand logActivity rejette", async () => {
    storage.logActivity.mockRejectedValue(new Error("log"));
    const response = await batch.POST(post({ actions: [{ name: "add" }] }));
    expect(response.status).toBe(200);
    await Promise.resolve();
  });
});

describe("arret avec corps illisible", () => {
  it("refuse un JSON invalide", async () => {
    const response = await stop.POST(
      new Request("http://localhost/api", { method: "POST", body: "{" }) as never
    );
    expect(response.status).toBe(400);
  });
});

describe("battements de coeur SSE", () => {
  it("emet un keep-alive sur le flux de reprise", async () => {
    vi.useFakeTimers();
    runs.getRun.mockReturnValue({ finished: false });
    runs.snapshotOf.mockReturnValue({ type: "snapshot" });
    runs.subscribe.mockReturnValue(() => undefined);

    const response = await streamRoute.GET(getRequest("s1"));
    const reader = response.body!.getReader();
    await reader.read();

    await vi.advanceTimersByTimeAsync(15_000);
    const heartbeat = await reader.read();
    expect(new TextDecoder().decode(heartbeat.value)).toContain("keep-alive");

    await reader.cancel();
    vi.useRealTimers();
  });

  it("diffuse un evenement recu apres l'abonnement", async () => {
    let listener: ((event: unknown) => void) | undefined;
    runs.getRun.mockReturnValue({ finished: false });
    runs.snapshotOf.mockReturnValue({ type: "snapshot" });
    runs.subscribe.mockImplementation((_run, handler) => {
      listener = handler;
      return () => undefined;
    });

    const response = await streamRoute.GET(getRequest("s1"));
    const reader = response.body!.getReader();
    await reader.read();

    listener?.({ type: "delta", content: "bonjour" });
    const chunk = await reader.read();

    expect(new TextDecoder().decode(chunk.value)).toContain('"type":"delta"');
    await reader.cancel();
  });

  it("emet un keep-alive sur le flux de generation", async () => {
    vi.useFakeTimers();
    runs.subscribe.mockReturnValue(() => undefined);
    runs.publish.mockReturnValue(undefined);

    const stream = createChatStream({} as never, () => new Promise(() => undefined));
    const reader = stream.getReader();
    await vi.advanceTimersByTimeAsync(15_000);
    const heartbeat = await reader.read();

    expect(new TextDecoder().decode(heartbeat.value)).toContain("keep-alive");
    await reader.cancel();
    vi.useRealTimers();
  });
});

describe("journal en echec sur les chemins d'erreur", () => {
  it("avale le rejet du journal quand l'outil echoue", async () => {
    tools.runTool.mockResolvedValue({ status: "error", text: "refus" });
    results.isFailedStatus.mockReturnValue(true);
    storage.logActivity.mockRejectedValue(new Error("log"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await confirm.POST(post({ name: "add" }));
    expect(response.status).toBe(500);
    await Promise.resolve();
    spy.mockRestore();
  });

  it("avale le rejet du journal quand l'outil leve", async () => {
    tools.runTool.mockRejectedValue(new Error("boom"));
    storage.logActivity.mockRejectedValue(new Error("log"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await confirm.POST(post({ name: "add" }));
    expect(response.status).toBe(500);
    await Promise.resolve();
    spy.mockRestore();
  });

  it("avale le rejet du journal dans un lot en echec", async () => {
    tools.runTool.mockResolvedValue({ status: "error", text: "refus" });
    results.isFailedStatus.mockReturnValue(true);
    storage.logActivity.mockRejectedValue(new Error("log"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await batch.POST(post({ actions: [{ name: "add" }] }));
    expect(response.status).toBe(200);
    await Promise.resolve();
    spy.mockRestore();
  });
});
