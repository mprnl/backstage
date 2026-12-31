import { beforeEach, describe, expect, it, vi } from "vitest";

const today = new Date().toISOString().slice(0, 10);
const otherDay = "2020-01-01";

const storage = {
  getReminders: vi.fn(),
  getConcerts: vi.fn(),
  getLeetcode: vi.fn(),
  getCalendar: vi.fn(),
  getCourses: vi.fn(),
  getCoursesForDay: vi.fn(),
  formatCourse: vi.fn((course: { subject: string; room: string }) => {
    return `${course.subject} en ${course.room}`;
  }),
  readJsonSafe: vi.fn(),
  writeJsonAtomic: vi.fn(),
};
const google = {
  fetchGoogleCalendarEvents: vi.fn(),
  fetchGmailMessages: vi.fn(),
};
const ai = { chatCompletion: vi.fn() };
const config = { getConfig: vi.fn(), getModel: vi.fn() };
const weather = { getWeatherSummary: vi.fn() };
const concertPrep = { prepareConcert: vi.fn() };

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/concert-prep", () => concertPrep);
vi.mock("@/lib/google-actions", () => google);
vi.mock("@/lib/ai-providers", () => ai);
vi.mock("@/lib/app-config", () => config);
vi.mock("@/lib/weather", () => weather);

const { generateDailyBrief, getTodayBrief } = await import("@/lib/daily-brief");

function course() {
  return {
    uuid: "cours-1",
    subject: "Maths",
    teacher: "Dupont",
    room: "Salle 10",
    start: new Date(`${today}T08:00:00`).getTime(),
    end: new Date(`${today}T10:00:00`).getTime(),
    lessonType: "Seance de cours",
    cancelled: false,
    remote: false,
    description: "",
    group: "A",
  };
}

function email(overrides: Record<string, unknown> = {}) {
  return {
    id: "m1",
    threadId: "t1",
    from: "Salle@example.com",
    subject: "Newsletter",
    date: `${today}T07:00:00.000Z`,
    snippet: "",
    body: "",
    unread: true,
    ...overrides,
  };
}

function setEmptyDay() {
  storage.getReminders.mockResolvedValue({ reminders: [] });
  storage.getConcerts.mockResolvedValue({ events: [] });
  storage.getLeetcode.mockResolvedValue({ exercises: [] });
  storage.getCalendar.mockResolvedValue([]);
  storage.getCourses.mockResolvedValue([]);
  storage.getCoursesForDay.mockReturnValue([]);
  concertPrep.prepareConcert.mockResolvedValue({ checklist: [] });
  storage.readJsonSafe.mockResolvedValue({ briefs: [] });
  google.fetchGmailMessages.mockResolvedValue([]);
  google.fetchGoogleCalendarEvents.mockResolvedValue([]);
  weather.getWeatherSummary.mockResolvedValue("");
  ai.chatCompletion.mockResolvedValue({ content: "Brief" });
}

