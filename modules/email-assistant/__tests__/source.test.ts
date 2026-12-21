import { describe, expect, it } from "vitest";

import {
  buildSourceSearchQuery,
  escapeGmailQueryValue,
  extractEmailAddress,
  parseForwardedHeaders,
  parseMailDate,
  rankSourceCandidates,
  scoreSourceCandidate,
} from "../source";

describe("parseForwardedHeaders", () => {
  it("extrait les en-tetes d'un transfert Gmail francais", () => {
    const body = [
      "---------- Message transféré ----------",
      "De : Jean Dupont <jean@example.fr>",
      "Date : lun. 21 déc. 2026 à 10:00",
      "Objet : Demande de photos",
      "À : backstage@mprnl.fr",
      "",
      "Corps du message",
      "De : faux@example.fr",
    ].join("\n");
    expect(parseForwardedHeaders(body)).toEqual({
      from: "Jean Dupont <jean@example.fr>",
      date: "lun. 21 déc. 2026 à 10:00",
      subject: "Demande de photos",
      to: "backstage@mprnl.fr",
    });
  });

  it("ignore une signature contenant une URL avant le bloc transfere", () => {
    const body = [
      "Fait une reponse",
      "",
      "*Mattia PARRINELLO*",
      "*Photographe Live & Concert | www.mprnl.fr <http://www.mprnl.fr>*",
      "",
      "---------- Forwarded message ---------",
      "De : Mattia Parrinello <contactperso.mp@gmail.com>",
      "Date: lun. 21 déc. 2026, 15:54",
      "Subject: Prise de rendez vous",
      "To: <contact.mprnl@gmail.com>",
      "",
      "Bonjour",
    ].join("\n");
    expect(parseForwardedHeaders(body)).toEqual({
      from: "Mattia Parrinello <contactperso.mp@gmail.com>",
      date: "lun. 21 déc. 2026, 15:54",
      subject: "Prise de rendez vous",
      to: "<contact.mprnl@gmail.com>",
    });
  });

  it("extrait les en-tetes anglais et Outlook", () => {
    const body = [
      "-----Original Message-----",
      "From: Alice <alice@example.com>",
      "Sent: Mon, 21 Dec 2026 10:00:00 +0100",
      "To: Mattia <mattia@example.fr>",
      "Subject: Concert du 5 janvier",
      "",
      "Bonjour",
    ].join("\n");
    expect(parseForwardedHeaders(body)).toEqual({
      from: "Alice <alice@example.com>",
      date: "Mon, 21 Dec 2026 10:00:00 +0100",
      to: "Mattia <mattia@example.fr>",
      subject: "Concert du 5 janvier",
    });
  });

  it("rend un objet vide sans en-tete", () => {
    expect(parseForwardedHeaders("Bonjour, juste un message.")).toEqual({});
    expect(parseForwardedHeaders("")).toEqual({});
  });

  it("nettoie les valeurs et accepte les lignes citees", () => {
    const body = ["> De : Jean <jean@example.fr>", "> Objet :  Test   simple "].join("\n");
    expect(parseForwardedHeaders(body)).toEqual({
      from: "Jean <jean@example.fr>",
      subject: "Test simple",
    });
  });
});

describe("extractEmailAddress et parseMailDate", () => {
  it("extrait l'adresse email", () => {
    expect(extractEmailAddress("Jean <Jean@Example.FR>")).toBe("jean@example.fr");
    expect(extractEmailAddress("jean@example.fr")).toBe("jean@example.fr");
    expect(extractEmailAddress("mailto:Jean@Example.fr")).toBe("jean@example.fr");
  });

  it("lit les dates RFC, ISO et francaises", () => {
    expect(parseMailDate("Mon, 21 Dec 2026 10:00:00 +0100")?.toISOString()).toBe(
      "2026-12-21T09:00:00.000Z"
    );
    expect(parseMailDate("2026-12-21T10:00:00.000Z")?.toISOString()).toBe(
      "2026-12-21T10:00:00.000Z"
    );
    const french = parseMailDate("lun. 21 déc. 2026 à 10:30");
    expect(french?.getFullYear()).toBe(2026);
    expect(french?.getMonth()).toBe(11);
    expect(french?.getDate()).toBe(21);
    expect(french?.getHours()).toBe(10);
    expect(french?.getMinutes()).toBe(30);
    expect(parseMailDate("")).toBeNull();
    expect(parseMailDate("pas une date")).toBeNull();
  });
});

