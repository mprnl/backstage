import type {
  ActionResult,
  Proposal,
  ProposalAction,
} from "./schema";

/**
 * Rendus texte des mails de l'assistant, en francais.
 *
 * Le recap reste prive (destine a Mattia). Aucun rendu n'ajoute de signature
 * ou de mention Backstage a un brouillon destine a un tiers. Aucune action
 * n'est presentee comme lancee sans validation.
 */

export interface RenderedMail {
  readonly subject: string;
  readonly body: string;
}

export interface ClarificationMailInput {
  readonly question: string;
  readonly sourceSubject?: string;
  readonly sourceFrom?: string;
}

function truncate(value: string, max: number): string {
  const singleLine = value.replace(/\s+/g, " ").trim();
  if (singleLine.length <= max) return singleLine;
  return `${singleLine.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function formatFrenchDateTime(value: string | Date | number): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return typeof value === "string" ? value : "";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(date);
}

function indent(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

function formatInputValue(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function formatActionBlock(action: ProposalAction): string {
  if (action.kind === "reply") {
    return [
      `${action.number}. ${action.label} (brouillon de reponse)`,
      indent(action.body, "   "),
    ].join("\n");
  }
  const lines = [
    `${action.number}. ${action.label} (outil : ${action.tool})`,
  ];
  const entries = Object.entries(action.input);
  if (entries.length === 0) {
    lines.push("   (aucun argument)");
  } else {
    for (const [key, value] of entries) {
      lines.push(`   ${key} : ${formatInputValue(value)}`);
    }
  }
  return lines.join("\n");
}

function formatActionsList(proposal: Proposal): string {
  return proposal.actions.map(formatActionBlock).join("\n\n");
}

export function formatRecapMail(proposal: Proposal): RenderedMail {
  const subject = `[Backstage] ${truncate(proposal.summary, 80)}`;
  const lines: string[] = [
    "Recapitulatif de la proposition",
    "",
    "Resume :",
    proposal.summary.trim(),
    "",
    "Actions proposees :",
    formatActionsList(proposal),
    "",
    "Pour valider : repondez « ok » (toutes les actions) ou « ok 1,3 » (actions choisies).",
    "Pour refuser : repondez « non », « annule » ou « stop ».",
    "Pour demander une modification : repondez directement, par exemple « ok mais change la date ».",
    "",
    "Aucune action ne sera executee sans votre validation.",
    `Cette proposition expire le ${formatFrenchDateTime(proposal.expiresAt)}.`,
  ];
  return { subject, body: lines.join("\n") };
}

export function formatActionResultMail(
  proposal: Proposal,
  action: ProposalAction,
  result: ActionResult
): RenderedMail {
  const statusLabel =
    result.status === "done"
      ? "reussie"
      : result.status === "failed"
        ? "echouee"
        : "en attente";
  const subject = `[Backstage] Action ${action.number} ${statusLabel} : ${truncate(action.label, 70)}`;
  const lines: string[] = [
    `Proposition : ${truncate(proposal.summary, 140)}`,
    `Action ${action.number} : ${action.label}`,
  ];

  if (result.status === "done") {
    lines.push("Statut : reussie", "");
    if (action.kind === "reply") {
      lines.push("Brouillon Gmail cree. Aucun message n'a ete envoye.");
      if (result.result) {
        lines.push(`Identifiant du brouillon Gmail : ${result.result}`);
      }
    } else {
      lines.push(result.result ? `Resultat : ${result.result}` : "Action effectuee.");
    }
  } else if (result.status === "failed") {
    lines.push("Statut : echouee", "");
    lines.push(
      `Erreur : ${result.error ?? result.result ?? "cause inconnue"}`
    );
  } else {
    lines.push("Statut : en attente", "");
    lines.push("Cette action n'a pas encore ete executee.");
  }

  if (action.kind === "reply" && result.status === "failed") {
    lines.push("Aucun brouillon n'a ete cree.");
  }
  return { subject, body: lines.join("\n") };
}

export function formatClarificationMail(
  input: ClarificationMailInput | string
): RenderedMail {
  const data: ClarificationMailInput =
    typeof input === "string" ? { question: input } : input;
  const context = data.sourceSubject
    ? ` a propos de « ${truncate(data.sourceSubject, 80)} »`
    : "";
  const sender = data.sourceFrom ? ` (envoye par ${data.sourceFrom.trim()})` : "";
  const subject = `[Backstage] Precision demandee${data.sourceSubject ? ` : ${truncate(data.sourceSubject, 60)}` : ""}`;
  const lines = [
    `Je n'ai pas pu preparer d'actions fiables pour ce mail${context}${sender}.`,
    "",
    `Question : ${data.question.trim()}`,
    "",
    "Aucune action n'a ete lancee. Repondez directement pour preciser votre demande.",
  ];
  return { subject, body: lines.join("\n") };
}

export function formatExpirationMail(proposal: Proposal): RenderedMail {
  const subject = `[Backstage] Proposition expiree : ${truncate(proposal.summary, 60)}`;
  const lines = [
    `La proposition suivante a expire le ${formatFrenchDateTime(proposal.expiresAt)} :`,
    "",
    proposal.summary.trim(),
    "",
    "Actions qui avaient ete proposees :",
    formatActionsList(proposal),
    "",
    "Aucune action n'a ete executee. Renvoyez le mail pour creer une nouvelle proposition.",
  ];
  return { subject, body: lines.join("\n") };
}

export function formatCancellationMail(proposal: Proposal): RenderedMail {
  const subject = `[Backstage] Proposition annulee : ${truncate(proposal.summary, 60)}`;
  const lines = [
    "La proposition suivante a ete annulee :",
    "",
    proposal.summary.trim(),
    "",
    "Actions annulees :",
    formatActionsList(proposal),
    "",
    "Aucune action n'a ete executee.",
  ];
  return { subject, body: lines.join("\n") };
}
