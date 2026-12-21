import { describe, expect, it } from "vitest";

import {
  formatActionResultMail,
  formatCancellationMail,
  formatClarificationMail,
  formatExpirationMail,
  formatRecapMail,
} from "../format";
import type { Proposal } from "../schema";

const proposal: Proposal = {
  id: "p1",
  inboundMessageId: "m1",
  summary: "Confirmer le shooting et creer un rappel",
  actions: [
    {
      number: 1,
      kind: "reply",
      label: "Confirmer la reception",
      body: "Bonjour, je confirme bien la seance du 22.",
    },
    {
      number: 2,
      kind: "tool",
      label: "Creer un rappel de relance",
      tool: "reminders.add",
      input: { title: "Relancer la salle", due_at: "2026-12-22T10:00:00.000Z" },
    },
  ],
  status: "pending",
  createdAt: "2026-12-21T10:00:00.000Z",
  expiresAt: "2026-12-28T10:00:00.000Z",
  processedReplyIds: [],
  results: {},
};

function expectNoEmDash(...values: string[]) {
  for (const value of values) expect(value).not.toContain("\u2014");
}

describe("formatRecapMail", () => {
  it("rend un recap prive avec sujet, resume, actions numerotees et mode d'emploi", () => {
    const mail = formatRecapMail(proposal);
    expect(mail.subject).toBe("[Backstage] Confirmer le shooting et creer un rappel");
    expect(mail.body).toContain("Confirmer le shooting et creer un rappel");
    expect(mail.body).toContain("1. Confirmer la reception (brouillon de reponse)");
    expect(mail.body).toContain("Bonjour, je confirme bien la seance du 22.");
    expect(mail.body).toContain("2. Creer un rappel de relance (outil : reminders.add)");
    expect(mail.body).toContain("title : Relancer la salle");
    expect(mail.body).toContain("« ok »");
    expect(mail.body).toContain("« ok 1,3 »");
    expect(mail.body).toContain("« non »");
    expect(mail.body).toContain("Aucune action ne sera executee sans votre validation.");
    expect(mail.body).toContain("expire le");
    expectNoEmDash(mail.subject, mail.body);
  });

  it("tronque un resume trop long dans le sujet", () => {
    const mail = formatRecapMail({
      ...proposal,
      summary: "Un resume vraiment tres long ".repeat(8),
    });
    expect(mail.subject.length).toBeLessThanOrEqual(96);
    expect(mail.subject.endsWith("…")).toBe(true);
  });
});

describe("formatActionResultMail", () => {
  it("confirme un brouillon Gmail avec son identifiant et sans envoi", () => {
    const mail = formatActionResultMail(proposal, proposal.actions[0]!, {
      status: "done",
      result: "draft-123",
    });
    expect(mail.subject).toContain("[Backstage]");
    expect(mail.subject).toContain("reussie");
    expect(mail.body).toContain("Brouillon Gmail cree. Aucun message n'a ete envoye.");
    expect(mail.body).toContain("Identifiant du brouillon Gmail : draft-123");
    expectNoEmDash(mail.subject, mail.body);
  });

  it("confirme une action outil reussie", () => {
    const mail = formatActionResultMail(proposal, proposal.actions[1]!, {
      status: "done",
      result: "Rappel cree (id r1).",
    });
    expect(mail.body).toContain("Resultat : Rappel cree (id r1).");
  });

  it("signale un echec avec sa cause", () => {
    const mail = formatActionResultMail(proposal, proposal.actions[0]!, {
      status: "failed",
      error: "Gmail indisponible",
    });
    expect(mail.subject).toContain("echouee");
    expect(mail.body).toContain("Erreur : Gmail indisponible");
    expect(mail.body).toContain("Aucun brouillon n'a ete cree.");
  });

  it("gere une action encore en attente", () => {
    const mail = formatActionResultMail(proposal, proposal.actions[1]!, {
      status: "pending",
    });
    expect(mail.subject).toContain("en attente");
    expect(mail.body).toContain("n'a pas encore ete executee");
  });
});

describe("formatClarificationMail", () => {
  it("demande une precision sans rien lancer", () => {
    const mail = formatClarificationMail({
      question: "Quelle date pour le rappel ?",
      sourceSubject: "Relance concert",
      sourceFrom: "jean@example.fr",
    });
    expect(mail.subject).toContain("[Backstage]");
    expect(mail.subject).toContain("Precision demandee");
    expect(mail.body).toContain("Question : Quelle date pour le rappel ?");
    expect(mail.body).toContain("Aucune action n'a ete lancee.");
    expect(mail.body).not.toContain("Backstage");
    expectNoEmDash(mail.subject, mail.body);
  });

  it("accepte une question seule", () => {
    const mail = formatClarificationMail("Quel creneau ?");
    expect(mail.body).toContain("Quel creneau ?");
  });
});

describe("formatExpirationMail et formatCancellationMail", () => {
  it("notifie l'expiration sans execution", () => {
    const mail = formatExpirationMail(proposal);
    expect(mail.subject).toContain("[Backstage] Proposition expiree");
    expect(mail.body).toContain("Aucune action n'a ete executee.");
    expect(mail.body).toContain("1. Confirmer la reception");
    expectNoEmDash(mail.subject, mail.body);
  });

  it("notifie l'annulation sans execution", () => {
    const mail = formatCancellationMail(proposal);
    expect(mail.subject).toContain("[Backstage] Proposition annulee");
    expect(mail.body).toContain("Aucune action n'a ete executee.");
    expect(mail.body).toContain("Creer un rappel de relance");
    expectNoEmDash(mail.subject, mail.body);
  });
});
