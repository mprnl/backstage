import { describe, expect, it } from "vitest";
import {
  assertToolEmpty,
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
  withTempDataDir,
} from "@backstage/module-kit/testing";
import type { ModuleWeather, ModuleWeb } from "@backstage/module-kit";

import module from "../module";
import { concertsStore } from "../store";
import { listConcertsTool, prepareConcertTool } from "../tools";

function weatherStub(
  forecast: ModuleWeather["forecast"]
): ModuleWeather {
  return {
    current: async () => null,
    forecast,
  };
}

function webStub(search: ModuleWeb["search"]): ModuleWeb {
  return {
    search,
    pageMeta: async () => ({ title: "Salle" }),
  };
}

describe("module concerts", () => {
  it("passe les regles de manifeste du noyau", () => {
    expectValidModule(module);
  });

  it("declare ses deux outils avec leur effet", () => {
    expect(module.tools?.map((tool) => tool.name)).toEqual(["list", "prepare"]);
    expect(listConcertsTool.sideEffect).toBe("read");
    expect(prepareConcertTool.sideEffect).toBe("read");
  });

  it("lit le fichier historique, sans deplacement", () => {
    expect(concertsStore.path).toBe("concerts.json");
  });
});

describe("outil list", () => {
  it("cree le jeu par defaut a la premiere lecture", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({ moduleId: "concerts" });
      const result = assertToolOk(await runTool(listConcertsTool, {}, ctx));

      expect(result.text).toContain("Muse @ Accor Arena");
      expect(result.text).toContain("[shooted]");
      expect(result.text.split("\n")).toHaveLength(8);
    });
  });

  it("dit qu'il n'y a rien plutot que d'inventer", async () => {
    await withTempDataDir(async () => {
      await concertsStore.write({ events: [] });

      const ctx = createTestContext({ moduleId: "concerts" });
      const result = assertToolEmpty(await runTool(listConcertsTool, {}, ctx));
      expect(result.text).toContain("Aucun concert");
    });
  });
});

describe("outil prepare", () => {
  it("combine meteo, infos salle, checklist et conseils", async () => {
    await withTempDataDir(async () => {
      const searched: string[] = [];
      let receivedVenue = "";
      let receivedDate = "";

      const ctx = createTestContext({
        moduleId: "concerts",
        weather: weatherStub(async (venue, date) => {
          receivedVenue = venue;
          receivedDate = date;
          return {
            at: "2026-07-15 15:00:00",
            temperatureC: 21,
            feelsLikeC: 19,
            description: "ciel dégagé",
          };
        }),
        web: webStub(async (query) => {
          searched.push(query);
          return "Accor Arena : 20 000 places, fosse debout.";
        }),
      });

      const result = assertToolOk(
        await runTool(prepareConcertTool, { concertId: "1" }, ctx)
      );

      expect(receivedVenue).toBe("Accor Arena");
      expect(receivedDate).toBe("2026-07-15");
      expect(searched).toEqual([
        "caractéristiques salle de concert Accor Arena capacité fosse photo",
      ]);

      expect(result.text).toContain(
        "**Météo :** 21°C (ressenti 19°C), ciel dégagé"
      );
      expect(result.text).toContain(
        "**Infos salle :** Accor Arena : 20 000 places, fosse debout."
      );
      expect(result.text).toContain("**Checklist sac photo :**");
      expect(result.text).toContain("Boîtier principal");
      expect(result.text).toContain("**Conseils trajet :**");
      expect(result.text).toContain(
        "Arriver 1h30 avant l'ouverture des portes"
      );
    });
  });

  it("annonce la meteo indisponible quand l'hote n'en fournit pas", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({
        moduleId: "concerts",
        web: webStub(async () => "Salle connue."),
      });

      const result = assertToolOk(
        await runTool(prepareConcertTool, { concertId: "1" }, ctx)
      );
      expect(result.text).toContain("**Météo :** Météo non disponible");
    });
  });

  it("annonce la meteo indisponible quand la prevision est nulle", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({
        moduleId: "concerts",
        weather: weatherStub(async () => null),
        web: webStub(async () => "Salle connue."),
      });

      const result = assertToolOk(
        await runTool(prepareConcertTool, { concertId: "1" }, ctx)
      );
      expect(result.text).toContain("**Météo :** Météo non disponible");
    });
  });

  it("degrade la meteo au lieu d'echouer quand l'hote leve", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({
        moduleId: "concerts",
        weather: weatherStub(async () => {
          throw new Error("quota depasse");
        }),
        web: webStub(async () => "Salle connue."),
      });

      const result = assertToolOk(
        await runTool(prepareConcertTool, { concertId: "1" }, ctx)
      );
      expect(result.text).toContain("**Météo :** Météo non disponible");
      expect(ctx.logs.some((line) => line.level === "warn")).toBe(true);
    });
  });

  it("annonce la recherche web indisponible quand la capacite manque", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({
        moduleId: "concerts",
        weather: weatherStub(async () => ({
          at: "2026-07-15 15:00:00",
          temperatureC: 21,
          feelsLikeC: 19,
          description: "ciel dégagé",
        })),
      });

      const result = assertToolOk(
        await runTool(prepareConcertTool, { concertId: "1" }, ctx)
      );
      expect(result.text).toContain(
        "**Infos salle :** Recherche web indisponible."
      );
    });
  });

  it("signale un concert introuvable", async () => {
    await withTempDataDir(async () => {
      const ctx = createTestContext({ moduleId: "concerts" });
      const result = assertToolError(
        await runTool(prepareConcertTool, { concertId: "absent" }, ctx),
        /Erreur : Concert absent introuvable/
      );
      expect(result.text).toContain("introuvable");
    });
  });

  it("refuse un identifiant vide sans lire le store", () => {
    expect(prepareConcertTool.params.safeParse({ concertId: " " }).success).toBe(
      false
    );
  });
});
