import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storage = {
  getMemory: vi.fn(),
  getCalendar: vi.fn(),
  getPhotoShoots: vi.fn(),
  getChatHistory: vi.fn(),
};
const prompt = { renderModulePrompts: vi.fn() };
const appConfig = { getConfig: vi.fn() };
const brief = { getTodayBrief: vi.fn() };

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/chat-tools", () => ({ tools: [{ name: "reminders.add" }, { name: "web.search" }] }));
vi.mock("@/lib/kernel/prompt", () => prompt);
vi.mock("@/lib/kernel/registry", () => ({ registry: {} }));
vi.mock("@/lib/app-config", () => appConfig);
vi.mock("@/lib/daily-brief", () => brief);

const { buildToneBlock, buildSystemPrompt } = await import("@/lib/chat-prompts");

function memory() {
  return {
    profile: { name: "Mattia", preferences: ["ton direct"] },
    facts: [
      { id: "f1", category: "dev", content: "Utilise TypeScript", accessCount: 1 },
      { id: "f2", category: "photo", content: "Canon R6", accessCount: 5 },
    ],
  };
}

function history(messages: { role: string; content: string; timestamp: string }[]) {
  return { sessions: [{ id: "s1", messages }] };
}

function recentMessage(content: string, daysAgo = 0) {
  return {
    role: "user",
    content,
    timestamp: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T12:00:00"));
  storage.getMemory.mockResolvedValue(memory());
  storage.getCalendar.mockResolvedValue([]);
  storage.getPhotoShoots.mockResolvedValue({ shoots: [] });
  storage.getChatHistory.mockResolvedValue(history([]));
  prompt.renderModulePrompts.mockResolvedValue("");
  appConfig.getConfig.mockResolvedValue({ features: { dailyBrief: false } });
  brief.getTodayBrief.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("buildToneBlock", () => {
  it("detecte la fatigue et demande de l'empathie", async () => {
    storage.getChatHistory.mockResolvedValue(history([recentMessage("je suis fatigue")]));

    const tone = await buildToneBlock([{ role: "user", content: "je suis fatigue" }]);

    expect(tone).toContain("tu sembles fatigue ou sous pression");
    expect(tone).toContain("Sois empathique");
  });

  it("detecte une demande tres concise", async () => {
    storage.getChatHistory.mockResolvedValue(history([recentMessage("ok")]));

    const tone = await buildToneBlock([{ role: "user", content: "ok" }]);

    expect(tone).toContain("tu es tres concis");
  });

  it("detecte un echange positif", async () => {
    const message =
      "Merci beaucoup pour hier soir, c'etait vraiment parfait et super, bravo pour tout le travail !";
    storage.getChatHistory.mockResolvedValue(history([recentMessage(message)]));

    const tone = await buildToneBlock([{ role: "user", content: message }]);

    expect(tone).toContain("l'echange est positif");
    expect(tone).toContain("Ton chaleureux");
  });

  it("signale un premier contact recent", async () => {
    const tone = await buildToneBlock([]);

    expect(tone).toContain("premier contact recent");
  });

  it("signale une absence de discussion depuis plusieurs jours", async () => {
    storage.getChatHistory.mockResolvedValue(
      history([recentMessage("bonjour", 5)])
    );

    const tone = await buildToneBlock([]);

    expect(tone).toContain("pas de discussion depuis 5 jour(s)");
  });

  it("signale un usage regulier", async () => {
    const messages = Array.from({ length: 10 }, (_, index) =>
      recentMessage(`message ${index}`)
    );
    storage.getChatHistory.mockResolvedValue(history(messages));

    const tone = await buildToneBlock([]);

    expect(tone).toContain("usage regulier");
  });

  it("signale un usage occasionnel", async () => {
    storage.getChatHistory.mockResolvedValue(
      history([recentMessage("bonjour"), recentMessage("ca va")])
    );

    const tone = await buildToneBlock([]);

    expect(tone).toContain("usage occasionnel");
  });

  it("rappelle l'heure tardive", async () => {
    vi.setSystemTime(new Date("2026-11-30T23:30:00"));

    const tone = await buildToneBlock([]);

    expect(tone).toContain("Il est tard");
  });

  it("rend une chaine vide quand rien n'est detectable", async () => {
    storage.getChatHistory.mockRejectedValue(new Error("historique absent"));

    await expect(buildToneBlock([])).resolves.toBe("");
  });
});

describe("buildSystemPrompt", () => {
  it("ajoute le mode code, evenements, shootings et brief du jour", async () => {
    const today = new Date("2026-11-30T09:00:00").toISOString();
    const tomorrow = new Date("2026-12-01T09:00:00").toISOString();
    storage.getCalendar.mockResolvedValue([
      { id: "e1", title: "Concert", date: today, type: "concert" },
      { id: "e2", title: "Rendez-vous", date: tomorrow, type: "other" },
    ]);
    storage.getPhotoShoots.mockResolvedValue({
      shoots: [
        { id: "p1", title: "Shooting Rapstar", client: "Rapstar", status: "editing" },
        { id: "p2", title: "Ancien", client: "Client", status: "sent" },
      ],
    });
    prompt.renderModulePrompts.mockResolvedValue("BLOC MODULE");
    appConfig.getConfig.mockResolvedValue({ features: { dailyBrief: true } });
    brief.getTodayBrief.mockResolvedValue("Brief du jour");

    const text = await buildSystemPrompt("code", [{ role: "user", content: "ok" }]);

    expect(text).toContain("mode compagnon de code");
    expect(text).toContain("Evenements aujourd'hui");
    expect(text).toContain("Concert");
    expect(text).toContain("Evenements demain");
    expect(text).toContain("Rendez-vous");
    expect(text).toContain("Shooting photos en cours");
    expect(text).toContain("Shooting Rapstar");
    expect(text).not.toContain("Ancien");
    expect(text).toContain("Brief du jour");
    expect(text).toContain("BLOC MODULE");
    expect(text).toContain("reminders.add");
    expect(text).toContain("web.search");
  });

  it("reste valide quand les domaines optionnels echouent", async () => {
    storage.getCalendar.mockRejectedValue(new Error("calendrier absent"));
    storage.getPhotoShoots.mockRejectedValue(new Error("shoots absents"));
    prompt.renderModulePrompts.mockResolvedValue("");
    appConfig.getConfig.mockRejectedValue(new Error("config absente"));

    const text = await buildSystemPrompt("general");

    expect(text).toContain("Tu es Backstage");
    expect(text).not.toContain("Evenements aujourd'hui");
    expect(text).not.toContain("Brief du jour");
  });
});
