import { beforeEach, describe, it, expect, vi } from "vitest";

// getClientConfig() lit ces variables au moment de l'appel.
process.env.NEXT_PUBLIC_API_URL = "https://example.test";
process.env.IA_API_KEY = "test-key";

const { mockCreate, mockResponsesCreate } = vi.hoisted(() => ({
  mockCreate: vi.fn(),
  mockResponsesCreate: vi.fn(),
}));

vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: mockCreate } };
    responses = { create: mockResponsesCreate };
  },
}));

const { chatOpenAI, responsesOpenAI, streamOpenAI } = await import(
  "@/lib/ai-providers/openai"
);

beforeEach(() => {
  vi.clearAllMocks();
});

async function* fakeCompletions(chunks: unknown[]) {
  for (const c of chunks) yield c;
}

function tc(index: number, id: string | undefined, args: string, name?: string) {
  return {
    index,
    id,
    type: "function",
    function: { name, arguments: args },
  };
}

function chunk(delta: unknown, finish?: string) {
  return { choices: [{ delta, ...(finish ? { finish_reason: finish } : {}) }] };
}

async function collectEvents(chunks: unknown[]) {
  mockCreate.mockResolvedValue(fakeCompletions(chunks));
  const events: { type: string; name?: string; arguments?: string; content?: string }[] = [];
  for await (const e of streamOpenAI("test-model", [{ role: "user", content: "hi" }], [])) {
    events.push(e as { type: string; name?: string; arguments?: string; content?: string });
  }
  return events;
}

describe("streamOpenAI — accumulation des tool calls", () => {
  it("concatène les fragments d'arguments streamés incrémentalement", async () => {
    const events = await collectEvents([
      chunk({ tool_calls: [tc(0, "call_1", '{"title":"T', "add_reminder")] }),
      chunk({ tool_calls: [tc(0, undefined, 'est","due_at":"2026-01-01T10:00:00"}')] }),
      chunk({}, "tool_calls"),
    ]);
    const start = events.find((e) => e.type === "tool_start");
    expect(start).toBeDefined();
    expect(start!.name).toBe("add_reminder");
    expect(start!.arguments).toBe('{"title":"Test","due_at":"2026-01-01T10:00:00"}');
  });

  it("remplace un appel complet répété à chaque chunk (provider qui renvoie l'id systématiquement)", async () => {
    const events = await collectEvents([
      chunk({ tool_calls: [tc(0, "call_1", '{"query":"a"}', "web_search")] }),
      chunk({ tool_calls: [tc(0, "call_1", '{"query":"ab"}', "web_search")] }),
      chunk({}, "tool_calls"),
    ]);
    const start = events.find((e) => e.type === "tool_start");
    expect(start!.arguments).toBe('{"query":"ab"}');
  });

  it("émet quand même les tool calls accumulés si le stream s'arrête sur stop", async () => {
    const events = await collectEvents([
      chunk({ tool_calls: [tc(0, "call_1", '{"query":"test"}', "web_search")] }),
      chunk({}, "stop"),
    ]);
    expect(events.some((e) => e.type === "tool_start")).toBe(true);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });

  it("transmet raisonnement, texte et fin normale", async () => {
    const events = await collectEvents([
      chunk({ reasoning_content: "je reflechis" }),
      chunk({ content: "Bon" }),
      chunk({ content: "jour" }),
      chunk({}, "stop"),
    ]);

    expect(events.filter((e) => e.type === "reasoning")).toHaveLength(1);
    expect(events.filter((e) => e.type === "delta").map((e) => e.content)).toEqual([
      "Bon",
      "jour",
    ]);
    expect(events.at(-1)).toEqual({ type: "done", content: "Bonjour" });
  });

  it("termine aussi quand le flux s'arrete sans finish_reason", async () => {
    const events = await collectEvents([chunk({ content: "seul" })]);

    expect(events.at(-1)).toEqual({ type: "done", content: "seul" });
  });

  it("rend un done vide quand le flux ne produit rien", async () => {
    const events = await collectEvents([]);

    expect(events).toEqual([{ type: "done", content: "" }]);
  });

  it("convertit les outils et les appels assistants du flux", async () => {
    mockCreate.mockResolvedValue(fakeCompletions([chunk({ content: "ok" }, "stop")]));

    const events: unknown[] = [];
    for await (const event of streamOpenAI(
      "modele",
      [
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "c1", function: { name: "add", arguments: "{}" } }],
        },
      ] as never,
      [{ name: "add", description: "Ajoute", parameters: { type: "object" } }]
    )) {
      events.push(event);
    }

    const params = mockCreate.mock.calls[0]?.[0];
    expect(params.tools).toEqual([
      {
        type: "function",
        function: { name: "add", description: "Ajoute", parameters: { type: "object" } },
      },
    ]);
    expect(params.messages[0].tool_calls).toEqual([
      { id: "c1", type: "function", function: { name: "add", arguments: "{}" } },
    ]);
    expect(events.at(-1)).toEqual({ type: "done", content: "ok" });
  });

  it("journalise et propage une erreur du provider", async () => {
    const error = Object.assign(new Error("panne"), { status: 503 });
    mockCreate.mockRejectedValue(error);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(
      (async () => {
        for await (const _event of streamOpenAI("modele", [], [])) {
          // consommation
        }
      })()
    ).rejects.toThrow("panne");
    expect(spy).toHaveBeenCalledWith(
      "[streamOpenAI] modele failed:",
      expect.stringContaining("status=503")
    );
    spy.mockRestore();
  });
});

