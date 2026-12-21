import { describe, expect, it, vi } from "vitest";
import type { ModuleContext } from "@backstage/module-kit";

import { loadCalendarContext } from "../calendar-context";

function ctx(calendar?: ModuleContext["calendar"]): ModuleContext {
  return { moduleId: "email-assistant", log: vi.fn(), emit: vi.fn(), ...(calendar ? { calendar } : {}) };
}

describe("loadCalendarContext", () => {
  it("lit l'agenda autour de maintenant", async () => {
    const list = vi.fn(async () => [
      { id: "e1", summary: "Concert", start: "2026-12-22T10:00:00Z", end: "2026-12-22T11:00:00Z" },
    ]);
    const result = await loadCalendarContext(
      ctx({ list, create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
      new Date("2026-12-21T12:00:00.000Z")
    );
    expect(result?.events).toHaveLength(1);
    expect(list).toHaveBeenCalledWith({
      from: "2026-12-20T12:00:00.000Z",
      to: "2027-01-04T12:00:00.000Z",
    });
  });

  it("rend undefined sans agenda ou en cas d'erreur", async () => {
    expect(await loadCalendarContext(ctx(undefined), new Date())).toBeUndefined();
    const log = vi.fn();
    const result = await loadCalendarContext(
      {
        moduleId: "email-assistant",
        log,
        emit: vi.fn(),
        calendar: {
          list: vi.fn(async () => { throw new Error("boom"); }),
          create: vi.fn(),
          update: vi.fn(),
          remove: vi.fn(),
        },
      },
      new Date()
    );
    expect(result).toBeUndefined();
    expect(log).toHaveBeenCalled();
  });
});
