import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { z } from "zod";

const registry = { job: vi.fn(), tool: vi.fn(), jobs: [], tools: [] };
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

vi.mock("@/lib/cron-auth", () => ({ isAuthorizedCron: vi.fn(() => true) }));
vi.mock("@/lib/kernel/registry", () => ({ registry }));
vi.mock("@/lib/logger", () => ({ serverLog: vi.fn() }));
vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/web", () => web);
vi.mock("@/lib/ai-providers", () => ai);
vi.mock("@/lib/ai-providers/groq", () => groq);
vi.mock("@/lib/app-config", () => appConfig);
vi.mock("@/lib/google-actions", () => google);
vi.mock("@/lib/github-actions", () => github);
vi.mock("@/lib/push-dispatch", () => push);
vi.mock("@/lib/weather", () => weather);

// Aucun import de tool-bridge ici : seul le point d'entree cron doit initialiser
// le runner, dans un process ou aucun chemin de chat n'a tourne.
const { POST } = await import("@/app/api/cron/[job]/route");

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

function callJob(jobId: string) {
  return POST(
    new NextRequest(`http://localhost/api/cron/${jobId}`, { method: "POST" }),
    { params: Promise.resolve({ job: jobId }) }
  );
}

describe("POST /api/cron/[job] - outils de modules", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registry.tool.mockImplementation((name: string) =>
      name === "demo.echo" ? registered : undefined
    );
  });

  it("execute ctx.tools.run sur un outil de module dans un process frais", async () => {
    definition.run.mockResolvedValue({ status: "ok", text: "bonjour" });
    let captured: unknown;
    const handler = vi.fn(async (ctx: { tools?: { run: (n: string, i: unknown) => Promise<unknown> } }) => {
      captured = await ctx.tools?.run("demo.echo", { text: "bonjour" });
    });
    registry.job.mockReturnValue({
      moduleId: "demo",
      job: { id: "demo", cron: "* * * * *", handler },
    });

    const res = await callJob("demo");

    expect(res.status).toBe(200);
    expect(captured).toEqual({ status: "ok", text: "bonjour" });
    expect(definition.run).toHaveBeenCalledWith(
      { text: "bonjour" },
      expect.objectContaining({ moduleId: "demo" })
    );
  });

  it("valide les arguments de l'outil appele par le job", async () => {
    let captured: unknown;
    const handler = vi.fn(async (ctx: { tools?: { run: (n: string, i: unknown) => Promise<unknown> } }) => {
      captured = await ctx.tools?.run("demo.echo", { text: "" });
    });
    registry.job.mockReturnValue({
      moduleId: "demo",
      job: { id: "demo", cron: "* * * * *", handler },
    });

    const res = await callJob("demo");

    expect(res.status).toBe(200);
    expect(captured).toEqual({
      status: "error",
      text: "Erreur : Texte requis",
    });
    expect(definition.run).not.toHaveBeenCalled();
  });
});
