import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatRelative } from "../format";

const now = new Date("2026-11-30T12:00:00.000Z").getTime();

function iso(offsetMs: number) {
  return new Date(now + offsetMs).toISOString();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("formatRelative", () => {
  it("rend une chaine vide pour une date invalide", () => {
    expect(formatRelative("pas-une-date")).toBe("");
  });

  it("utilise les secondes sous une minute", () => {
    expect(formatRelative(iso(-30_000))).toMatch(/30 secondes/);
  });

  it("utilise les minutes sous une heure", () => {
    expect(formatRelative(iso(2 * 60_000))).toMatch(/2 minutes/);
  });

  it("utilise les heures sous un jour", () => {
    expect(formatRelative(iso(-3 * 3_600_000))).toMatch(/3 heures/);
  });

  it("utilise les jours sous une semaine", () => {
    expect(formatRelative(iso(3 * 86_400_000))).toMatch(/3 jours/);
  });

  it("utilise les semaines sous un mois", () => {
    expect(formatRelative(iso(-14 * 86_400_000))).toMatch(/2 semaines/);
  });

  it("affiche une date courte au-dela d'un mois", () => {
    expect(formatRelative(iso(-60 * 86_400_000))).toMatch(/^\d{1,2} .+/);
  });
});
