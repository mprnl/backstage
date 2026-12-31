import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const TEST_DIR = path.join(os.tmpdir(), "backstage-test-concert-prep-" + Date.now());
const originalCwd = process.cwd;
const originalEnv = process.env;

beforeEach(() => {
  process.cwd = () => TEST_DIR;
  process.env = { ...originalEnv };
  fs.mkdirSync(path.join(TEST_DIR, "data"), { recursive: true });
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  process.cwd = originalCwd;
  process.env = originalEnv;
  fs.rmSync(TEST_DIR, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

async function getConcertPrep() {
  return import("@/lib/concert-prep");
}

describe("concert-prep - prepareConcert", () => {
  it("rejette si concert introuvable", async () => {
    const { prepareConcert } = await getConcertPrep();
    await expect(prepareConcert("nonexistent")).rejects.toThrow("introuvable");
  });

  it("retourne une préparation complète", async () => {
    process.env.OPENWEATHERMAP_API_KEY = "test-key";
    process.env.BRAVE_SEARCH_API_KEY = "test-key";
    vi.mocked(fetch)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          list: [{ dt_txt: "2026-07-15 12:00:00", main: { temp: 25, feels_like: 23 }, weather: [{ description: "ensoleillé" }] }],
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          web: { results: [{ title: "Salle Info", url: "https://venue.com", description: "Capacité 5000" }] },
        }),
      } as Response);

    const { saveConcerts } = await import("@/lib/storage/concerts");
    await saveConcerts({ events: [{ id: "c1", artist: "Muse", venue: "Stade", date: "2026-07-15", status: "shooted" }] });

    const { prepareConcert } = await getConcertPrep();
    const prep = await prepareConcert("c1");
    expect(prep.weather).toContain("25°C");
    expect(prep.venueInfo).toContain("Salle Info");
    expect(prep.checklist.length).toBeGreaterThan(5);
    expect(prep.travelTips.length).toBeGreaterThan(0);
  });
});
