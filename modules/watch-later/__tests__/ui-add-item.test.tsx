// @vitest-environment jsdom

import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AddItemForm } from "@/modules/watch-later/ui/AddItemForm";
afterEach(cleanup);

describe("AddItemForm", () => {
  it("soumet une URL et un titre valides", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AddItemForm onCancel={vi.fn()} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Adresse du lien"), "https://example.com/a");
    await user.type(screen.getByLabelText("Titre"), "Un article");
    await user.type(screen.getByLabelText("Description"), "A lire");
    await user.click(screen.getByRole("button", { name: "Musique" }));
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(onSubmit).toHaveBeenCalledWith({
      url: "https://example.com/a",
      title: "Un article",
      description: "A lire",
      category: "music",
    });
  });

  it("omet une description vide", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AddItemForm onCancel={vi.fn()} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Adresse du lien"), "https://example.com");
    await user.type(screen.getByLabelText("Titre"), "Titre");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(onSubmit).toHaveBeenCalledWith({
      url: "https://example.com",
      title: "Titre",
      description: undefined,
      category: "other",
    });
  });

  it("refuse une adresse invalide sans soumettre", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AddItemForm onCancel={vi.fn()} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Adresse du lien"), "pas une url");
    await user.type(screen.getByLabelText("Titre"), "Titre");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Adresse invalide");
  });

  it("refuse un protocole non HTTP", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<AddItemForm onCancel={vi.fn()} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Adresse du lien"), "ftp://example.com");
    await user.type(screen.getByLabelText("Titre"), "Titre");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).not.toBeNull();
  });

  it("desactive l'ajout tant que URL et titre manquent", async () => {
    const user = userEvent.setup();
    render(<AddItemForm onCancel={vi.fn()} onSubmit={vi.fn()} />);
    const submit = screen.getByRole("button", { name: "Ajouter" });

    expect(submit).toHaveProperty("disabled", true);

    await user.type(screen.getByLabelText("Adresse du lien"), "https://example.com");
    expect(submit).toHaveProperty("disabled", true);

    await user.type(screen.getByLabelText("Titre"), "Titre");
    expect(submit).toHaveProperty("disabled", false);
  });

  it("annule et efface l'erreur a la saisie", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<AddItemForm onCancel={onCancel} onSubmit={vi.fn()} />);

    await user.type(screen.getByLabelText("Adresse du lien"), "pas une url");
    await user.type(screen.getByLabelText("Titre"), "Titre");
    await user.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByRole("alert")).not.toBeNull();

    await user.type(screen.getByLabelText("Adresse du lien"), "x");
    expect(screen.queryByRole("alert")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
