import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = { logActivity: vi.fn() };
const web = {
  isSafeFetchUrl: vi.fn(),
  safeFetchText: vi.fn(),
  webSearch: vi.fn(),
  fetchPageMeta: vi.fn(),
};
const ai = { chatCompletion: vi.fn() };
const groq = {
  groqJson: vi.fn(),
  groqJsonDelayMs: vi.fn(() => 250),
  isGroqConfigured: vi.fn(),
};
const appConfig = { getConfig: vi.fn(), getModel: vi.fn() };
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
  watchGmail: vi.fn(),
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
const brief = { triggerDailyBrief: vi.fn() };

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/web", () => web);
vi.mock("@/lib/ai-providers", () => ai);
vi.mock("@/lib/ai-providers/groq", () => groq);
vi.mock("@/lib/app-config", () => appConfig);
vi.mock("@/lib/google-actions", () => google);
vi.mock("@/lib/github-actions", () => github);
vi.mock("@/lib/push-dispatch", () => push);
vi.mock("@/lib/weather", () => weather);
vi.mock("@/lib/notification-daily-brief", () => brief);

const { createModuleContext } = await import("@/lib/kernel/context");

beforeEach(() => {
  vi.clearAllMocks();
  appConfig.getModel.mockResolvedValue({ primary: "modele", alt: "secours" });
});

