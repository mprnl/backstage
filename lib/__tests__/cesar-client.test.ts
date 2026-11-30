import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

// Le client CESAR importe le logger, qui depend du runtime Next.
vi.mock("next/headers", () => ({ headers: async () => new Map() }));

const config = vi.hoisted(() => ({ getConfig: vi.fn() }));
const http = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/lib/config", () => config);
vi.mock("@/lib/http", () => http);

import {
  _extractLessonsJson,
  _extractSessionSelect,
  currentAcademicYear,
  fetchCesarSchedule,
  normalizeLesson,
  pickSession,
} from "@/lib/cesar-client";

const formHtml = `
<form name="training_session_select" method="post" action="/session/update">
  <select id="training_session_select_sessions" name="training_session_select[sessions]">
    <option value="2026-2027">2026-2027</option>
    <option value="2025-2026" selected="selected">2025-2026</option>
  </select>
  <input type="hidden" id="training_session_select__token" name="training_session_select[_token]" value="jeton" />
</form>`;

describe("currentAcademicYear", () => {
  it("bascule sur l'annee suivante en septembre", () => {
    expect(currentAcademicYear(new Date(2026, 8, 1))).toBe("2026-2027");
  });

  it("garde l'annee precedente jusqu'en aout", () => {
    expect(currentAcademicYear(new Date(2026, 6, 15))).toBe("2025-2026");
  });
});

describe("pickSession", () => {
  it("choisit l'annee academique courante quand elle existe", () => {
    expect(pickSession(["2026-2027", "2025-2026"], new Date(2026, 10, 16))).toBe("2026-2027");
  });

  it("retombe sur la session la plus recente si l'annee courante manque", () => {
    expect(pickSession(["2025-2026", "2024-2025"], new Date(2026, 10, 16))).toBe("2025-2026");
  });

  it("retourne null sans option", () => {
    expect(pickSession([])).toBeNull();
  });
});

describe("_extractSessionSelect", () => {
  it("lit les options, la selection et le jeton CSRF", () => {
    expect(_extractSessionSelect(formHtml)).toEqual({
      selected: "2025-2026",
      options: ["2026-2027", "2025-2026"],
      token: "jeton",
    });
  });

  it("retourne null quand le select est absent", () => {
    expect(_extractSessionSelect("<html></html>")).toBeNull();
  });
});

describe("normalizeLesson", () => {
  it("normalise une seance complete", () => {
    const course = normalizeLesson({
      uuid: "u1",
      schoolSubject: { name: "Mathematiques" },
      teachers: [
        { fullName: "Alice Dupont" },
        { firstName: "Bob", lastName: "Martin" },
      ],
      rooms: [{ name: "Salle 10", building: { name: "Batiment A" } }],
      startDate: "1000",
      endDate: "2000",
      lessonType: "TP",
      cancelDesc: "Annule",
      remote: true,
      description: "Chapitre 2",
      group: { name: "Groupe 1" },
    });

    expect(course).toEqual({
      uuid: "u1",
      subject: "Mathematiques",
      teacher: "Alice Dupont, Bob Martin",
      room: "Salle 10, Batiment A",
      start: 1000,
      end: 2000,
      lessonType: "TP",
      cancelled: true,
      remote: true,
      description: "Chapitre 2",
      group: "Groupe 1",
    });
  });

  it("accepte les alias de champs et les salles textuelles", () => {
    const course = normalizeLesson({
      uuid: "u2",
      schoolSubject: { label: "Physique" },
      teachers: [{ name: "Carla" }],
      rooms: ["Salle 4", ""],
      start: "3000",
      endsAt: "4000",
      lessonStatus: "Actif",
      group: {},
    });

    expect(course).toMatchObject({
      subject: "Physique",
      teacher: "Carla",
      room: "Salle 4",
      start: 3000,
      end: 4000,
      cancelled: false,
      remote: false,
      group: "",
    });
  });

  it("marque une seance non active comme annulee", () => {
    const course = normalizeLesson({
      uuid: "u3",
      startDate: "1000",
      endDate: "2000",
      lessonStatus: "Annule",
    });

    expect(course?.cancelled).toBe(true);
  });

  it("refuse une seance sans bornes valides", () => {
    expect(normalizeLesson({ uuid: "u4" })).toBeNull();
    expect(normalizeLesson({ uuid: "u4", startDate: "2000", endDate: "1000" })).toBeNull();
  });
});

describe("_extractLessonsJson", () => {
  it("extrait le JSON et decode les entites HTML", () => {
    const html =
      '<div data-tui-calendar-event-lesson-schedules-value="[{&quot;subject&quot;:&quot;Maths &amp; info&quot;}]"></div>';

    expect(_extractLessonsJson(html)).toBe('[{"subject":"Maths & info"}]');
  });

  it("refuse un HTML sans attribut", () => {
    expect(() => _extractLessonsJson("<html></html>")).toThrow(
      "attribut lesson-schedules absent"
    );
  });

  it("refuse un attribut non termine", () => {
    expect(() =>
      _extractLessonsJson('<div data-tui-calendar-event-lesson-schedules-value="[')
    ).toThrow("attribut lesson-schedules non termine");
  });
});

