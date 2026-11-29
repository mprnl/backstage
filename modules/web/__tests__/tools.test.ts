import { describe, expect, it } from "vitest";
import {
  assertToolEmpty,
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
} from "@backstage/module-kit/testing";

import module from "../module";
import { pageMetaTool, webSearchTool } from "../tools";

const searchResults = "- Article\n  Description\n  https://example.com";

const web = {
  search: async () => searchResults,
  pageMeta: async () => ({
    title: "Un article",
    thumbnail: "https://example.com/img.png",
  }),
};

const ctx = createTestContext({ moduleId: "web", web });
const withoutWeb = createTestContext({ moduleId: "web" });

describe("outils recherche web", () => {
  it("rend les resultats de recherche", async () => {
    const result = assertToolOk(
      await runTool(webSearchTool, { query: "typescript" }, ctx)
    );
    expect(result.text).toBe(searchResults);
  });

  it("classe une recherche sans resultat comme vide", async () => {
    const empty = createTestContext({
      moduleId: "web",
      web: {
        search: async () => 'Aucun résultat web pour "xyz".',
        pageMeta: web.pageMeta,
      },
    });
    assertToolEmpty(await runTool(webSearchTool, { query: "xyz" }, empty));
  });

  it("signale l'absence de capacite web pour la recherche", async () => {
    assertToolError(
      await runTool(webSearchTool, { query: "typescript" }, withoutWeb),
      /ctx\.web/
    );
  });

  it("rend le titre et la miniature d'une page", async () => {
    const result = assertToolOk(
      await runTool(pageMetaTool, { url: "https://example.com" }, ctx)
    );
    expect(result.text).toContain("Titre : Un article");
    expect(result.text).toContain("Miniature : https://example.com/img.png");
  });

  it("classe une page sans titre comme vide", async () => {
    const noTitle = createTestContext({
      moduleId: "web",
      web: {
        search: web.search,
        pageMeta: async () => ({ title: "Titre non trouvé" }),
      },
    });
    assertToolEmpty(
      await runTool(pageMetaTool, { url: "https://example.com" }, noTitle)
    );
  });

  it("signale l'absence de capacite web pour les metadonnees", async () => {
    assertToolError(
      await runTool(pageMetaTool, { url: "https://example.com" }, withoutWeb),
      /ctx\.web/
    );
  });

  it("refuse une URL privee sans la recuperer", async () => {
    const unsafe = createTestContext({
      moduleId: "web",
      web: {
        search: web.search,
        pageMeta: async () => ({
          title: "URL non autorisée (adresse privée ou invalide)",
        }),
      },
    });
    assertToolError(
      await runTool(pageMetaTool, { url: "http://127.0.0.1/" }, unsafe)
    );
  });

  it("exige une requete et une URL", () => {
    expect(webSearchTool.params.safeParse({ query: "  " }).success).toBe(false);
    expect(pageMetaTool.params.safeParse({ url: "" }).success).toBe(false);
  });

  it("expose un manifeste valide", () => {
    expect(expectValidModule(module).id).toBe("web");
  });
});
