import { beforeEach, describe, expect, it, vi } from "vitest";

const config = {
  getClientConfig: vi.fn(),
  AVAILABLE_MODELS: ["claude-x", "gpt-y"],
  isAnthropicModel: vi.fn((id: string) => id.startsWith("claude")),
  isMockAiEnabled: vi.fn(),
};
const mockCatalog = [{ id: "mock-1", protocol: "openai" as const }];
const cache = { getServerCached: vi.fn(), setServerCached: vi.fn() };
const http = { request: vi.fn() };

vi.mock("@/lib/ai-providers/config", () => config);
vi.mock("@/lib/ai-providers/mock", () => ({ MOCK_CATALOG: mockCatalog }));
vi.mock("@/lib/server-cache", () => cache);
vi.mock("@/lib/http", () => http);

const {
  fetchModelCatalog,
  fetchAvailableModels,
  peekAvailableModels,
  warmModelCatalog,
  getModelProtocol,
} = await import("@/lib/ai-providers/models");

function response(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

beforeEach(() => {
  vi.clearAllMocks();
  config.isMockAiEnabled.mockReturnValue(false);
  config.getClientConfig.mockReturnValue({
    baseURL: "https://ia.example/v1/",
    apiKey: "secret",
  });
  cache.getServerCached.mockReturnValue(null);
  http.request.mockResolvedValue(response({ data: [] }));
});

describe("fetchModelCatalog", () => {
  it("rend le catalogue mock sans appel reseau", async () => {
    config.isMockAiEnabled.mockReturnValue(true);

    await expect(fetchModelCatalog()).resolves.toEqual(mockCatalog);

    expect(cache.setServerCached).toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it("rend le cache non vide sans appel reseau", async () => {
    const cached = [{ id: "cache", protocol: "openai" as const }];
    cache.getServerCached.mockReturnValue(cached);

    await expect(fetchModelCatalog()).resolves.toEqual(cached);
    expect(http.request).not.toHaveBeenCalled();
  });

  it("lit l'endpoint et deduit le protocole declare", async () => {
    http.request.mockResolvedValue(
      response({
        data: [
          { id: "a", api: { messages: {} } },
          { model: "b", api: { responses: {} } },
          { id: "c", api: { "generate-content": {} } },
          { id: "d" },
          { id: "" },
        ],
      })
    );

    const catalog = await fetchModelCatalog();

    expect(catalog).toEqual([
      { id: "a", protocol: "anthropic" },
      { id: "b", protocol: "responses" },
      { id: "c", protocol: "gemini" },
      { id: "d", protocol: "openai" },
    ]);
    expect(http.request).toHaveBeenCalledWith(
      "https://ia.example/v1/models",
      expect.objectContaining({
        label: "ai-models",
        headers: expect.objectContaining({ Authorization: "Bearer secret" }),
      })
    );
    expect(cache.setServerCached).toHaveBeenCalledWith(
      "available-models-v2",
      catalog,
      3_600_000
    );
  });

  it("retombe sur la liste connue quand le reseau echoue", async () => {
    http.request.mockRejectedValue(new Error("offline"));

    await expect(fetchModelCatalog()).resolves.toEqual([
      { id: "claude-x", protocol: "anthropic" },
      { id: "gpt-y", protocol: "openai" },
    ]);
  });

  it("retombe sur la liste connue quand la reponse est en echec", async () => {
    http.request.mockResolvedValue(response({}, false, 503));

    const catalog = await fetchModelCatalog();

    expect(catalog.map((entry) => entry.id)).toEqual(["claude-x", "gpt-y"]);
    expect(cache.setServerCached).not.toHaveBeenCalled();
  });
});

describe("catalogue sans reseau", () => {
  it("fetchAvailableModels rend les identifiants", async () => {
    http.request.mockResolvedValue(response({ data: [{ id: "a" }] }));

    await expect(fetchAvailableModels()).resolves.toEqual(["a"]);
  });

  it("peek rend les identifiants mock quand le mode mock est actif", () => {
    config.isMockAiEnabled.mockReturnValue(true);
    expect(peekAvailableModels()).toEqual(["mock-1"]);
  });

  it("peek rend null pour un cache froid", () => {
    expect(peekAvailableModels()).toBeNull();
  });

  it("peek rend les identifiants du cache", () => {
    cache.getServerCached.mockReturnValue([{ id: "a", protocol: "openai" }]);
    expect(peekAvailableModels()).toEqual(["a"]);
  });

  it("warm ne relance rien quand le catalogue est deja connu", () => {
    cache.getServerCached.mockReturnValue([{ id: "a", protocol: "openai" }]);
    warmModelCatalog();
    expect(http.request).not.toHaveBeenCalled();
  });

  it("warm rafraichit un cache froid en arriere-plan", async () => {
    warmModelCatalog();

    await vi.waitFor(() => expect(http.request).toHaveBeenCalledTimes(1));
  });

  it("getModelProtocol lit le protocole du cache", () => {
    cache.getServerCached.mockReturnValue([{ id: "modele", protocol: "gemini" }]);
    expect(getModelProtocol("modele")).toBe("gemini");
  });

  it("getModelProtocol retombe sur la liste statique a froid", () => {
    expect(getModelProtocol("claude-x")).toBe("anthropic");
    expect(getModelProtocol("gpt-y")).toBe("openai");
  });
});
