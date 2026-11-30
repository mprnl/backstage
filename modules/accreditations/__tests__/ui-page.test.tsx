// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleActionsProvider, ModuleToastProvider } from "@backstage/module-kit";

import AccreditationsPage from "@/modules/accreditations/ui/page";
import type { Accreditation } from "@/modules/accreditations/schema";

function entry(overrides: Partial<Accreditation> = {}): Accreditation {
  return {
    id: "a1",
    artist: "Rapstar",
    venue: "Trabendo",
    concertDate: "2026-12-05",
    status: "pending",
    needsReview: false,
    contactEmail: "presse@salle.fr",
    notes: "",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

const entries = [
  entry(),
  entry({ id: "a2", artist: "Autre", venue: "Salle Pleyel", status: "sent", contactEmail: undefined }),
  entry({ id: "a3", artist: "À vérifier", needsReview: true, status: "follow-up" }),
];

type Handler = (moduleId: string, name: string, input: unknown) => Promise<unknown>;
type ToastInput = {
  message: string;
  tone?: string;
  duration?: number;
  action?: { label: string; onClick: () => void };
};

function setup(overrides: Partial<Record<string, (input: unknown) => Promise<unknown>>> = {}) {
  const loads: Array<() => Promise<unknown>> = [];
  const baseLoad = overrides.load ?? (async () => ({ accreditations: entries }));
  const call = vi.fn<Handler>(async (_moduleId, name, input) => {
    if (name === "load") return baseLoad(input);
    const override = overrides[name];
    if (override) return override(input);
    if (name === "scan") return { status: "ok", text: "3 fiches trouvées" };
    if (name === "updateStatus") {
      return { ...entry(), status: (input as { status: string }).status };
    }
    if (name === "edit") {
      return { ...entry(), ...(input as object) };
    }
    if (name === "remove") return true;
    return null;
  });
  const show = vi.fn<(toast: ToastInput) => string>(() => "toast-1");
  const toasts = { show, dismiss: vi.fn() };

  render(
    <ModuleActionsProvider moduleId="accreditations" call={call}>
      <ModuleToastProvider value={toasts}>
        <AccreditationsPage />
      </ModuleToastProvider>
    </ModuleActionsProvider>
  );

  return { call, show, loads, toasts };
}

afterEach(cleanup);

describe("AccreditationsPage", () => {
  it("charge, trie et affiche les fiches", async () => {
    setup();

    expect(await screen.findByText("Rapstar")).not.toBeNull();
    expect(screen.getByText("Autre")).not.toBeNull();
    expect(screen.getAllByText("À vérifier").length).toBeGreaterThan(0);
  });

  it("filtre par statut et par recherche", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: /Envoyées|Envoy/ }));
    expect(screen.getByText("Autre")).not.toBeNull();
    expect(screen.queryByText("Rapstar")).toBeNull();

    await user.click(screen.getByRole("button", { name: /Tout/ }));
    await user.type(screen.getByLabelText("Filtrer les accréditations"), "pleyel");
    expect(screen.getByText("Autre")).not.toBeNull();
    expect(screen.queryByText("Rapstar")).toBeNull();
  });

  it("annonce une liste vide", async () => {
    setup({ load: async () => ({ accreditations: [] }) });

    expect(await screen.findByText("Aucune accréditation")).not.toBeNull();
  });

  it("annonce un filtre sans resultat", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Rapstar");

    await user.type(screen.getByLabelText("Filtrer les accréditations"), "zzz");

    expect(screen.getByText("Aucun résultat")).not.toBeNull();
  });

  it("scanne et recharge la liste", async () => {
    const user = userEvent.setup();
    const { call, show } = setup();
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: /Scanner Gmail/ }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "3 fiches trouvées", tone: "success" })
      )
    );
    expect(call.mock.calls.filter((c) => c[1] === "load")).toHaveLength(2);
  });

  it("signale un scan en erreur", async () => {
    const user = userEvent.setup();
    const { show } = setup({
      scan: async () => ({ status: "error", text: "Gmail non lié" }),
    });
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: /Scanner Gmail/ }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Gmail non lié", tone: "danger" })
      )
    );
  });

  it("signale un scan impossible", async () => {
    const user = userEvent.setup();
    const { show } = setup({ scan: async () => Promise.reject(new Error("panne")) });
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: /Scanner Gmail/ }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "panne", tone: "danger" })
      )
    );
  });

  it("change le statut d'une fiche", async () => {
    const user = userEvent.setup();
    setup();
    await screen.findByText("Rapstar");

    await user.selectOptions(screen.getByLabelText("Statut de Rapstar"), "accepted");

    await waitFor(() => expect(screen.getByLabelText("Statut de Rapstar")).toHaveProperty("value", "accepted"));
  });

  it("signale un statut introuvable ou refuse", async () => {
    const user = userEvent.setup();
    const { show } = setup({
      updateStatus: async () => null,
    });
    await screen.findByText("Rapstar");

    await user.selectOptions(screen.getByLabelText("Statut de Rapstar"), "sent");

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Fiche introuvable, statut non modifié" })
      )
    );
  });

  it("enregistre une modification", async () => {
    const user = userEvent.setup();
    const { show } = setup();
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: "Modifier Rapstar" }));
    await user.clear(screen.getByLabelText("Artiste"));
    await user.type(screen.getByLabelText("Artiste"), "Nouveau");
    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Fiche mise à jour", tone: "success" })
      )
    );
    expect(await screen.findByText("Nouveau")).not.toBeNull();
  });

  it("signale une fiche introuvable a la modification", async () => {
    const user = userEvent.setup();
    const { show } = setup({ edit: async () => null });
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: "Modifier Rapstar" }));
    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Fiche introuvable, modification non enregistrée",
        })
      )
    );
  });

  it("supprime une fiche apres confirmation", async () => {
    const user = userEvent.setup();
    const { show } = setup();
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: "Supprimer Rapstar" }));
    await user.click(screen.getByRole("button", { name: "Supprimer" }));

    await waitFor(() => expect(screen.queryByText("Rapstar")).toBeNull());
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Fiche supprimée", tone: "default" })
    );
  });

  it("signale une suppression impossible", async () => {
    const user = userEvent.setup();
    const { show } = setup({ remove: async () => Promise.reject(new Error("refus")) });
    await screen.findByText("Rapstar");

    await user.click(screen.getByRole("button", { name: "Supprimer Rapstar" }));
    await user.click(screen.getByRole("button", { name: "Supprimer" }));

    await waitFor(() =>
      expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: "refus" }))
    );
  });

  it("affiche l'erreur de chargement et permet de reessayer", async () => {
    const user = userEvent.setup();
    let calls = 0;
    setup({
      load: async () => {
        calls += 1;
        if (calls === 1) throw new Error("Gmail absent");
        return { accreditations: entries };
      },
    });

    expect(await screen.findByRole("alert")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(await screen.findByText("Rapstar")).not.toBeNull();
  });
});