describe("contexte de module — capacites", () => {
  it("transmet l'identifiant utilisateur seulement s'il existe", () => {
    expect(createModuleContext("demo").userId).toBeUndefined();
    expect(createModuleContext("demo", { userId: "owner" }).userId).toBe("owner");
  });

  it("journalise selon le niveau demande", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ctx = createModuleContext("demo");

    ctx.log?.("error", "echec", new Error("boom"));
    ctx.log?.("warn", "attention");
    ctx.log?.("info", "info");

    expect(error).toHaveBeenCalledWith("[demo] echec", new Error("boom"));
    expect(warn).toHaveBeenCalledWith("[demo] attention", undefined);
    expect(log).toHaveBeenCalledWith("[demo] info", "");
    log.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  });

  it("demande le JSON a Groq quand il est configure", async () => {
    groq.isGroqConfigured.mockReturnValue(true);
    groq.groqJson.mockResolvedValue("  {\"ok\":true}  ");
    const ctx = createModuleContext("demo");

    await expect(
      ctx.ai?.json?.({ system: "systeme", prompt: "question", maxChars: 20 })
    ).resolves.toBe('{"ok":true}');
    expect(groq.groqJson).toHaveBeenCalledWith("systeme", "question");
    expect(ai.chatCompletion).not.toHaveBeenCalled();
  });

  it("retombe sur le modele de conversation sans Groq", async () => {
    groq.isGroqConfigured.mockReturnValue(false);
    ai.chatCompletion.mockResolvedValue({ content: "  reponse  " });
    const ctx = createModuleContext("demo");

    await expect(
      ctx.ai?.json?.({ system: "systeme", prompt: "question", maxChars: 20 })
    ).resolves.toBe("reponse");
    expect(ai.chatCompletion).toHaveBeenCalledWith(
      "modele",
      [
        { role: "system", content: "systeme" },
        { role: "user", content: "question" },
      ],
      []
    );
  });

  it("delegue toute la messagerie au noyau", async () => {
    google.fetchGmailMessages.mockResolvedValue([]);
    google.sendGmailReply.mockResolvedValue(true);
    google.sendGmailMessage.mockResolvedValue(true);
    const ctx = createModuleContext("demo");

    await ctx.mail?.listMessages("from:test");
    expect(google.fetchGmailMessages).toHaveBeenCalledWith("from:test", 10);

    await ctx.mail?.sendReply("msg-1", "Merci");
    expect(google.sendGmailReply).toHaveBeenCalledWith("msg-1", "Merci");

    await ctx.mail?.send({ to: "a@b.fr", subject: "Objet", body: "Corps" });
    expect(google.sendGmailMessage).toHaveBeenCalledWith("a@b.fr", "Objet", "Corps");

    google.sendGmailMessage.mockResolvedValue("sent-alias");
    google.sendGmailReply.mockResolvedValue("reply-alias");
    google.createGmailReplyDraft.mockResolvedValue({
      draftId: "d1",
      messageId: "m9",
      threadId: "t9",
    });

    await ctx.mail?.send({
      to: "a@b.fr",
      subject: "Objet",
      body: "Corps",
      from: "alias@b.fr",
      signature: false,
    });
    expect(google.sendGmailMessage).toHaveBeenLastCalledWith(
      "a@b.fr",
      "Objet",
      "Corps",
      { from: "alias@b.fr", signature: false }
    );

    await ctx.mail?.sendReply("msg-1", "Merci", {
      from: "alias@b.fr",
      signature: false,
    });
    expect(google.sendGmailReply).toHaveBeenLastCalledWith("msg-1", "Merci", {
      from: "alias@b.fr",
      signature: false,
    });

    await expect(
      ctx.mail?.createReplyDraft({
        messageId: "msg-1",
        body: "Brouillon",
        from: "alias@b.fr",
      })
    ).resolves.toEqual({ draftId: "d1", messageId: "m9", threadId: "t9" });
    expect(google.createGmailReplyDraft).toHaveBeenCalledWith(
      "msg-1",
      "Brouillon",
      { from: "alias@b.fr" }
    );
  });

  it("delegue les operations de calendrier", async () => {
    google.fetchGoogleCalendarEvents.mockResolvedValue([]);
    google.createGoogleCalendarEvent.mockResolvedValue({ id: "e1" });
    google.updateGoogleCalendarEvent.mockResolvedValue(true);
    google.deleteGoogleCalendarEvent.mockResolvedValue(true);
    const ctx = createModuleContext("demo");

    await ctx.calendar?.list({ from: "2026-11-30", to: "2026-12-01" });
    expect(google.fetchGoogleCalendarEvents).toHaveBeenCalledWith(
      "2026-11-30",
      "2026-12-01"
    );

    await ctx.calendar?.create({
      title: "Point",
      start: "a",
      end: "b",
      location: "Paris",
      description: "Desc",
      colorId: "1",
    });
    expect(google.createGoogleCalendarEvent).toHaveBeenCalledWith(
      "Point",
      "a",
      "b",
      "Paris",
      "Desc",
      "1"
    );

    await ctx.calendar?.update("e1", { title: "Modifie", location: "Lyon" });
    expect(google.updateGoogleCalendarEvent).toHaveBeenCalledWith("e1", {
      summary: "Modifie",
      description: undefined,
      location: "Lyon",
      colorId: undefined,
    });

    await ctx.calendar?.remove("e1");
    expect(google.deleteGoogleCalendarEvent).toHaveBeenCalledWith("e1");
  });

  it("delegue la recherche web et les metadonnees de page", async () => {
    web.webSearch.mockResolvedValue([]);
    web.fetchPageMeta.mockResolvedValue({ title: "Titre" });
    const ctx = createModuleContext("demo");

    await ctx.web?.search("concert Paris");
    expect(web.webSearch).toHaveBeenCalledWith("concert Paris");

    await ctx.web?.pageMeta("https://example.com");
    expect(web.fetchPageMeta).toHaveBeenCalledWith("https://example.com");
  });

  it("delegue la meteo courante et les previsions", async () => {
    weather.fetchWeatherObservation.mockResolvedValue("Ensoleille");
    weather.fetchWeatherForecast.mockResolvedValue("Pluie");
    const ctx = createModuleContext("demo");

    await expect(ctx.weather?.current("Paris")).resolves.toBe("Ensoleille");
    await expect(ctx.weather?.forecast("Trabendo", "2026-12-01")).resolves.toBe("Pluie");
  });

  it("delegue GitHub et omet les options absentes", async () => {
    github.isGithubConfigured.mockReturnValue(true);
    github.getGithubRepo.mockReturnValue("mprnl/backstage");
    github.createGithubIssue.mockResolvedValue({ number: 1 });
    github.listGithubIssues.mockResolvedValue([]);
    const ctx = createModuleContext("demo");

    expect(ctx.github?.isConfigured()).toBe(true);
    expect(ctx.github?.repo()).toBe("mprnl/backstage");

    await ctx.github?.createIssue({ title: "Titre", body: "Corps" });
    expect(github.createGithubIssue).toHaveBeenCalledWith({
      title: "Titre",
      body: "Corps",
    });

    await ctx.github?.createIssue({ title: "Titre", body: "Corps", labels: ["bug"] });
    expect(github.createGithubIssue).toHaveBeenLastCalledWith({
      title: "Titre",
      body: "Corps",
      labels: ["bug"],
    });

    await ctx.github?.listIssues();
    expect(github.listGithubIssues).toHaveBeenCalledWith({});

    await ctx.github?.listIssues({ state: "open", limit: 5 });
    expect(github.listGithubIssues).toHaveBeenLastCalledWith({ state: "open", limit: 5 });
  });

  it("lance le brief du jour, source interne par defaut", async () => {
    brief.triggerDailyBrief.mockResolvedValue({ sent: true, devices: 1 });
    const ctx = createModuleContext("demo");

    await expect(ctx.brief?.run()).resolves.toEqual({ sent: true, devices: 1 });
    expect(brief.triggerDailyBrief).toHaveBeenCalledWith("interne");

    await ctx.brief?.run("page-test");
    expect(brief.triggerDailyBrief).toHaveBeenLastCalledWith("page-test");
  });
});
