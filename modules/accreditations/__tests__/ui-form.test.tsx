// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccreditationForm } from "@/modules/accreditations/ui/AccreditationForm";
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
    notes: "Notes initiales",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    ...overrides,
  };
}

afterEach(cleanup);

describe("AccreditationForm", () => {
  it("pre-remplit et soumet les champs", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <AccreditationForm
        accreditation={accreditation()}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    const artist = screen.getByLabelText("Artiste");
    await user.clear(artist);
    await user.type(artist, "  Autre artiste  ");
    await user.clear(screen.getByLabelText("Lieu"));
    await user.type(screen.getByLabelText("Lieu"), "Salle Pleyel");
    await user.clear(screen.getByLabelText("Contact"));
    await user.clear(screen.getByLabelText("Date du concert"));
    await user.type(screen.getByLabelText("Date du concert"), "2026-12-12");
    await user.type(screen.getByLabelText("Notes"), " Plus");
    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    expect(onSubmit).toHaveBeenCalledWith({
      id: "a1",
      artist: "Autre artiste",
      venue: "Salle Pleyel",
      concertDate: "2026-12-12",
      contactEmail: undefined,
      notes: "Notes initiales Plus",
    });
  });

  it("omet les champs facultatifs vides", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <AccreditationForm
        accreditation={accreditation({ contactEmail: undefined, notes: undefined })}
        busy={false}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: /Enregistrer/ }));

    expect(onSubmit).toHaveBeenCalledWith({
      id: "a1",
      artist: "Rapstar",
      venue: "Trabendo",
      concertDate: "2026-12-05",
      contactEmail: undefined,
      notes: undefined,
    });
  });

  it("desactive l'enregistrement sans artiste ou lieu", async () => {
    const user = userEvent.setup();
    render(
      <AccreditationForm
        accreditation={accreditation()}
        busy={false}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    const submit = screen.getByRole("button", { name: /Enregistrer/ });

    await user.clear(screen.getByLabelText("Artiste"));
    expect(submit).toHaveProperty("disabled", true);

    await user.type(screen.getByLabelText("Artiste"), "A");
    expect(submit).toHaveProperty("disabled", false);
  });

  it("desactive les boutons pendant une operation", () => {
    render(
      <AccreditationForm
        accreditation={accreditation()}
        busy
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: /Enregistrer/ })).toHaveProperty(
      "disabled",
      true
    );
    expect(screen.getByRole("button", { name: "Annuler" })).toHaveProperty(
      "disabled",
      true
    );
  });

  it("annule sans soumettre", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    render(
      <AccreditationForm
        accreditation={accreditation()}
        busy={false}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />
    );

    await user.click(screen.getByRole("button", { name: "Annuler" }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
