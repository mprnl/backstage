// @vitest-environment jsdom

import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ItemCard } from "@/modules/watch-later/ui/ItemCard";
import type { WatchLaterItem } from "@/modules/watch-later/schema";

function item(overrides: Partial<WatchLaterItem> = {}): WatchLaterItem {
  return {
    id: "w1",
    url: "https://www.example.com/article",
    title: "Un article",
    description: "A lire plus tard",
    read: false,
    source: "example.com",
    category: "article",
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    ...overrides,
  };
}

function renderCard(overrides: Partial<WatchLaterItem> = {}) {
  const handlers = {
    onDelete: vi.fn(),
    onDragStart: vi.fn(),
    onDragOver: vi.fn(),
    onDrop: vi.fn(),
    onDragEnd: vi.fn(),
  };
  const { container } = render(
    <ItemCard
      item={item(overrides)}
      isDragging={false}
      isDragOver={false}
      {...handlers}
    />
  );
  return { container, handlers };
}
afterEach(cleanup);

describe("ItemCard", () => {
  it("affiche le titre, la description, l'hote et la categorie", () => {
    const { container } = renderCard();

    expect(screen.getByText("Un article")).not.toBeNull();
    expect(screen.getByText("A lire plus tard")).not.toBeNull();
    expect(container.textContent).toContain("example.com");
    expect(container.textContent).toContain("Écrits");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://www.example.com/article"
    );
  });

  it("omet la description et retombe sur l'URL brute si l'hote est invalide", () => {
    const { container } = renderCard({ description: undefined, url: "pas une url" });

    expect(container.querySelector("p.line-clamp-1")).toBeNull();
    expect(container.textContent).toContain("pas une url");
  });

  it("applique les etats de glissement", () => {
    const { container } = render(
      <ItemCard
        item={item()}
        isDragging
        isDragOver
        onDelete={vi.fn()}
        onDragStart={vi.fn()}
        onDragOver={vi.fn()}
        onDrop={vi.fn()}
        onDragEnd={vi.fn()}
      />
    );
    const article = container.querySelector("article");

    expect(article?.className).toContain("opacity-40");
    expect(article?.className).toContain("bg-[var(--surface-2)]");
  });

  it("transmet les evenements de glissement et de suppression", () => {
    const { container, handlers } = renderCard();
    const article = container.querySelector("article") as HTMLElement;

    fireEvent.dragStart(article);
    fireEvent.dragOver(article);
    fireEvent.drop(article);
    fireEvent.dragEnd(article);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));

    expect(handlers.onDragStart).toHaveBeenCalledTimes(1);
    expect(handlers.onDragOver).toHaveBeenCalledTimes(1);
    expect(handlers.onDrop).toHaveBeenCalledTimes(1);
    expect(handlers.onDragEnd).toHaveBeenCalledTimes(1);
    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
  });

  it("bloque le glissement natif des liens", () => {
    const { container } = renderCard();
    for (const link of container.querySelectorAll("a")) {
      const event = new Event("dragstart", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });
});
