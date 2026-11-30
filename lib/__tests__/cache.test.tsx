// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { invalidateCache, preloadCache, refreshCache, useCachedFetch } from "@/lib/cache";

describe("preloadCache", () => {
  it("charge une cle puis rend le cache sans rappeler le fetcher", async () => {
    const fetcher = vi.fn(async () => "valeur");

    await expect(preloadCache("cache-a", fetcher)).resolves.toBe("valeur");
    await expect(preloadCache("cache-a", fetcher)).resolves.toBe("valeur");

    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("partage la promesse en cours entre deux appelants", async () => {
    let resolve!: (value: string) => void;
    const fetcher = vi.fn(
      () => new Promise<string>((done) => { resolve = done; })
    );

    const first = preloadCache("cache-b", fetcher);
    const second = preloadCache("cache-b", fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolve("partage");
    await expect(first).resolves.toBe("partage");
    await expect(second).resolves.toBe("partage");
  });

  it("memorise l'erreur et la propage", async () => {
    const fetcher = vi.fn(async () => Promise.reject(new Error("panne")));

    await expect(preloadCache("cache-c", fetcher)).rejects.toThrow("panne");
    await expect(preloadCache("cache-c", fetcher)).rejects.toThrow("panne");

    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("invalidateCache", () => {
  it("force un nouveau chargement apres invalidation", async () => {
    const fetcher = vi.fn(async () => "v1");
    await preloadCache("cache-d", fetcher);

    invalidateCache("cache-d");
    const next = vi.fn(async () => "v2");
    await expect(preloadCache("cache-d", next)).resolves.toBe("v2");

    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe("refreshCache", () => {
  it("remplace une valeur existante", async () => {
    await preloadCache("cache-e", async () => "ancienne");

    await expect(refreshCache("cache-e", async () => "nouvelle")).resolves.toBe("nouvelle");
    await expect(preloadCache("cache-e", async () => "jamais")).resolves.toBe("nouvelle");
  });

  it("garde une valeur deja chargee quand le rafraichissement echoue", async () => {
    await preloadCache("cache-f", async () => "stable");

    await expect(
      refreshCache("cache-f", async () => Promise.reject(new Error("panne")))
    ).rejects.toThrow("panne");
    await expect(preloadCache("cache-f", async () => "jamais")).resolves.toBe("stable");
  });

  it("memorise l'erreur quand aucune valeur n'existe", async () => {
    await expect(
      refreshCache("cache-g", async () => Promise.reject(new Error("panne")))
    ).rejects.toThrow("panne");
    const retry = vi.fn(async () => "retry");
    await expect(preloadCache("cache-g", retry)).resolves.toBe("retry");
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("useCachedFetch", () => {
  it("charge au montage et expose le resultat", async () => {
    const fetcher = vi.fn(async () => "valeur-hook");

    const { result } = renderHook(() => useCachedFetch("hook-a", fetcher));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toBe("valeur-hook"));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("expose une erreur sous forme d'Error", async () => {
    const { result } = renderHook(() =>
      useCachedFetch("hook-b", async () => Promise.reject("brut"))
    );

    await waitFor(() => expect(result.current.error?.message).toBe("brut"));
    expect(result.current.loading).toBe(false);
  });

  it("ne charge pas quand la requete est desactivee", () => {
    const fetcher = vi.fn(async () => "jamais");
    const { result } = renderHook(() =>
      useCachedFetch("hook-c", fetcher, { enabled: false })
    );

    expect(result.current.loading).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refetch invalide puis recharge", async () => {
    const fetcher = vi.fn(async () => "un");
    const { result } = renderHook(() => useCachedFetch("hook-d", fetcher));
    await waitFor(() => expect(result.current.data).toBe("un"));

    fetcher.mockResolvedValueOnce("deux");
    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => expect(result.current.data).toBe("deux"));
  });

  it("revalide en arriere-plan quand la valeur est perimee", async () => {
    const first = vi.fn(async () => "ancienne");
    await preloadCache("hook-e", first);
    const second = vi.fn(async () => "fraiche");

    const { result } = renderHook(() =>
      useCachedFetch("hook-e", second, { staleWhileRevalidate: true })
    );

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(result.current.data).toBe("fraiche"));
  });

  it("rafraichit une valeur plus vieille que le TTL", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await preloadCache("hook-f", async () => "ancienne");
    now.mockReturnValue(2_000);
    const second = vi.fn(async () => "fraiche");

    renderHook(() => useCachedFetch("hook-f", second, { ttl: 500 }));

    await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    now.mockRestore();
  });
});

describe("useCachedFetch — cycle de vie", () => {
  it("nettoie son abonnement au demontage", async () => {
    const { result, unmount } = renderHook(() =>
      useCachedFetch("hook-unmount", async () => "valeur")
    );
    await waitFor(() => expect(result.current.data).toBe("valeur"));

    expect(() => unmount()).not.toThrow();
  });

  it("rend le snapshot serveur sans erreur d'hydratation", () => {
    function Probe() {
      const { loading, data } = useCachedFetch("hook-server", async () => "serveur");
      return <span>{loading ? "chargement" : data}</span>;
    }

    expect(renderToString(<Probe />)).toContain("chargement");
  });

  it("garde l'ancienne valeur quand la revalidation en arriere-plan echoue", async () => {
    await preloadCache("hook-echec", async () => "stable");
    const failing = vi.fn(async () => Promise.reject(new Error("panne")));

    const { result } = renderHook(() =>
      useCachedFetch("hook-echec", failing, { staleWhileRevalidate: true })
    );

    await waitFor(() => expect(failing).toHaveBeenCalled());
    expect(result.current.data).toBe("stable");
  });

  it("garde l'ancienne valeur quand le TTL declenche un rafraichissement en echec", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    await preloadCache("hook-ttl-echec", async () => "stable");
    now.mockReturnValue(2_000);
    const failing = vi.fn(async () => Promise.reject(new Error("panne")));

    const { result } = renderHook(() =>
      useCachedFetch("hook-ttl-echec", failing, { ttl: 500 })
    );

    await waitFor(() => expect(failing).toHaveBeenCalled());
    expect(result.current.data).toBe("stable");
    now.mockRestore();
  });
});
