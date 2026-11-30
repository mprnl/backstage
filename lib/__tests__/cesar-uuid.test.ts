import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ headers: async () => new Map() }));

import { normalizeLesson } from "@/lib/cesar-client";

describe("normalizeLesson — uuid absent", () => {
  it("rend une chaine vide quand la seance n'a pas d'uuid", () => {
    const course = normalizeLesson({ startDate: "1000", endDate: "2000" });

    expect(course?.uuid).toBe("");
  });
});
