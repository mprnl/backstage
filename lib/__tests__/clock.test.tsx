// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useNow } from "@/lib/clock";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useNow", () => {
  it("rend l'horloge partagee et la rafraichit toutes les 30 secondes", () => {
    const { result, unmount } = renderHook(() => useNow());

    expect(result.current).toBe(Date.now());

    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(result.current).toBe(Date.now());
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rend 0 cote serveur pour eviter une divergence d'hydratation", () => {
    function Clock() {
      return <span>{useNow()}</span>;
    }

    expect(renderToString(<Clock />)).toContain(">0<");
  });

  it("partage l'horloge entre deux consommateurs", () => {
    const first = renderHook(() => useNow());
    const second = renderHook(() => useNow());

    expect(second.result.current).toBe(first.result.current);
    expect(vi.getTimerCount()).toBe(1);

    first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    second.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
