import { describe, expect, it, vi } from "vitest";

import {
  assertToolEmpty,
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
} from "@backstage/module-kit/testing";
import type { ModuleCalendar } from "@backstage/module-kit";

import calendarModule from "../module";
import {
  createCalendarEventTool,
  deleteCalendarEventTool,
  searchCalendarEventsTool,
  updateCalendarEventTool,
} from "../tools";

function fakeCalendar(): ModuleCalendar & {
  readonly create: ReturnType<typeof vi.fn>;
  readonly update: ReturnType<typeof vi.fn>;
  readonly remove: ReturnType<typeof vi.fn>;
  readonly list: ReturnType<typeof vi.fn>;
} {
  return {
    create: vi.fn(async () => "evt-1"),
    update: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
  };
}

describe("outils calendrier", () => {
  it("cree un evenement et rend son identifiant", async () => {
    const calendar = fakeCalendar();
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    const result = assertToolOk(
      await runTool(
        createCalendarEventTool,
        {
          title: "Rendez-vous",
          start_time: "2026-11-20T10:00:00Z",
          end_time: "2026-11-20T11:00:00Z",
          color_id: "7",
        },
        ctx
      )
    );

    expect(result.text).toContain("evt-1");
    expect(result.text).toContain("Couleur appliquee.");
    expect(calendar.create).toHaveBeenCalledWith({
      title: "Rendez-vous",
      start: "2026-11-20T10:00:00Z",
      end: "2026-11-20T11:00:00Z",
      location: undefined,
      description: undefined,
      colorId: "7",
    });
  });

  it("accepte une creation sans couleur", async () => {
    const calendar = fakeCalendar();
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    const result = assertToolOk(
      await runTool(
        createCalendarEventTool,
        {
          title: "Concert",
          start_time: "2026-11-21T20:00:00Z",
          end_time: "2026-11-21T23:00:00Z",
          location: "Zenith",
        },
        ctx
      )
    );

    expect(result.text).not.toContain("Couleur appliquee.");
    expect(calendar.create).toHaveBeenCalledWith(
      expect.objectContaining({ location: "Zenith", colorId: undefined })
    );
  });

  it("met a jour un evenement", async () => {
    const calendar = fakeCalendar();
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    const result = assertToolOk(
      await runTool(
        updateCalendarEventTool,
        { event_id: "evt-1", title: "Nouveau", color_id: "3" },
        ctx
      )
    );

    expect(result.text).toContain("evt-1");
    expect(calendar.update).toHaveBeenCalledWith("evt-1", {
      title: "Nouveau",
      description: undefined,
      location: undefined,
      colorId: "3",
    });
  });

  it("supprime un evenement", async () => {
    const calendar = fakeCalendar();
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    const result = assertToolOk(
      await runTool(deleteCalendarEventTool, { event_id: "evt-1" }, ctx)
    );

    expect(result.text).toContain("evt-1");
    expect(calendar.remove).toHaveBeenCalledWith("evt-1");
  });

  it("liste les evenements a venir", async () => {
    const calendar = fakeCalendar();
    calendar.list.mockResolvedValue([
      {
        id: "evt-2",
        summary: "Concert",
        start: "2026-11-21T20:00:00Z",
        end: "2026-11-21T23:00:00Z",
        location: "Zenith",
      },
    ]);
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    const result = assertToolOk(
      await runTool(searchCalendarEventsTool, { days: 7 }, ctx)
    );

    expect(result.text).toContain("Concert");
    expect(result.text).toContain("Zenith");
    expect(result.text).toContain("21:00");
    expect(result.text).toContain("00:00");
    const range = calendar.list.mock.calls[0]?.[0] as {
      from: string;
      to: string;
    };
    const spanMs = new Date(range.to).getTime() - new Date(range.from).getTime();
    expect(Math.round(spanMs / (24 * 60 * 60 * 1000))).toBe(7);
  });

  it("rend un resultat vide sans evenement", async () => {
    const calendar = fakeCalendar();
    const ctx = createTestContext({ moduleId: "calendar", calendar });

    assertToolEmpty(await runTool(searchCalendarEventsTool, {}, ctx));

    const range = calendar.list.mock.calls[0]?.[0] as {
      from: string;
      to: string;
    };
    const spanMs = new Date(range.to).getTime() - new Date(range.from).getTime();
    expect(Math.round(spanMs / (24 * 60 * 60 * 1000))).toBe(30);
  });

  it("signale la capacite calendrier absente sur chaque outil", async () => {
    const ctx = createTestContext({ moduleId: "calendar" });

    assertToolError(
      await runTool(
        createCalendarEventTool,
        {
          title: "X",
          start_time: "2026-11-20T10:00:00Z",
          end_time: "2026-11-20T11:00:00Z",
        },
        ctx
      ),
      /ctx\.calendar/
    );
    assertToolError(
      await runTool(updateCalendarEventTool, { event_id: "evt-1" }, ctx),
      /ctx\.calendar/
    );
    assertToolError(
      await runTool(deleteCalendarEventTool, { event_id: "evt-1" }, ctx),
      /ctx\.calendar/
    );
    assertToolError(
      await runTool(searchCalendarEventsTool, {}, ctx),
      /ctx\.calendar/
    );
  });

  it("exige titre et bornes pour creer", () => {
    expect(
      createCalendarEventTool.params.safeParse({ title: "x" }).success
    ).toBe(false);
  });

  it("declare un manifeste valide", () => {
    expect(expectValidModule(calendarModule).id).toBe("calendar");
  });
});

describe("descriptions des actions calendrier", () => {
  it("rend un libelle lisible pour chaque ecriture", () => {
    expect(
      createCalendarEventTool.describeAction?.({
        title: "Concert",
        start_time: "2026-12-01T20:00:00Z",
        end_time: "2026-12-01T23:00:00Z",
      } as never)
    ).toContain("Créer l'événement « Concert »");

    expect(
      updateCalendarEventTool.describeAction?.({
        event_id: "e1",
        title: "Modifie",
      } as never)
    ).toContain("Modifier l'événement e1 → « Modifie »");

    expect(deleteCalendarEventTool.describeAction?.({ event_id: "e1" } as never)).toBe(
      "Supprimer l'événement e1"
    );
  });
});