const loginHtml = `<form><input type="hidden" name="_csrf_token" value="csrf1" /></form>`;

const homeHtml = `<form>
  <select name="training_session_select[sessions]">
    <option value="2025-2026" selected="selected">2025-2026</option>
    <option value="2026-2027">2026-2027</option>
  </select>
  <input type="hidden" name="training_session_select[_token]" value="jeton" />
</form>`;

function scheduleHtml(lessons: unknown[]) {
  const escaped = JSON.stringify(lessons).replace(/"/g, "&quot;");
  return `<div data-tui-calendar-event-lesson-schedules-value="${escaped}"></div>`;
}

const lessons = [
  {
    uuid: "u2",
    schoolSubject: { name: "Physique" },
    startDate: "3000",
    endDate: "4000",
    lessonStatus: "Actif",
  },
  {
    uuid: "u1",
    schoolSubject: { name: "Maths" },
    rooms: [{ name: "Salle 1" }],
    startDate: "1000",
    endDate: "2000",
    lessonStatus: "Actif",
  },
  {
    uuid: "u3",
    schoolSubject: { name: "Annule" },
    startDate: "5000",
    endDate: "6000",
    cancelDesc: "Annule",
  },
];

describe("fetchCesarSchedule", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00"));
    vi.clearAllMocks();
    config.getConfig.mockReturnValue({
      CESAR_USERNAME: "  mat  ",
      CESAR_PASSWORD: "  secret  ",
      CESAR_BASE: "https://cesar.example/",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("suit connexion, session courante et EDT jusqu'aux seances", async () => {
    http.request.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/connexion") && init.method !== "POST") {
        return new Response(loginHtml, {
          status: 200,
          headers: { "set-cookie": "cesar_session=abc; Path=/" },
        });
      }
      if (url.endsWith("/connexion")) {
        return new Response(null, { status: 302, headers: { location: "/" } });
      }
      if (url.endsWith("/session/update")) {
        return new Response(null, { status: 302 });
      }
      if (url.endsWith("/schedule")) {
        return new Response(scheduleHtml(lessons), { status: 200 });
      }
      return new Response(homeHtml, { status: 200 });
    });

    const courses = await fetchCesarSchedule();

    expect(courses).toEqual([
      expect.objectContaining({ uuid: "u1", subject: "Maths", start: 1000, end: 2000 }),
      expect.objectContaining({ uuid: "u2", subject: "Physique", start: 3000, end: 4000 }),
    ]);
    const loginPost = http.request.mock.calls.find(
      ([url, init]) => url.endsWith("/connexion") && init.method === "POST"
    );
    expect((loginPost?.[1].body as URLSearchParams).get("_username")).toBe("mat");
    expect((loginPost?.[1].body as URLSearchParams).get("_password")).toBe("secret");
    expect(loginPost?.[1].headers).toMatchObject({
      Cookie: "cesar_session=abc",
    });

    const sessionPost = http.request.mock.calls.find(([url]) =>
      url.endsWith("/session/update")
    );
    expect((sessionPost?.[1].body as URLSearchParams).get("training_session_select[sessions]")).toBe(
      "2026-2027"
    );
  });

  it("refuse sans identifiants", async () => {
    config.getConfig.mockReturnValue({ CESAR_BASE: "https://cesar.example" });

    await expect(fetchCesarSchedule()).rejects.toThrow(
      "CESAR_USERNAME / CESAR_PASSWORD manquants"
    );
  });

  it("refuse un login sans jeton CSRF", async () => {
    http.request.mockResolvedValue(new Response("<html></html>", { status: 200 }));

    await expect(fetchCesarSchedule()).rejects.toThrow("CSRF introuvable");
  });

  it("refuse un login rejete", async () => {
    http.request.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/connexion") && init.method !== "POST") {
        return new Response(loginHtml, { status: 200 });
      }
      return new Response(null, { status: 302, headers: { location: "/connexion" } });
    });

    await expect(fetchCesarSchedule()).rejects.toThrow("login CESAR refuse");
  });

  it("signale un emploi du temps introuvable", async () => {
    http.request.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/connexion") && init.method !== "POST") {
        return new Response(loginHtml, { status: 200 });
      }
      if (url.endsWith("/connexion") || url.endsWith("/session/update")) {
        return new Response(null, { status: 302, headers: { location: "/" } });
      }
      if (url.endsWith("/schedule") || url.endsWith("/emploi-du-temps")) {
        return new Response("<html>vide</html>", { status: 404 });
      }
      return new Response(homeHtml, { status: 200 });
    });

    await expect(fetchCesarSchedule()).rejects.toThrow("emploi du temps introuvable");
  });
});
