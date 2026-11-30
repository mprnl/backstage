import { afterEach, describe, expect, it, vi } from "vitest";

import { createRun, finishRun, getRun } from "@/lib/chat-runs";

afterEach(() => {
  vi.useRealTimers();
});

describe("cycle de vie des runs", () => {
  it("purge les plus anciens runs termines au-dela de vingt", () => {
    for (let index = 0; index < 22; index += 1) {
      const run = createRun(`prune-${index}`);
      finishRun(run);
    }

    const fresh = createRun("prune-final");
    expect(getRun("prune-final")).toBe(fresh);
    expect(getRun("prune-0")).toBeUndefined();
    finishRun(fresh);
  });

  it("supprime un run termine apres dix minutes", () => {
    vi.useFakeTimers();
    const run = createRun("ttl");
    finishRun(run);
    expect(getRun("ttl")).toBe(run);

    vi.advanceTimersByTime(10 * 60_000);

    expect(getRun("ttl")).toBeUndefined();
  });
});
