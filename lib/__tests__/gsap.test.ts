// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";

const gsap = { registerPlugin: vi.fn() };
const ScrollTrigger = { name: "ScrollTrigger" };

vi.mock("gsap", () => ({ default: gsap }));
vi.mock("gsap/ScrollTrigger", () => ({ ScrollTrigger }));

const { getGsap } = await import("@/lib/landing/gsap");

describe("getGsap", () => {
  it("enregistre ScrollTrigger une seule fois et rend les instances", () => {
    const first = getGsap();
    const second = getGsap();

    expect(first.gsap).toBe(gsap);
    expect(first.ScrollTrigger).toBe(ScrollTrigger);
    expect(second.gsap).toBe(gsap);
    expect(gsap.registerPlugin).toHaveBeenCalledTimes(1);
    expect(gsap.registerPlugin).toHaveBeenCalledWith(ScrollTrigger);
  });
});
