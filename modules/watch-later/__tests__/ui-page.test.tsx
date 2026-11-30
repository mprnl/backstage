// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleActionsProvider, ModuleToastProvider } from "@backstage/module-kit";

import WatchLaterPage from "@/modules/watch-later/ui/page";
import type { WatchLaterItem } from "@/modules/watch-later/schema";

function item(overrides: Partial<WatchLaterItem> = {}): WatchLaterItem {
  return {
    id: "a",
    url: "https://example.com/a",
    title: "Lien alpha",
    description: "Description alpha",
    read: false,
    source: "example.com",
    category: "article",
    createdAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

const items = [
  item(),
  item({ id: "b", title: "Video beta", description: undefined, category: "video", source: "youtube.com" }),
  item({ id: "c", title: "Photo gamma", category: "photo", source: "images.example.com" }),
];

type Handler = (moduleId: string, name: string, input: unknown) => Promise<unknown>;

type ToastInput = {
  message: string;
  tone?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
};

function setup(options: {
  load?: () => Promise<unknown>;
  create?: (input: unknown) => Promise<unknown>;
  remove?: (id: string) => Promise<unknown>;
  reorder?: (ids: string[]) => Promise<unknown>;
} = {}) {
  const calls: { name: string; input: unknown }[] = [];
  const call = vi.fn<Handler>(async (_moduleId, name, input) => {
    calls.push({ name, input });
    if (name === "load") return options.load ? options.load() : { items };
    if (name === "create") {
      return options.create
        ? options.create(input)
        : { ...(input as object), id: "new", read: false, createdAt: new Date().toISOString() };
    }
    if (name === "remove") {
      return options.remove ? options.remove((input as { id: string }).id) : true;
    }
    if (name === "reorder") {
      const ids = (input as { orderedIds: string[] }).orderedIds;
      return options.reorder ? options.reorder(ids) : true;
    }
    return null;
  });
  const show = vi.fn<(toast: ToastInput) => string>(() => "toast-1");
  const dismiss = vi.fn();
  const toasts = { show, dismiss };

  const view = render(
    <ModuleActionsProvider moduleId="watch-later" call={call}>
      <ModuleToastProvider value={toasts}>
        <WatchLaterPage />
      </ModuleToastProvider>
    </ModuleActionsProvider>
  );

  return { ...view, call, calls, show, dismiss };
}

afterEach(cleanup);

describe("WatchLaterPage", () => {
  it("charge et affiche les liens avec leurs compteurs", async () => {
    setup();

    expect(await screen.findByText("Lien alpha")).not.toBeNull();
    expect(screen.getByText("Video beta")).not.toBeNull();
    expect(screen.getByText("Photo gamma")).not.toBeNull();
  });

  it("filtre par categorie", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Lien alpha");

    await user.click(screen.getByRole("button", { name: /Photos/ }));

    expect(screen.getByText("Photo gamma")).not.toBeNull();
    expect(screen.queryByText("Lien alpha")).toBeNull();
  });

  it("filtre par titre ou source", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Lien alpha");

    await user.type(screen.getByLabelText("Filtrer les liens"), "beta");
    expect(screen.getByText("Video beta")).not.toBeNull();
    expect(screen.queryByText("Lien alpha")).toBeNull();

    await user.clear(screen.getByLabelText("Filtrer les liens"));
    await user.type(screen.getByLabelText("Filtrer les liens"), "images.example");
    expect(screen.getByText("Photo gamma")).not.toBeNull();
  });

  it("annonce la liste vide et l'absence de resultat", async () => {
    const user = userEvent.setup();
    setup({ load: async () => ({ items: [] }) });

    expect(await screen.findByText("Aucun lien enregistré")).not.toBeNull();

    await user.type(screen.getByLabelText("Filtrer les liens"), "rien");
    expect(screen.getByText("Aucun lien enregistré")).not.toBeNull();
  });

  it("distingue un filtre sans resultat d'une liste vide", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Lien alpha");

    await user.type(screen.getByLabelText("Filtrer les liens"), "introuvable");

    expect(screen.getByText("Aucun résultat")).not.toBeNull();
  });

  it("ajoute un lien et le place en tete", async () => {
    const user = userEvent.setup();
    const { calls, show } = setup();
    await screen.findByText("Lien alpha");

    await user.click(screen.getByRole("button", { name: /Ajouter un lien/ }));
    await user.type(screen.getByLabelText("Adresse du lien"), "https://example.com/new");
    await user.type(screen.getByLabelText("Titre"), "Nouveau lien");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(await screen.findByText("Nouveau lien")).not.toBeNull();
    expect(calls.find((c) => c.name === "create")?.input).toMatchObject({
      url: "https://example.com/new",
      title: "Nouveau lien",
    });
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Lien ajouté à À voir", tone: "success" })
    );
  });

  it("signale un echec d'ajout", async () => {
    const user = userEvent.setup();
    const { show } = setup({ create: async () => Promise.reject(new Error("refus")) });
    await screen.findByText("Lien alpha");

    await user.click(screen.getByRole("button", { name: /Ajouter un lien/ }));
    await user.type(screen.getByLabelText("Adresse du lien"), "https://example.com/new");
    await user.type(screen.getByLabelText("Titre"), "Nouveau");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "refus", tone: "danger" })
      )
    );
  });

  it("supprime un lien puis permet de le restaurer", async () => {
    const user = userEvent.setup();
    const { calls, show, dismiss } = setup();
    await screen.findByText("Lien alpha");

    const article = screen.getByText("Lien alpha").closest("article") as HTMLElement;
    await user.click(article.querySelector("button[aria-label='Supprimer']") as HTMLElement);

    expect(screen.queryByText("Lien alpha")).toBeNull();
    expect(calls.find((c) => c.name === "remove")?.input).toEqual({ id: "a" });
    const deleteToast = show.mock.calls.at(-1)?.[0] as {
      message: string;
      action?: { onClick: () => void };
    };
    expect(deleteToast.message).toContain("Retiré");

    deleteToast.action?.onClick();

    expect(await screen.findByText("Lien alpha")).not.toBeNull();
    expect(calls.some((c) => c.name === "create")).toBe(true);
    await waitFor(() => expect(dismiss).toHaveBeenCalledWith("toast-1"));
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Lien restauré", tone: "success" })
    );
  });

  it("reordonne au glisser-deposer", async () => {
    const { calls } = setup();
    await screen.findByText("Lien alpha");
    const articles = screen.getAllByRole("article");

    fireEvent.dragStart(articles[0] as HTMLElement);
    fireEvent.dragOver(articles[1] as HTMLElement, {
      dataTransfer: { dropEffect: "none" },
    } as never);
    fireEvent.drop(articles[1] as HTMLElement);
    fireEvent.dragEnd(articles[1] as HTMLElement);

    await waitFor(() =>
      expect(calls.find((c) => c.name === "reorder")?.input).toEqual({
        orderedIds: ["b", "a", "c"],
      })
    );
  });

  it("signale un echec de chargement", async () => {
    const { show } = setup({ load: async () => Promise.reject(new Error("panne")) });

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "panne", tone: "danger" })
      )
    );
  });

  it("signale un echec de chargement sans message", async () => {
    const { show } = setup({ load: async () => Promise.reject("inconnu") });

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Impossible de charger les liens.", tone: "danger" })
      )
    );
  });
});

describe("WatchLaterPage — formulaire", () => {
  it("referme le formulaire sans creer de lien", async () => {
    const user = userEvent.setup();
    const { calls } = setup();
    await screen.findByText("Lien alpha");

    await user.click(screen.getByRole("button", { name: /Ajouter un lien/ }));
    expect(screen.getByLabelText("Adresse du lien")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Annuler" }));

    expect(screen.queryByLabelText("Adresse du lien")).toBeNull();
    expect(calls.some((c) => c.name === "create")).toBe(false);
  });
});
