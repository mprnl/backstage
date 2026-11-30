import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ getConfig: vi.fn() }));
const openai = vi.hoisted(() => {
  const create = vi.fn();
  const ctor = vi.fn(function (
    this: { chat: unknown },
    _options: Record<string, unknown>
  ) {
    this.chat = { completions: { create } };
  });
  return { create, ctor };
});

vi.mock("@/lib/config", () => config);
vi.mock("openai", () => ({ default: openai.ctor }));

const { groqJson, isGroqConfigured } = await import("@/lib/ai-providers/groq");

function completion(content: string) {
  return { choices: [{ message: { content } }] };
}

function httpError(status: number, message = String(status)) {
  return Object.assign(new Error(message), { status });
}

function setConfig(overrides: Record<string, unknown> = {}) {
  config.getConfig.mockReturnValue({
    GROQ_API_KEY: "cle-1",
    GROQ_API_KEYS: undefined,
    GROQ_MODEL: "modele-groq",
    GROQ_BASE_URL: "https://groq.example/v1",
    GROQ_SCAN_DELAY_MS: undefined,
    ...overrides,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setConfig();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("isGroqConfigured", () => {
  it("detecte une cle unique ou un pool", () => {
    expect(isGroqConfigured()).toBe(true);

    setConfig({ GROQ_API_KEY: undefined });
    expect(isGroqConfigured()).toBe(false);

    setConfig({ GROQ_API_KEY: undefined, GROQ_API_KEYS: "k1, k2" });
    expect(isGroqConfigured()).toBe(true);
  });
});

describe("groqJson", () => {
  it("refuse sans cle configuree", async () => {
    setConfig({ GROQ_API_KEY: undefined });

    await expect(groqJson("systeme", "question")).rejects.toThrow("GROQ_API_KEY absent");
    expect(openai.create).not.toHaveBeenCalled();
  });

  it("rend la reponse JSON du premier essai strict", async () => {
    openai.create.mockResolvedValue(completion(' {"ok":true} '));

    await expect(groqJson("systeme", "question")).resolves.toBe('{"ok":true}');

    expect(openai.ctor).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "https://groq.example/v1",
        apiKey: "cle-1",
        maxRetries: 0,
      })
    );
    const params = openai.create.mock.calls[0]?.[0];
    expect(params).toMatchObject({
      model: "modele-groq",
      reasoning_effort: "low",
      response_format: { type: "json_object" },
    });
    expect(params.messages[1].content).toBe("question");
  });

  it("retente sans mode JSON quand la generation est vide", async () => {
    vi.useFakeTimers();
    openai.create
      .mockResolvedValueOnce(completion(""))
      .mockResolvedValueOnce(completion(" reponse "));

    const promise = groqJson("systeme", "question");
    await vi.advanceTimersByTimeAsync(400);

    await expect(promise).resolves.toBe("reponse");
    expect(openai.create).toHaveBeenCalledTimes(2);
    const second = openai.create.mock.calls[1]?.[0];
    expect(second.response_format).toBeUndefined();
    expect(second.messages[1].content).toContain("uniquement un objet JSON valide");
  });

  it("tourne sur la cle suivante apres un quota epuise", async () => {
    setConfig({ GROQ_API_KEY: undefined, GROQ_API_KEYS: "cle-1, cle-2" });
    openai.create
      .mockRejectedValueOnce(httpError(429))
      .mockResolvedValueOnce(completion('{"ok":1}'));

    await expect(groqJson("systeme", "question")).resolves.toBe('{"ok":1}');

    expect(openai.ctor.mock.calls[0]?.[0]?.apiKey).toBe("cle-1");
    expect(openai.ctor.mock.calls[1]?.[0]?.apiKey).toBe("cle-2");
  });

  it("remonte une erreur non reessayable sans changer de cle", async () => {
    setConfig({ GROQ_API_KEY: undefined, GROQ_API_KEYS: "cle-1,cle-2" });
    openai.create.mockRejectedValue(httpError(500, "serveur"));

    await expect(groqJson("systeme", "question")).rejects.toThrow("serveur");
    expect(openai.create).toHaveBeenCalledTimes(1);
  });

  it("epuise trois tours de quota puis rend la derniere erreur", async () => {
    vi.useFakeTimers();
    openai.create.mockRejectedValue(httpError(429, "quota"));

    const promise = groqJson("systeme", "question");
    const assertion = expect(promise).rejects.toThrow("quota");
    await vi.advanceTimersByTimeAsync(4000);
    await vi.advanceTimersByTimeAsync(4000);
    await assertion;

    expect(openai.create).toHaveBeenCalledTimes(3);
  });
});
