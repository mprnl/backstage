import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const registry = { tool: vi.fn() };
const storage = { logActivity: vi.fn() };
const web = {
  fetchPageMeta: vi.fn(),
  isSafeFetchUrl: vi.fn(),
  safeFetchText: vi.fn(),
  webSearch: vi.fn(),
};
const ai = { chatCompletion: vi.fn() };
const groq = {
  groqJson: vi.fn(),
  groqJsonDelayMs: vi.fn(() => 0),
  isGroqConfigured: vi.fn(() => false),
};
const appConfig = { getModel: vi.fn() };
const google = {
  createGmailReplyDraft: vi.fn(),
  createGoogleCalendarEvent: vi.fn(),
  deleteGoogleCalendarEvent: vi.fn(),
  fetchGmailMessage: vi.fn(),
  fetchGmailMessages: vi.fn(),
  fetchGmailThread: vi.fn(),
  fetchGmailThreads: vi.fn(),
  fetchGoogleCalendarEvents: vi.fn(),
  sendGmailMessage: vi.fn(),
  sendGmailReply: vi.fn(),
  updateGoogleCalendarEvent: vi.fn(),
};
const github = {
  createGithubIssue: vi.fn(),
  getGithubRepo: vi.fn(),
  isGithubConfigured: vi.fn(),
  listGithubIssues: vi.fn(),
};
const push = { sendPushToAll: vi.fn() };
const weather = {
  fetchWeatherForecast: vi.fn(),
  fetchWeatherObservation: vi.fn(),
};

vi.mock("@/lib/kernel/registry", () => ({ registry }));
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/web", () => web);
vi.mock("@/lib/ai-providers", () => ai);
vi.mock("@/lib/ai-providers/groq", () => groq);
vi.mock("@/lib/app-config", () => appConfig);
vi.mock("@/lib/google-actions", () => google);
vi.mock("@/lib/github-actions", () => github);
vi.mock("@/lib/push-dispatch", () => push);
vi.mock("@/lib/weather", () => weather);

const { createModuleContext } = await import("@/lib/kernel/context");
await import("@/lib/kernel/tool-bridge");

const definition = {
  name: "echo",
  description: "Rend le texte fourni.",
  params: z.object({ text: z.string().min(1, "Texte requis") }),
  sideEffect: "read" as const,
  requiresConfirmation: false,
  confirmable: true,
  untrusted: false,
  run: vi.fn(),
};

const registered = {
  name: "demo.echo",
  moduleId: "demo",
  definition,
  requiresConfirmation: false,
  confirmable: true,
  untrusted: false,
};

describe("contexte de module - outils", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registry.tool.mockImplementation((name: string) =>
      name === "demo.echo" ? registered : undefined
    );
  });

  it("execute un outil enregistre et remonte son statut ok", async () => {
    definition.run.mockResolvedValue({ status: "ok", text: "bonjour" });
    const ctx = createModuleContext("appelant");

    await expect(
      ctx.tools?.run("demo.echo", { text: "bonjour" })
    ).resolves.toEqual({ status: "ok", text: "bonjour" });
    expect(definition.run).toHaveBeenCalledWith(
      { text: "bonjour" },
      expect.objectContaining({ moduleId: "demo" })
    );
  });

  it("remonte le statut empty du module", async () => {
    definition.run.mockResolvedValue({ status: "empty", text: "Aucun resultat." });
    const ctx = createModuleContext("appelant");

    await expect(ctx.tools?.run("demo.echo", { text: "x" })).resolves.toEqual({
      status: "empty",
      text: "Aucun resultat.",
    });
  });

  it("rend error sur un outil inconnu sans lever", async () => {
    const ctx = createModuleContext("appelant");

    const result = await ctx.tools?.run("demo.inconnu", {});
    expect(result?.status).toBe("error");
    expect(result?.text).toContain("outil inconnu");
    expect(definition.run).not.toHaveBeenCalled();
  });

  it("rend error sur des arguments invalides sans executer l'outil", async () => {
    const ctx = createModuleContext("appelant");

    const result = await ctx.tools?.run("demo.echo", { text: "" });
    expect(result?.status).toBe("error");
    expect(result?.text).toContain("Texte requis");
    expect(definition.run).not.toHaveBeenCalled();
  });

  it("normalise un ancien nom d'outil par la table d'alias", async () => {
    definition.run.mockResolvedValue({ status: "ok", text: "ok" });
    registry.tool.mockImplementation((name: string) =>
      name === "reminders.add" ? registered : undefined
    );
    const ctx = createModuleContext("appelant");

    await expect(ctx.tools?.run("add_reminder", { text: "x" })).resolves.toEqual({
      status: "ok",
      text: "ok",
    });
    expect(registry.tool).toHaveBeenCalledWith("reminders.add");
  });
});
