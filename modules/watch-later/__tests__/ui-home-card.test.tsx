// @vitest-environment jsdom

import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleActionsProvider } from "@backstage/module-kit";

import { WatchLaterHomeCard } from "@/modules/watch-later/ui/HomeCard";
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

function renderCard(call: (moduleId: string, name: string, input: unknown) => Promise<unknown>) {
  return render(
    <ModuleActionsProvider moduleId="watch-later" call={call}>
      <WatchLaterHomeCard />
    </ModuleActionsProvider>
  );
}
afterEach(cleanup);

describe("WatchLaterHomeCard", () => {
  it("resume plusieurs liens avec le dernier ajout", async () => {
    renderCard(vi.fn(async () => ({ items: [item(1), item(2)] })));

    expect(await screen.findByText("2 liens · Lien 1")).not.toBeNull();
  });

  it("accorde le singulier", async () => {
    renderCard(vi.fn(async () => ({ items: [item(1)] })));

    expect(await screen.findByText("1 lien · Lien 1")).not.toBeNull();
  });

  it("annonce une liste vide", async () => {
    renderCard(vi.fn(async () => ({ items: [] })));

    expect(await screen.findByText("Aucun lien garde")).not.toBeNull();
  });

  it("affiche le chargement initial", () => {
    renderCard(vi.fn(() => new Promise(() => undefined)));

    expect(screen.getByText("Chargement...")).not.toBeNull();
    expect(screen.getByText("À voir plus tard")).not.toBeNull();
  });

  it("journalise un echec de chargement", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    renderCard(vi.fn(async () => Promise.reject(new Error("panne"))));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    spy.mockRestore();
  });
});
