import { describe, it, expect, vi } from "vitest";

// Le client CESAR importe le logger, qui depend du runtime Next.
vi.mock("next/headers", () => ({ headers: async () => new Map() }));

import {
  _extractLessonsJson,
  _extractSessionSelect,
  currentAcademicYear,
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
