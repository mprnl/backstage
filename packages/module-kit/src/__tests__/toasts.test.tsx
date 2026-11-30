// @vitest-environment jsdom

import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ModuleToastProvider, useModuleToasts } from "../toasts";

function Probe() {
  const toasts = useModuleToasts();
  return <span>{toasts ? toasts.show({ message: "ok" }) : "absent"}</span>;
}

describe("ModuleToastProvider", () => {
  it("fournit les toasts aux composants descendants", () => {
    const show = vi.fn(() => "toast-1");

    const { container } = render(
      <ModuleToastProvider value={{ show, dismiss: vi.fn() }}>
        <Probe />
      </ModuleToastProvider>
    );

    expect(container.textContent).toBe("toast-1");
    expect(show).toHaveBeenCalledWith({ message: "ok" });
  });

  it("rend null hors de l'hote", () => {
    const { container } = render(<Probe />);

    expect(container.textContent).toBe("absent");
  });
});
