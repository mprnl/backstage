import { describe, expect, it, vi } from "vitest";
import type { ModuleContext } from "@backstage/module-kit";

import { summarizePage } from "@/modules/watch-later/summary";

function context(overrides: Record<string, unknown> = {}): ModuleContext {
  return {
    moduleId: "watch-later",
    log: () => {},
    emit: () => {},
    net: { isSafeUrl: vi.fn(async () => true), fetchText: vi.fn(async () => "<html>ok</html>") },
    ai: { complete: vi.fn(async () => "") },
    ...overrides,
  } as unknown as ModuleContext;
}

describe("summarizePage", () => {
  it("rend vide sans capacites reseau ou IA", async () => {
    await expect(summarizePage(context({ net: undefined }), "https://a.fr", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });
    await expect(summarizePage(context({ ai: undefined }), "https://a.fr", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });
  });

  it("refuse une URL non sure ou une page illisible", async () => {
    const unsafe = context({
      net: { isSafeUrl: vi.fn(async () => false), fetchText: vi.fn() },
    });
    await expect(summarizePage(unsafe, "http://127.0.0.1", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });

    const empty = context({
      net: { isSafeUrl: vi.fn(async () => true), fetchText: vi.fn(async () => null) },
    });
    await expect(summarizePage(empty, "https://a.fr", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });
  });

  it("rend vide une page sans texte", async () => {
    const ctx = context({
      net: {
        isSafeUrl: vi.fn(async () => true),
        fetchText: vi.fn(async () => "<script>x</script><style>y</style>"),
      },
    });
    await expect(summarizePage(ctx, "https://a.fr", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });
  });

  it("lit un JSON entoure de texte et limite les tags", async () => {
    const complete = vi.fn(async () =>
      'voici {"summary":"  Un resume  ","tags":["a","b","c","d","e","f"]} fin'
    );
    const ctx = context({
      net: {
        isSafeUrl: vi.fn(async () => true),
        fetchText: vi.fn(async () => "<p>Un contenu utile</p>"),
      },
      ai: { complete },
    });

    await expect(summarizePage(ctx, "https://a.fr", "Titre")).resolves.toEqual({
      summary: "Un resume",
      tags: ["a", "b", "c", "d", "e"],
    });
    expect(complete).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("JSON"),
        prompt: expect.stringContaining("Titre: Titre"),
        maxChars: 2000,
      })
    );
  });

  it("tronque une reponse sans JSON", async () => {
    const ctx = context({
      net: {
        isSafeUrl: vi.fn(async () => true),
        fetchText: vi.fn(async () => "<p>Contenu</p>"),
      },
      ai: { complete: vi.fn(async () => "x".repeat(300)) },
    });

    const result = await summarizePage(ctx, "https://a.fr", "T");
    expect(result.summary).toHaveLength(200);
    expect(result.tags).toEqual([]);
  });

  it("rend vide quand l'IA echoue", async () => {
    const ctx = context({
      net: {
        isSafeUrl: vi.fn(async () => true),
        fetchText: vi.fn(async () => "<p>Contenu</p>"),
      },
      ai: { complete: vi.fn(async () => Promise.reject(new Error("panne"))) },
    });

    await expect(summarizePage(ctx, "https://a.fr", "T")).resolves.toEqual({
      summary: "",
      tags: [],
    });
  });
});
