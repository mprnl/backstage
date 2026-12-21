import { beforeEach, describe, expect, it, vi } from "vitest";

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
const { setModuleToolRunner } = await import("@/lib/kernel/tool-runner");

describe("contexte de module - outils", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setModuleToolRunner(undefined);
  });

  it("rend error si le pont d'outils n'est pas initialise", async () => {
    const ctx = createModuleContext("appelant");

    await expect(ctx.tools?.run("demo.echo", { text: "x" })).resolves.toEqual({
      status: "error",
      text: "Erreur : outils de modules indisponibles.",
    });
  });

  it("delegue au runner enregistre et remonte ok ou empty", async () => {
    const runner = vi.fn().mockResolvedValue({ status: "ok", text: "bonjour" });
    setModuleToolRunner(runner);
    const ctx = createModuleContext("appelant");

    await expect(
      ctx.tools?.run("demo.echo", { text: "bonjour" })
    ).resolves.toEqual({ status: "ok", text: "bonjour" });
    expect(runner).toHaveBeenCalledWith("demo.echo", { text: "bonjour" });

    runner.mockResolvedValue({ status: "empty", text: "Aucun resultat." });
    await expect(ctx.tools?.run("demo.echo", { text: "x" })).resolves.toEqual({
      status: "empty",
      text: "Aucun resultat.",
    });
  });

  it("remonte le statut error du runner sans lever", async () => {
    const runner = vi
      .fn()
      .mockResolvedValue({ status: "error", text: "Erreur : outil inconnu (x)." });
    setModuleToolRunner(runner);
    const ctx = createModuleContext("appelant");

    await expect(ctx.tools?.run("x", {})).resolves.toEqual({
      status: "error",
      text: "Erreur : outil inconnu (x).",
    });
  });
});
