import { describe, expect, it } from "vitest";

import { computeNextRecurrence } from "@/lib/storage/reminders";

function local(year: number, month: number, day: number, hour = 10) {
  return new Date(year, month, day, hour, 0, 0).toISOString();
}

describe("computeNextRecurrence — mensuel", () => {
  it("ramene le 31 janvier au dernier jour de fevrier", () => {
    expect(computeNextRecurrence(local(2026, 0, 31), "monthly")).toBe(local(2026, 1, 28));
  });

  it("garde le 29 fevrier en annee bissextile", () => {
    expect(computeNextRecurrence(local(2028, 0, 31), "monthly")).toBe(local(2028, 1, 29));
  });

  it("conserve un jour qui existe dans le mois cible", () => {
    expect(computeNextRecurrence(local(2026, 4, 15), "monthly")).toBe(local(2026, 5, 15));
  });
});
