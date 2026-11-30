import { beforeEach, describe, expect, it, vi } from "vitest";

const config = { getConfig: vi.fn() };
const http = { request: vi.fn() };

vi.mock("@/lib/config", () => config);
vi.mock("@/lib/http", () => http);

const { webSearch } = await import("@/lib/web");

beforeEach(() => {
  vi.clearAllMocks();
  config.getConfig.mockReturnValue({});
});

describe("webSearch — repli DuckDuckGo", () => {
  it("rend les trois premiers resultats utiles", async () => {
    http.request.mockResolvedValue(
      new Response(
        JSON.stringify({
          RelatedTopics: [
            { Text: "Premier resultat" },
            { Result: "Deuxieme resultat" },
            { Text: "" },
          ],
        }),
        { status: 200 }
      )
    );

    await expect(webSearch("concert Paris")).resolves.toBe(
      "Premier resultat\n\nDeuxieme resultat"
    );
  });

  it("rend un message quand aucun resultat n'est exploitable", async () => {
    http.request.mockResolvedValue(
      new Response(JSON.stringify({ RelatedTopics: [] }), { status: 200 })
    );

    await expect(webSearch("inconnu")).resolves.toContain("aucun résultat trouvé");
  });
});