describe("chatOpenAI", () => {
  it("convertit les messages, les outils et la reponse", async () => {
    mockCreate.mockResolvedValue({
      choices: [
        {
          message: {
            content: "bonjour",
            tool_calls: [
              { id: "c1", type: "function", function: { name: "add", arguments: "{}" } },
              { id: "c2", type: "autre", function: { name: "ignore", arguments: "{}" } },
            ],
          },
        },
      ],
    });

    const result = await chatOpenAI(
      "modele",
      [
        { role: "system", content: "systeme" },
        { role: "tool", tool_call_id: "c1", content: "resultat" },
        {
          role: "assistant",
          content: null,
          tool_calls: [{ id: "c1", function: { name: "add", arguments: "{}" } }],
        },
        { role: "user", content: "salut" },
      ] as never,
      [{ name: "add", description: "Ajoute", parameters: { type: "object" } }],
      undefined,
      "sess-1"
    );

    expect(result).toEqual({
      content: "bonjour",
      toolCalls: [{ id: "c1", name: "add", arguments: "{}" }],
    });
    const params = mockCreate.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      model: "modele",
      tool_choice: "auto",
      temperature: 0.7,
      max_tokens: 2048,
    });
    expect(params.messages).toEqual([
      { role: "system", content: "systeme" },
      { role: "tool", tool_call_id: "c1", content: "resultat" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "c1", type: "function", function: { name: "add", arguments: "{}" } }],
      },
      { role: "user", content: "salut" },
    ]);
    expect(params.tools).toEqual([
      {
        type: "function",
        function: { name: "add", description: "Ajoute", parameters: { type: "object" } },
      },
    ]);
  });
});

describe("responsesOpenAI", () => {
  it("separe les consignes systeme de l'entree", async () => {
    mockResponsesCreate.mockResolvedValue({ output_text: "reponse" });

    await expect(
      responsesOpenAI(
        "muse-spark",
        [
          { role: "system", content: "consigne 1" },
          { role: "system", content: "consigne 2" },
          { role: "user", content: "salut" },
        ] as never,
        undefined,
        "sess-1"
      )
    ).resolves.toEqual({ content: "reponse", toolCalls: [] });

    const params = mockResponsesCreate.mock.calls[0]?.[0];
    expect(params.instructions).toBe("consigne 1\n\nconsigne 2");
    expect(params.input).toEqual([{ role: "user", content: "salut" }]);
    expect(params.max_output_tokens).toBe(512);
  });

  it("rend une chaine vide quand la reponse n'a pas de texte", async () => {
    mockResponsesCreate.mockResolvedValue({});

    await expect(responsesOpenAI("muse-spark", [] as never)).resolves.toEqual({
      content: "",
      toolCalls: [],
    });
  });
});