describe("buildSourceSearchQuery", () => {
  it("echappe les guillemets, retours ligne et antislashs", () => {
    expect(escapeGmailQueryValue('Un "test"\navec\\slash')).toBe(
      'Un \\"test\\" avec\\\\slash'
    );
  });

  it("construit une requete encadree en date", () => {
    const query = buildSourceSearchQuery(
      {
        subject: 'Demande "photos"',
        from: "Jean <jean@example.fr>",
        date: "2026-12-21",
      },
      { baseQuery: "to:backstage@mprnl.fr", windowDays: 7 }
    );
    expect(query).toBe(
      'to:backstage@mprnl.fr subject:"Demande \\"photos\\"" from:"jean@example.fr" after:2026/12/14 before:2026/12/28'
    );
  });

  it("omet les parties absentes et rend une chaine vide sans base", () => {
    expect(buildSourceSearchQuery({})).toBe("");
    expect(buildSourceSearchQuery({}, { baseQuery: "  to:bot@x.fr  " })).toBe(
      "to:bot@x.fr"
    );
    expect(
      buildSourceSearchQuery({ subject: "Sujet", date: "date illisible" })
    ).toBe('subject:"Sujet"');
  });
});

describe("score et classement des candidats source", () => {
  const headers = {
    subject: "Demande de photos pour le concert",
    from: "Jean Dupont <jean@example.fr>",
    date: "2026-12-21T10:00:00.000Z",
  };

  it("donne le meilleur score au sujet, expediteur et date exacts", () => {
    const exact = scoreSourceCandidate(
      {
        subject: "Re: Demande de photos pour le concert",
        from: "Jean Dupont <jean@example.fr>",
        date: "2026-12-21T12:00:00.000Z",
      },
      headers
    );
    const unrelated = scoreSourceCandidate(
      {
        subject: "Facture de décembre",
        from: "Comptable <compta@autre.fr>",
        date: "2026-12-30T10:00:00.000Z",
      },
      headers
    );
    expect(exact).toBeGreaterThan(80);
    expect(unrelated).toBeLessThan(0);
  });

  it("penalise une date hors fenetre de 7 jours", () => {
    const near = scoreSourceCandidate(
      {
        subject: "Demande de photos pour le concert",
        from: "jean@example.fr",
        date: "2026-12-24T10:00:00.000Z",
      },
      headers
    );
    const far = scoreSourceCandidate(
      {
        subject: "Demande de photos pour le concert",
        from: "jean@example.fr",
        date: "2027-01-15T10:00:00.000Z",
      },
      headers
    );
    expect(near).toBeGreaterThan(far);
    expect(near - far).toBeGreaterThanOrEqual(20);
  });

  it("classe les candidats par score decroissant", () => {
    const candidates = [
      {
        id: "loin",
        subject: "Autre sujet",
        from: "autre@example.com",
        date: "2026-12-21T10:00:00.000Z",
      },
      {
        id: "proche",
        subject: "Demande de photos pour le concert",
        from: "Jean Dupont <jean@example.fr>",
        date: "2026-12-21T10:00:00.000Z",
      },
      {
        id: "moyen",
        subject: "Demande de photos",
        from: "jean@example.fr",
        date: "2026-12-28T10:00:00.000Z",
      },
    ];
    const ranked = rankSourceCandidates(candidates, headers);
    expect(ranked.map((entry) => entry.candidate.id)).toEqual([
      "proche",
      "moyen",
      "loin",
    ]);
    expect(ranked[0]?.score).toBeGreaterThan(ranked[1]?.score ?? 0);
  });

  it("gere les champs manquants sans lever", () => {
    expect(scoreSourceCandidate({}, {})).toBe(0);
    expect(rankSourceCandidates([{}, { subject: "Sujet" }], { subject: "Sujet" })[0]
      ?.candidate.subject).toBe("Sujet");
  });
});
