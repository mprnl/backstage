import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rate = { checkRateLimit: vi.fn() };
const aiConfig = { getClientConfig: vi.fn() };
const logger = { getRequestId: vi.fn(async () => "req-1"), serverLog: vi.fn() };
const storage = { recordDemoCall: vi.fn() };
const context = {
  DEMO_SYSTEM_PROMPT: "systeme",
  buildDemoContext: vi.fn(() => "contexte"),
  selectSources: vi.fn(() => [{ kind: "concert", title: "Muse" }]),
};
const openai = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("@/lib/rate-limit", () => rate);
vi.mock("@/lib/ai-providers/config", () => aiConfig);
vi.mock("@/lib/logger", () => logger);
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/landing/demo-context", () => context);
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: openai.create } };
  },
}));

const { POST } = await import("@/app/api/demo/route");

function request(body: unknown) {
  return new Request("http://localhost/api/demo", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": "203.0.113.1",
      "user-agent": "test",
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }) as never;
}

async function json(response: Response) {
  return response.json() as Promise<Record<string, unknown>>;
}

beforeEach(() => {
  vi.clearAllMocks();
  rate.checkRateLimit.mockReturnValue(true);
  aiConfig.getClientConfig.mockReturnValue({ baseURL: "https://ia", apiKey: "cle" });
  storage.recordDemoCall.mockResolvedValue(undefined);
  context.selectSources.mockReturnValue([{ kind: "concert", title: "Muse" }]);
  openai.create.mockResolvedValue({
    choices: [{ message: { content: "  Bonjour  " } }],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("POST /api/demo", () => {
  it("rend la reponse et les sources", async () => {
    const response = await POST(request({ message: "Parle-moi de Muse", lang: "fr" }));

    expect(await json(response)).toEqual({
      reply: "Bonjour",
      sources: [{ kind: "concert", title: "Muse" }],
    });
    expect(storage.recordDemoCall).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "success", status: 200 })
    );
  });

  it("refuse une requete invalide", async () => {
    expect((await POST(request("{"))).status).toBe(400);
    expect((await POST(request({ message: "" }))).status).toBe(400);
  });

  it("limite le debit", async () => {
    rate.checkRateLimit.mockReturnValue(false);
    expect((await POST(request({ message: "Salut" }))).status).toBe(429);
  });

  it("signale une configuration IA absente", async () => {
    aiConfig.getClientConfig.mockImplementation(() => {
      throw new Error("cle absente");
    });

    const response = await POST(request({ message: "Salut" }));

    expect(response.status).toBe(503);
    expect(storage.recordDemoCall).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "configuration_error" })
    );
  });

  it("signale une reponse vide", async () => {
    openai.create.mockResolvedValue({ choices: [{ message: { content: " " } }] });

    const response = await POST(request({ message: "Salut" }));

    expect(response.status).toBe(502);
    expect(storage.recordDemoCall).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "empty_response" })
    );
  });

  it("signale une panne du provider", async () => {
    openai.create.mockRejectedValue(new Error("panne"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const response = await POST(request({ message: "Salut" }));

    expect(response.status).toBe(502);
    expect(storage.recordDemoCall).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "provider_error" })
    );
  });

  it("interrompt une generation trop longue", async () => {
    vi.useFakeTimers();
    openai.create.mockImplementation(
      (_params: unknown, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        })
    );

    const promise = POST(request({ message: "Salut" }));
    await vi.advanceTimersByTimeAsync(20_000);
    const response = await promise;

    expect(response.status).toBe(504);
    expect(storage.recordDemoCall).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "timeout" })
    );
  });
});
