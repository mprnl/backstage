import { describe, expect, it } from "vitest";

import {
  DEMO_CONTEXT_HEADER,
  DEMO_SOURCES,
  buildDemoContext,
  selectSources,
} from "@/lib/landing/demo-context";

describe("contexte de la demo", () => {
  it("rend chaque source du contexte fictif", () => {
    const text = buildDemoContext();

    expect(text).toContain(DEMO_CONTEXT_HEADER);
    for (const source of DEMO_SOURCES) {
      expect(text).toContain(`[${source.kind}] ${source.title}`);
    }
  });

  it("selectionne les sources par mots-cles, sans accents", () => {
    const sources = selectSources("Je dois charger la batterie pour demain");

    expect(sources.map((source) => source.title)).toContain("Charger batteries + cartes");
  });

  it("respecte la limite demandee", () => {
    expect(selectSources("shooting concert photo", 1)).toHaveLength(1);
  });

  it("retombe sur les trois premieres sources sans correspondance", () => {
    expect(selectSources("question sans mot cle").map((source) => source.title)).toEqual(
      DEMO_SOURCES.slice(0, 3).map((source) => source.title)
    );
  });
});
