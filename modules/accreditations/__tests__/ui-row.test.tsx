// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModuleToastProvider } from "@backstage/module-kit";

import { AccreditationRow } from "@/modules/accreditations/ui/AccreditationRow";
import type { Accreditation } from "@/modules/accreditations/schema";

function accreditation(overrides: Partial<Accreditation> = {}): Accreditation {
  return {
    id: "a1",
    artist: "Rapstar",
    venue: "Trabendo",
    concertDate: "2026-12-05",
    status: "pending",
    needsReview: false,
    contactEmail: "presse@salle.fr",
    notes: "Notes de la fiche",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

function renderRow(overrides: Partial<Accreditation> = {}) {
  const handlers = {
    onStatus: vi.fn(async () => undefined),
    onSave: vi.fn(async () => true),
    onDelete: vi.fn(async () => undefined),
  };
  const show = vi.fn(() => "toast-1");
  const view = render(
    <ModuleToastProvider value={{ show, dismiss: vi.fn() }}>
      <AccreditationRow accreditation={accreditation(overrides)} {...handlers} />
    </ModuleToastProvider>
  );
  return { ...view, ...handlers, show };
}

let writeText: ReturnType<typeof vi.fn>;

afterEach(cleanup);

beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

describe("AccreditationRow", () => {
  it("affiche artiste, lieu, contact, notes et marque de revue", () => {
    const { container } = renderRow({ needsReview: true });

    expect(screen.getByText("Rapstar")).not.toBeNull();
    expect(container.textContent).toContain("Trabendo");
    expect(container.textContent).toContain("presse@salle.fr");
    expect(container.textContent).toContain("Notes de la fiche");
    expect(container.textContent).toContain("À vérifier");
  });

  it("affiche la relance prete ou sa date", () => {
    const { unmount } = renderRow({ followUpDraft: "Bonjour, je relance..." });
    expect(screen.getByText("Relance prête, envoi manuel")).not.toBeNull();
    unmount();

    renderRow({ followUpAt: "2026-12-12T10:00:00.000Z" });
    expect(screen.getByText(/Relance prévue le/)).not.toBeNull();
  });

  it("change le statut", async () => {
    const user = userEvent.setup();
    const { onStatus } = renderRow();

    await user.selectOptions(screen.getByLabelText("Statut de Rapstar"), "sent");

    await waitFor(() => expect(onStatus).toHaveBeenCalledWith("sent"));
  });

  it("ouvre l'edition, enregistre et referme quand la sauvegarde reussit", async () => {
    const user = userEvent.setup();
    const { onSave } = renderRow();

    await user.click(screen.getByRole("button", { name: "Modifier Rapstar" }));
    await user.clear(screen.getByLabelText("Artiste"));
    await user.type(screen.getByLabelText("Artiste"), "Nouvel artiste");
    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ id: "a1", artist: "Nouvel artiste" })
      )
    );
    await waitFor(() => expect(screen.queryByLabelText("Artiste")).toBeNull());
  });

  it("garde l'edition ouverte quand la sauvegarde echoue", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => false);
    render(
      <ModuleToastProvider value={{ show: vi.fn(), dismiss: vi.fn() }}>
        <AccreditationRow
          accreditation={accreditation()}
          onStatus={vi.fn(async () => undefined)}
          onSave={onSave}
          onDelete={vi.fn(async () => undefined)}
        />
      </ModuleToastProvider>
    );

    await user.click(screen.getByRole("button", { name: "Modifier Rapstar" }));
    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(screen.getByLabelText("Artiste")).not.toBeNull();
  });

  it("annule l'edition", async () => {
    const user = userEvent.setup();
    renderRow();

    await user.click(screen.getByRole("button", { name: "Modifier Rapstar" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));

    expect(screen.queryByLabelText("Artiste")).toBeNull();
    expect(screen.getByText("Rapstar")).not.toBeNull();
  });

  it("demande confirmation avant de supprimer", async () => {
    const user = userEvent.setup();
    const { onDelete } = renderRow();

    await user.click(screen.getByRole("button", { name: "Supprimer Rapstar" }));
    expect(onDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Supprimer" }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
  });

  it("annule la confirmation de suppression", async () => {
    const user = userEvent.setup();
    const { onDelete } = renderRow();

    await user.click(screen.getByRole("button", { name: "Supprimer Rapstar" }));
    await user.click(screen.getByRole("button", { name: "Annuler" }));

    expect(screen.getByRole("button", { name: "Supprimer Rapstar" })).not.toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("copie le texte de relance", async () => {
    renderRow({ followUpDraft: "Bonjour" });

    fireEvent.click(screen.getByRole("button", { name: "Copier le texte" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Bonjour"));
    expect(screen.getByRole("button", { name: "Copié" })).not.toBeNull();
  });

  it("efface l'etat copie apres deux secondes", async () => {
    vi.useFakeTimers();
    renderRow({ followUpDraft: "Bonjour" });

    fireEvent.click(screen.getByRole("button", { name: "Copier le texte" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Copié" })).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(screen.getByRole("button", { name: "Copier le texte" })).not.toBeNull();
    vi.useRealTimers();
  });

  it("signale un presse-papiers indisponible", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => Promise.reject(new Error("refus"))) },
      configurable: true,
    });
    const { show } = renderRow({ followUpDraft: "Bonjour" });

    fireEvent.click(screen.getByRole("button", { name: "Copier le texte" }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith({ message: "Copier impossible", tone: "danger" })
    );
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