describe("generateDailyBrief — contenu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    config.getConfig.mockResolvedValue({ features: { dailyBrief: true } });
    config.getModel.mockResolvedValue({ primary: "principal", alt: "secours" });
    setEmptyDay();
  });

  it("rassemble agenda, cours, concerts, rappels, emails, LeetCode et meteo", async () => {
    storage.getReminders.mockResolvedValue({
      reminders: [
        { id: "r1", title: "Appeler la salle", dueAt: `${today}T09:00:00.000Z`, status: "pending", createdAt: "" },
        { id: "r2", title: "Deja fait", dueAt: `${today}T09:00:00.000Z`, status: "done", createdAt: "" },
        { id: "r3", title: "Autre jour", dueAt: `${otherDay}T09:00:00.000Z`, status: "pending", createdAt: "" },
      ],
    });
    storage.getConcerts.mockResolvedValue({
      events: [
        { id: "c1", artist: "Rapstar", venue: "Trabendo", date: today, status: "shooted" },
        { id: "c2", artist: "Autre", venue: "Ailleurs", date: otherDay, status: "shooted" },
      ],
    });
    storage.getLeetcode.mockResolvedValue({
      exercises: [{ title: "Two Sum", difficulty: "Easy" }],
    });
    storage.getCalendar.mockResolvedValue([
      { id: "e1", title: "Dentiste", date: `${today}T10:30:00.000Z`, type: "other" },
    ]);
    storage.getCourses.mockResolvedValue([course()]);
    storage.getCoursesForDay.mockReturnValue([course()]);
    concertPrep.prepareConcert.mockResolvedValue({ checklist: ["Boitier", "Cartes"] });
    google.fetchGoogleCalendarEvents.mockResolvedValue([
      { id: "g1", summary: "Reunion equipe", start: `${today}T11:00:00.000Z` },
    ]);
    google.fetchGmailMessages.mockResolvedValue([
      email({ id: "m1", subject: "Relance urgente", from: "prod@example.com" }),
      email({ id: "m2", subject: "Newsletter du jour" }),
      email({ id: "m3", subject: "Facture" }),
    ]);
    weather.getWeatherSummary.mockResolvedValue("Ensoleille, 12 degres");
    ai.chatCompletion.mockResolvedValue({ content: "Brief complet" });

    const summary = await generateDailyBrief();

    expect(summary).toBe("Brief complet");
    const prompt = ai.chatCompletion.mock.calls[0]?.[1]?.[1]?.content as string;
    expect(prompt).toContain("Agenda :");
    expect(prompt).toContain("Dentiste");
    expect(prompt).toContain("Reunion equipe");
    expect(prompt).toContain("Cours du jour");
    expect(prompt).toContain("Concerts aujourd'hui");
    expect(prompt).toContain("Rappels du jour");
    expect(prompt).toContain("Emails urgents");
    expect(prompt).toContain("Relance urgente");
    expect(prompt).toContain("Emails non lus");
    expect(prompt).toContain("LeetCode");
    expect(prompt).toContain("Météo du jour");

    const written = storage.writeJsonAtomic.mock.calls[0]?.[1] as {
      briefs: Array<Record<string, unknown>>;
    };
    const brief = written.briefs[0];
    expect(brief.summary).toBe("Brief complet");
    expect(brief.reminders).toHaveLength(1);
    expect(brief.emails).toHaveLength(3);
    expect(brief.urgentEmails).toHaveLength(1);
    expect(brief.leetcodeDaily).toEqual({ title: "Two Sum", difficulty: "Easy" });
    expect(brief.weather).toBe("Ensoleille, 12 degres");
    expect(brief.concertChecklist).toEqual(["Boitier", "Cartes"]);
    expect(brief.events).toHaveLength(5);
  });

  it("continue quand les sources externes echouent", async () => {
    google.fetchGmailMessages.mockRejectedValue(new Error("Gmail absent"));
    storage.getCalendar.mockRejectedValue(new Error("calendrier absent"));
    google.fetchGoogleCalendarEvents.mockRejectedValue(new Error("Google absent"));

    await expect(generateDailyBrief()).resolves.toBe("Brief");

    expect(storage.writeJsonAtomic).toHaveBeenCalledTimes(1);
  });

  it("ecrit un brief minimal quand la journee est vide", async () => {
    const summary = await generateDailyBrief();

    expect(summary).toBe("Brief");
    const prompt = ai.chatCompletion.mock.calls[0]?.[1]?.[1]?.content as string;
    expect(prompt).toContain("Rien de particulier");
    const brief = (
      storage.writeJsonAtomic.mock.calls[0]?.[1] as { briefs: Array<Record<string, unknown>> }
    ).briefs[0];
    expect(brief.events).toEqual([]);
    expect(brief.weather).toBeUndefined();
    expect(brief.concertChecklist).toBeUndefined();
  });

  it("garde le brief quand la preparation du concert echoue", async () => {
    storage.getConcerts.mockResolvedValue({
      events: [{ id: "c1", artist: "Rapstar", venue: "Trabendo", date: today, status: "shooted" }],
    });
    concertPrep.prepareConcert.mockRejectedValue(new Error("meteo indisponible"));

    const summary = await generateDailyBrief();

    expect(summary).toBe("Brief");
    const brief = (
      storage.writeJsonAtomic.mock.calls[0]?.[1] as { briefs: Array<Record<string, unknown>> }
    ).briefs[0];
    expect(brief.concertChecklist).toBeUndefined();
  });

  it("utilise un resume par defaut quand le modele rend du vide", async () => {
    ai.chatCompletion.mockResolvedValue({ content: "   " });

    await expect(generateDailyBrief()).resolves.toBe("Aucun élément notable aujourd'hui.");
  });

  it("ne fait rien quand le brief est desactive", async () => {
    config.getConfig.mockResolvedValue({ features: { dailyBrief: false } });

    await expect(generateDailyBrief()).resolves.toBeNull();

    expect(ai.chatCompletion).not.toHaveBeenCalled();
    expect(storage.writeJsonAtomic).not.toHaveBeenCalled();
  });
});

describe("getTodayBrief", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rend le resume du brief du jour", async () => {
    storage.readJsonSafe.mockResolvedValue({
      briefs: [
        { date: otherDay, summary: "Vieux brief" },
        { date: today, summary: "Brief du jour" },
      ],
    });

    await expect(getTodayBrief()).resolves.toBe("Brief du jour");
  });

  it("ne rend rien sans brief pour aujourd'hui", async () => {
    storage.readJsonSafe.mockResolvedValue({ briefs: [{ date: otherDay, summary: "Vieux" }] });

    await expect(getTodayBrief()).resolves.toBeNull();
  });
});
