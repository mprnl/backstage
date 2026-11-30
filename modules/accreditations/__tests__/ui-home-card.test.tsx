// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ModuleActionsProvider } from "@backstage/module-kit";

import { AccreditationsHomeCard } from "@/modules/accreditations/ui/HomeCard";
import { countAwaitingFollowUp } from "@/modules/accreditations/followup";

vi.mock("@/modules/accreditations/followup", () => ({
  countAwaitingFollowUp: vi.fn(),
}));

const count = vi.mocked(countAwaitingFollowUp);

function renderCard(call: (moduleId: string, name: string, input: unknown) => Promise<unknown>) {
  return render(
    <ModuleActionsProvider moduleId="accreditations" call={call}>
      <AccreditationsHomeCard />
    </ModuleActionsProvider>
  );
}

afterEach(cleanup);

describe("AccreditationsHomeCard", () => {
  it("accorde le pluriel au-dela d'une demande", async () => {
    count.mockReturnValue(3);
    renderCard(vi.fn(async () => ({ accreditations: [] })));

    expect(await screen.findByText("3 demandes à relancer")).not.toBeNull();
  });

  it("accorde le singulier", async () => {
    count.mockReturnValue(1);
    renderCard(vi.fn(async () => ({ accreditations: [] })));

    expect(await screen.findByText("1 demande à relancer")).not.toBeNull();
  });

  it("annonce l'absence de relance", async () => {
    count.mockReturnValue(0);
    renderCard(vi.fn(async () => ({ accreditations: [] })));

    expect(await screen.findByText("Aucune relance en attente")).not.toBeNull();
  });

  it("affiche le chargement initial", () => {
    renderCard(vi.fn(() => new Promise(() => undefined)));

    expect(screen.getByText("Chargement...")).not.toBeNull();
    expect(screen.getByText("Accréditations")).not.toBeNull();
  });

  it("journalise un echec de chargement", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderCard(vi.fn(async () => Promise.reject(new Error("panne"))));

    await waitFor(() => expect(spy).toHaveBeenCalled());
    spy.mockRestore();
  });
});
