// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RAIL_FALLBACK_ICON, railIcon, railIconMarkup, type RailIcon } from "../rail-icon";

describe("railIcon", () => {
  it("construit une icone avec son trace SVG", () => {
    const Icon = railIcon('<circle cx="12" cy="12" r="3" />');

    expect(Icon.railSvg).toContain('<svg class="h-full w-full"');
    expect(Icon.railSvg).toContain('<circle cx="12" cy="12" r="3" />');
    expect(typeof Icon).toBe("function");
  });

  it("rend le composant avec la classe et le contenu fournis", () => {
    const Icon = railIcon('<path d="M4 4h16" />');
    const { container } = render(<Icon className="h-4 w-4" />);
    const svg = container.querySelector("svg");

    expect(svg?.getAttribute("class")).toBe("h-4 w-4");
    expect(svg?.innerHTML).toContain('d="M4 4h16"');
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("railIconMarkup", () => {
  it("rend le trace declare", () => {
    const Icon = railIcon('<circle cx="1" cy="1" r="1" />');
    expect(railIconMarkup(Icon)).toContain('<circle cx="1" cy="1" r="1" />');
  });

  it("rend undefined pour un composant ordinaire", () => {
    function Plain() {
      return null;
    }
    expect(railIconMarkup(Plain)).toBeUndefined();
  });

  it("rend undefined pour un trace vide", () => {
    const Empty = (() => null) as unknown as RailIcon;
    const withEmpty = Object.assign(Empty, { railSvg: "" });
    expect(railIconMarkup(withEmpty)).toBeUndefined();
  });
});

describe("RAIL_FALLBACK_ICON", () => {
  it("fournit un glyphe neutre", () => {
    expect(RAIL_FALLBACK_ICON).toContain("<svg");
    expect(RAIL_FALLBACK_ICON).toContain("<rect");
  });
});
