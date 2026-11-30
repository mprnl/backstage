import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Map() }));

import { currentAcademicYear } from "@/lib/cesar-client";

describe("currentAcademicYear", () => {
  it("reste sur l'annee precedente en aout", () => {
    expect(currentAcademicYear(new Date(2026, 7, 15))).toBe("2025-2026");
  });

  it("bascule en septembre", () => {
    expect(currentAcademicYear(new Date(2026, 8, 1))).toBe("2026-2027");
  });
});
