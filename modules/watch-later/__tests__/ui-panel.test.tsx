// @vitest-environment jsdom

import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleActionsProvider } from "@backstage/module-kit";

import { WatchLaterPanel } from "@/modules/watch-later/ui/Panel";
import type { WatchLaterItem } from "@/modules/watch-later/schema";

function item(index: number): WatchLaterItem {
  return {
    id: `w${index}`,
    url: `https://example.com/${index}`,
    title: `Lien ${index}`,
    read: false,
    source: "example.com",
    category: "article",
    createdAt: "2026-11-01T10:00:00.000Z",
  };
}

function renderPanel(call: (moduleId: string, name: string, input: unknown) => Promise<unknown>) {
  return render(
    <ModuleActionsProvider moduleId="watch-later" call={call}>
      <WatchLaterPanel />
    </ModuleActionsProvider>
  );
}
afterEach(cleanup);

describe("WatchLaterPanel", () => {
  it("affiche les cinq derniers liens", async () => {
    const call = vi.fn(async () => ({ items: Array.from({ length: 7 }, (_, i) => item(i)) }));

    renderPanel(call);

    expect(await screen.findByText("Lien 0")).not.toBeNull();
    expect(screen.getByText("Lien 4")).not.toBeNull();
    expect(screen.queryByText("Lien 5")).toBeNull();
    expect(screen.getByText("Tout voir").closest("a")?.getAttribute("href")).toBe(
      "/m/watch-later"
    );
  });

  it("annonce une liste vide", async () => {
    renderPanel(vi.fn(async () => ({ items: [] })));

    expect(await screen.findByText("Aucun lien garde pour le moment.")).not.toBeNull();
  });

  it("affiche le chargement avant la reponse", () => {
    renderPanel(vi.fn(() => new Promise(() => undefined)));

    expect(screen.getByText("Chargement...")).not.toBeNull();
  });

  it("journalise un echec sans casser le panneau", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    renderPanel(vi.fn(async () => Promise.reject(new Error("panne"))));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    spy.mockRestore();
  });
});
