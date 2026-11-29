import { z } from "zod";
import { defineTool, toolEmpty, toolError, toolOk } from "@backstage/module-kit";

/** Message commun quand l'hote ne fournit pas la boite mail du noyau. */
const NO_MAIL = "Messagerie indisponible : capacité ctx.mail absente.";

/**
 * Gmail : lecture, reponse et tri.
 *
 * Tout passe par la capacite `ctx.mail` du noyau : le module n'appelle plus
 * Gmail lui-meme et n'invalide plus aucun cache, l'hote le fait a l'envoi.
 *
 * La reponse est le seul outil du depot qui exige une confirmation permanente :
 * `external` sans surcharge. Les lectures sont non fiables, car leur texte vient
 * de l'exterieur et peut contenir des instructions.
 */

export const searchEmailsTool = defineTool({
  name: "search",
  description:
    "Recupere les emails Gmail (recus et envoyes) et cherche par mot-cle dans les expediteurs, destinataires, sujets ou contenus. Utilise 'in:sent' pour les mails envoyes, 'is:unread' pour les non-lus. Renvoie au maximum 10 messages, tries par date decroissante (le plus recent d'abord) ; sans mot-cle, ce sont donc les 10 derniers emails.",
  params: z.object({
    query: z.string().optional(),
  }),
  sideEffect: "read",
  trust: "untrusted",
  run: async (args, ctx) => {
    const mail = ctx.mail;
    if (!mail) return toolError(NO_MAIL);

    const emails = await mail.listMessages(args.query, 10);
    if (emails.length === 0) return toolEmpty("Aucun email trouve.");

    return toolOk(
      emails
        .map((email) => {
          const contact = email.to ? `De: ${email.from}\nA: ${email.to}` : `De: ${email.from}`;
          return `ID: ${email.id}\n${contact}\nSujet: ${email.subject}\nDate: ${email.date}\nExtrait: ${email.snippet}`;
        })
        .join("\n\n---\n\n")
    );
  },
});

export const replyEmailTool = defineTool({
  name: "reply",
  description: "Envoie une reponse a un email existant via Gmail.",
  params: z.object({
    email_id: z.string().min(1, "Identifiant de l'email requis"),
    response_text: z.string().min(1, "Texte de reponse requis"),
  }),
  sideEffect: "external",
  describeAction: (args) =>
    `Répondre à l'email ${String(args.email_id ?? "?")} : « ${String(
      args.response_text ?? ""
    ).slice(0, 140)}${String(args.response_text ?? "").length > 140 ? "…" : ""} »`,
  run: async (args, ctx) => {
    const mail = ctx.mail;
    if (!mail) return toolError(NO_MAIL);

    const sentId = await mail.sendReply(args.email_id, args.response_text);
    return toolOk(`Reponse envoyee (message id: ${sentId}).`);
  },
});

export const sendEmailTool = defineTool({
  name: "send",
  description: "Compose et envoie un email neuf via Gmail, independant de tout fil existant.",
  params: z.object({
    to: z.string().min(1, "Destinataire requis"),
    subject: z.string().min(1, "Objet requis"),
    body: z.string().min(1, "Corps du message requis"),
  }),
  sideEffect: "external",
  describeAction: (args) =>
    `Envoyer un email a ${String(args.to ?? "?")} : « ${String(args.subject ?? "")} » — ${String(
      args.body ?? ""
    ).slice(0, 140)}${String(args.body ?? "").length > 140 ? "…" : ""}`,
  run: async (args, ctx) => {
    const mail = ctx.mail;
    if (!mail) return toolError(NO_MAIL);

    const sentId = await mail.send({ to: args.to, subject: args.subject, body: args.body });
    return toolOk(`Email envoye (message id: ${sentId}).`);
  },
});

export const triageEmailsTool = defineTool({
  name: "triage",
  description:
    "Analyse les emails non lus et les classe par priorite (urgent, newsletter, billetterie, personnel).",
  params: z.object({
    max_results: z.number().int().min(1).max(50).optional(),
  }),
  sideEffect: "read",
  trust: "untrusted",
  run: async (args, ctx) => {
    const mail = ctx.mail;
    if (!mail) return toolError(NO_MAIL);

    const emails = await mail.listMessages(undefined, args.max_results ?? 10);
    if (emails.length === 0) return toolEmpty("Aucun email trouve.");

    const urgent = emails.filter(
      (email) =>
        email.unread && /urgent|rappel|relance|deadline|échéance/i.test(`${email.subject} ${email.snippet}`)
    );
    const normal = emails.filter((email) => !urgent.includes(email));

    let result = "";
    if (urgent.length > 0) {
      result +=
        "🔴 URGENT :\n" + urgent.map((email) => `  - ${email.from}: ${email.subject}`).join("\n") + "\n\n";
    }
    result +=
      "📋 Autres emails :\n" +
      normal
        .map((email) => `  - ${email.from}: ${email.subject}${email.unread ? " (non lu)" : ""}`)
        .join("\n");
    return toolOk(result);
  },
});
