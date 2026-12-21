import { describe, expect, it } from "vitest";

import { extractNewReplyText, parseCommand } from "../commands";

describe("parseCommand", () => {
  it("reconnait un corps vide ou uniquement cite comme vide", () => {
    expect(parseCommand("")).toEqual({ kind: "empty" });
    expect(parseCommand("   \n\n  ")).toEqual({ kind: "empty" });
    expect(parseCommand("> ok\n> non")).toEqual({ kind: "empty" });
    expect(
      parseCommand(
        "\n\nLe 21 déc. 2026 à 10:00, Jean <jean@example.fr> a écrit :\n> ok"
      )
    ).toEqual({ kind: "empty" });
  });

  it("reconnait ok avec ou sans actions, casse et ponctuation tolerees", () => {
    expect(parseCommand("ok")).toEqual({ kind: "validate" });
    expect(parseCommand("OK")).toEqual({ kind: "validate" });
    expect(parseCommand("Ok !")).toEqual({ kind: "validate" });
    expect(parseCommand(" ok. ")).toEqual({ kind: "validate" });
    expect(parseCommand("ok 1")).toEqual({ kind: "validate", actionIds: [1] });
    expect(parseCommand("ok 1,3")).toEqual({ kind: "validate", actionIds: [1, 3] });
    expect(parseCommand("ok 1, 3")).toEqual({ kind: "validate", actionIds: [1, 3] });
    expect(parseCommand("ok 1,3 et 5")).toEqual({
      kind: "validate",
      actionIds: [1, 3, 5],
    });
    expect(parseCommand("ok 1 3")).toEqual({ kind: "validate", actionIds: [1, 3] });
    expect(parseCommand("ok 1,1")).toEqual({ kind: "validate", actionIds: [1] });
    expect(parseCommand("OK 1,3 !")).toEqual({
      kind: "validate",
      actionIds: [1, 3],
    });
  });

  it("reconnait non, annule et stop", () => {
    expect(parseCommand("non")).toEqual({ kind: "cancel" });
    expect(parseCommand("Non !")).toEqual({ kind: "cancel" });
    expect(parseCommand("non.")).toEqual({ kind: "cancel" });
    expect(parseCommand("annule")).toEqual({ kind: "cancel" });
    expect(parseCommand("ANNULÉ")).toEqual({ kind: "cancel" });
    expect(parseCommand("stop")).toEqual({ kind: "cancel" });
  });

  it("reconnait confirme avec ou sans actions", () => {
    expect(parseCommand("confirme")).toEqual({ kind: "confirm" });
    expect(parseCommand("Confirme !")).toEqual({ kind: "confirm" });
    expect(parseCommand("confirme 1")).toEqual({ kind: "confirm", actionIds: [1] });
    expect(parseCommand("confirme 1,2")).toEqual({
      kind: "confirm",
      actionIds: [1, 2],
    });
    expect(parseCommand("confirmé 2")).toEqual({ kind: "confirm", actionIds: [2] });
  });

  it("classe toute autre phrase non vide en revision", () => {
    expect(parseCommand("ok mais change la date")).toEqual({
      kind: "revise",
      text: "change la date",
    });
    expect(parseCommand("ok, change la date")).toEqual({
      kind: "revise",
      text: "change la date",
    });
    expect(parseCommand("ok change la date")).toEqual({
      kind: "revise",
      text: "change la date",
    });
    expect(parseCommand("plutôt demain à 15h")).toEqual({
      kind: "revise",
      text: "plutôt demain à 15h",
    });
    expect(parseCommand("non merci")).toEqual({
      kind: "revise",
      text: "non merci",
    });
    expect(parseCommand("ok 0")).toEqual({ kind: "revise", text: "ok 0" });
    expect(parseCommand("ok 1,3 foo")).toEqual({
      kind: "revise",
      text: "ok 1,3 foo",
    });
    expect(parseCommand("confirme demain")).toEqual({
      kind: "revise",
      text: "confirme demain",
    });
  });

  it("reconnait une commande suivie de la signature Gmail de Mattia", () => {
    const signature = [
      "",
      "*Mattia PARRINELLO*",
      "*Photographe Live & Concert | www.mprnl.fr <http://www.mprnl.fr>*",
      "",
      "Le lun. 21 déc. 2026, 15:58, <backstage@mprnl.fr> a écrit :",
      "> Recapitulatif de la proposition",
      "> ok",
    ].join("\n");
    expect(parseCommand(`OK 1\r\n${signature}`)).toEqual({
      kind: "validate",
      actionIds: [1],
    });
    expect(parseCommand(`ok\n${signature}`)).toEqual({ kind: "validate" });
    expect(parseCommand(`annule\n${signature}`)).toEqual({ kind: "cancel" });
  });

  it("ignore les citations et l'historique apres le texte neuf", () => {
    const quoted = [
      "ok",
      "",
      "Le 21 déc. 2026 à 10:00, Jean <jean@example.fr> a écrit :",
      "> non",
      "> annule",
    ].join("\n");
    expect(parseCommand(quoted)).toEqual({ kind: "validate" });

    const english = [
      "non",
      "On Mon, Dec 21, 2026 at 10:00 AM Jean <jean@example.fr> wrote:",
      "ok",
    ].join("\n");
    expect(parseCommand(english)).toEqual({ kind: "cancel" });

    const original = [
      "ok 1",
      "",
      "-----Message d'origine-----",
      "De : Jean <jean@example.fr>",
      "non",
    ].join("\n");
    expect(parseCommand(original)).toEqual({ kind: "validate", actionIds: [1] });

    const forwarded = [
      "change demain",
      "---------- Message transféré ----------",
      "De : Jean <jean@example.fr>",
      "ok",
    ].join("\n");
    expect(parseCommand(forwarded)).toEqual({
      kind: "revise",
      text: "change demain",
    });

    const outlook = [
      "confirme",
      "-----Original Message-----",
      "From: Jean <jean@example.fr>",
      "non",
    ].join("\n");
    expect(parseCommand(outlook)).toEqual({ kind: "confirm" });

    const mixedQuotedLines = ["ok", "> non", "> stop", "> ok 1"].join("\n");
    expect(parseCommand(mixedQuotedLines)).toEqual({ kind: "validate" });
  });

  it("ne garde que le texte neuf via extractNewReplyText", () => {
    expect(
      extractNewReplyText("ok\n\nLe 1 janv. 2026 à 12:00, X <x@y.fr> a écrit :\n> non")
    ).toBe("ok");
    expect(extractNewReplyText("> citation\n\n")).toBe("");
    expect(extractNewReplyText("ligne 1\n> citee\nligne 2")).toBe("ligne 1\nligne 2");
  });
});
