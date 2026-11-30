// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ModuleHomeCardProvider, useModuleHomeCards } from "../module-home-cards";

function Probe() {
  const cards = useModuleHomeCards();
  return (
    <ul>
      {cards.map((card) => (
        <li key={card.id} data-id={card.id}>
          {card.node}
        </li>
      ))}
    </ul>
  );
}

describe("ModuleHomeCardProvider", () => {
  it("transmet les cartes declarees", () => {
    const { container } = render(
      <ModuleHomeCardProvider cards={[{ id: "c1", node: <span>carte</span> }]}>
        <Probe />
      </ModuleHomeCardProvider>
    );

    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("li")?.dataset.id).toBe("c1");
    expect(container.textContent).toBe("carte");
  });

  it("rend une liste vide sans provider", () => {
    const { container } = render(<Probe />);

    expect(container.querySelectorAll("li")).toHaveLength(0);
  });
});
