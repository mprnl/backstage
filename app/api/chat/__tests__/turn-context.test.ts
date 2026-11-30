import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = { fetchPageMeta: vi.fn(), autoSummarize: vi.fn() };
const appConfig = { getModel: vi.fn(), getTitleModel: vi.fn() };
const tools = { toolPolicy: vi.fn() };
const prompts = { buildSystemPrompt: vi.fn() };
const logger = { serverLog: vi.fn() };
const ai = { chatCompletion: vi.fn() };

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/app-config", () => appConfig);
vi.mock("@/lib/chat-tools", () => tools);
vi.mock("@/lib/chat-prompts", () => prompts);
vi.mock("@/lib/logger", () => logger);
vi.mock("@/lib/ai-providers", () => ai);

const { prepareTurnContext } = await import("@/app/api/chat/turn-context");

beforeEach(() => {
  vi.clearAllMocks();
  appConfig.getModel.mockResolvedValue({ primary: "principal", alt: "secours" });
  appConfig.getTitleModel.mockResolvedValue("titre-modele");
  prompts.buildSystemPrompt.mockResolvedValue("SYSTEME");
  tools.toolPolicy.mockReturnValue({ untrusted: false });
  storage.fetchPageMeta.mockResolvedValue({ title: "Titre de page" });
  storage.autoSummarize.mockResolvedValue({ summary: "Resume", tags: ["tag1", "tag2"] });
  logger.serverLog.mockResolvedValue(undefined);
});

describe("prepareTurnContext", () => {
  it("enrichit un lien partage avec un contenu externe delimite", async () => {
    const context = await prepareTurnContext(
      { messages: [{ role: "user", content: "Regarde https://example.com/article" }] },
      "s1"
    );

    expect(storage.fetchPageMeta).toHaveBeenCalledWith("https://example.com/article");
    expect(context.bodyMessages[0].content).toContain("<user_content>");
    expect(context.bodyMessages[0].content).toContain("Resume");
    expect(context.messages[0]).toEqual({ role: "system", content: "SYSTEME" });
  });

  it("resume un message utilisateur tres long", async () => {
    ai.chatCompletion.mockResolvedValue({ content: "Resume long" });

    const context = await prepareTurnContext(
      { messages: [{ role: "user", content: "x".repeat(3001) }] },
      "s1"
    );

    expect(ai.chatCompletion).toHaveBeenCalledWith(
      "titre-modele",
      expect.any(Array),
      [],
      undefined,
      "s1"
    );
    expect(context.bodyMessages[0].content).toBe("Resume long");
  });

  it("garde le message si le resume echoue", async () => {
    ai.chatCompletion.mockRejectedValue(new Error("panne"));
    const original = "x".repeat(3001);

    const context = await prepareTurnContext(
      { messages: [{ role: "user", content: original }] },
      "s1"
    );

    expect(context.bodyMessages[0].content).toBe(original);
    expect(logger.serverLog).toHaveBeenCalledWith(
      "chat",
      "error",
      "Auto-summary failed, keeping original",
      expect.any(Error),
      true
    );
  });

  it("detecte une provenance deja contaminee", async () => {
    tools.toolPolicy.mockImplementation((name: string) => ({
      untrusted: name === "web.search",
    }));

    const context = await prepareTurnContext(
      {
        messages: [
          {
            role: "assistant",
            content: '<tool_result name="web.search">reseau</tool_result>',
          },
          { role: "user", content: "continue" },
        ],
      },
      "s1"
    );

    expect(context.provenanceTainted).toBe(true);
  });

  it("fenetre a quarante messages en commencant sur un message utilisateur", async () => {
    const messages = Array.from({ length: 45 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content: `message ${index}`,
    }));

    const context = await prepareTurnContext({ messages }, "s1");

    expect(context.bodyMessages.length).toBeLessThanOrEqual(40);
    expect(context.bodyMessages[0].role).toBe("user");
    expect(context.lastUserContent).toContain("message 44");
  });

  it("convertit les appels d'outils et le contexte d'actions", async () => {
    const context = await prepareTurnContext(
      {
        model: "code",
        actionContext: "rappel cree",
        messages: [
          {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "t1", name: "add", arguments: "{}" }],
          },
        ],
      },
      "s1"
    );

    expect(prompts.buildSystemPrompt).toHaveBeenCalledWith("code", expect.any(Array));
    expect(context.messages[0].content).toContain("<executed_actions>");
    const assistant = context.messages[1] as {
      content: unknown;
      tool_calls?: { id: string; function: { name: string } }[];
    };
    expect(assistant.content).toBeNull();
    expect(assistant.tool_calls?.[0]).toMatchObject({
      id: "t1",
      function: { name: "add" },
    });
    expect(context.modelName).toBe("principal");
    expect(context.altModel).toBe("secours");
  });

  it("ignore un lien dont les metadonnees echouent", async () => {
    storage.fetchPageMeta.mockRejectedValue(new Error("refus"));

    const context = await prepareTurnContext(
      { messages: [{ role: "user", content: "https://example.com/x" }] },
      "s1"
    );

    expect(context.bodyMessages[0].content).toBe("https://example.com/x");
  });
});
