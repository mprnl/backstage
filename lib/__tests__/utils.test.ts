import { describe, it, expect } from "vitest";
import { cn, markdownToText, safeErrorMessage, toHHMM, toISODate } from "@/lib/utils";

describe("cn", () => {
  it("merge des classes simples", () => {
    expect(cn("px-4", "py-2")).toBe("px-4 py-2");
  });

  it("gère les classes conditionnelles", () => {
    expect(cn("base", false && "hidden", "visible")).toBe("base visible");
  });

  it("résout les conflits Tailwind (dernier gagne)", () => {
    expect(cn("px-4", "px-6")).toBe("px-6");
  });

  it("ignore les valeurs falsy", () => {
    expect(cn("", null, undefined, "block")).toBe("block");
  });
});

describe("markdownToText", () => {
  it("laisse un paragraphe simple intact", () => {
    expect(markdownToText("Tu as deux cours aujourd'hui.")).toBe("Tu as deux cours aujourd'hui.");
  });

  it("retire gras, puces, titres et liens", () => {
    const md = "## Résumé\n\n- **Maths** à 8h\n- [Mail](https://example.com) urgent";
    expect(markdownToText(md)).toBe("Résumé Maths à 8h Mail urgent");
  });

  it("aplatit un tableau et ses séparateurs", () => {
    const md = "| Heure | Cours |\n| --- | --- |\n| 8h | Maths |";
    expect(markdownToText(md)).toBe("Heure · Cours 8h · Maths");
  });
});

describe("toISODate", () => {
  it("retourne une date ISO courte pour une date valide", () => {
    expect(toISODate("2026-11-30T14:30:00.000Z")).toBe("2026-11-30");
  });

  it("retourne une chaine vide sans valeur", () => {
    expect(toISODate(undefined)).toBe("");
    expect(toISODate(null)).toBe("");
    expect(toISODate("")).toBe("");
  });

  it("retourne une chaine vide pour une date invalide", () => {
    expect(toISODate("pas-une-date")).toBe("");
  });
});

describe("toHHMM", () => {
  it("extrait heures et minutes d'un timestamp ISO", () => {
    expect(toHHMM("2026-11-30T14:05:00.000Z")).toBe("14:05");
  });

  it("retourne une chaine vide sans valeur", () => {
    expect(toHHMM(undefined)).toBe("");
    expect(toHHMM(null)).toBe("");
  });

  it("retourne une chaine vide pour un format inattendu", () => {
    expect(toHHMM("30/11/2026 14:05")).toBe("");
  });
});

describe("safeErrorMessage", () => {
  it("masque les details bruts de l'API Google", () => {
    const error = new Error("Google API error: quota exceeded at /secret/path");
    expect(safeErrorMessage(error)).toBe(
      "Erreur de l'API Google. Réessaie dans quelques instants."
    );
  });

  it("garde un message metier explicite", () => {
    expect(safeErrorMessage(new Error("Compte gmail non lié."))).toBe(
      "Compte gmail non lié."
    );
  });

  it("retourne un message generique pour une valeur non Error", () => {
    expect(safeErrorMessage("boom")).toBe("Erreur inconnue");
  });
});
