// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ModulePanelProvider, useModulePanels } from "../module-panels";

function Probe() {
  const panels = useModulePanels();
  return (
    <ul>
      {panels.map((panel) => (
        <li key={panel.id} data-id={panel.id} data-label={panel.label}>
          {panel.node}
        </li>
      ))}
    </ul>
  );
}

describe("ModulePanelProvider", () => {
  it("transmet les panneaux declares", () => {
    const { container } = render(
      <ModulePanelProvider
        panels={[{ id: "p1", label: "Rappels", node: <span>panneau</span> }]}
      >
        <Probe />
      </ModulePanelProvider>
    );

    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.querySelector("li")?.dataset.label).toBe("Rappels");
    expect(container.textContent).toBe("panneau");
  });

  it("rend une liste vide sans provider", () => {
    const { container } = render(<Probe />);

    expect(container.querySelectorAll("li")).toHaveLength(0);
  });
});
