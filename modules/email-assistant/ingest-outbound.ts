import type { ModuleContext, ModuleMail } from "@backstage/module-kit";

import { formatClarificationMail, formatRecapMail } from "./format";
import type { ResolvedSource } from "./ingest-source";
import type { AssistantConfig, Proposal } from "./schema";
import { updateProposal } from "./store";

export async function sendClarification(
  ctx: ModuleContext,
  mail: ModuleMail,
  config: AssistantConfig,
  question: string,
  source: ResolvedSource,
  messageId: string
): Promise<void> {
  const rendered = formatClarificationMail({
    question,
    ...(source.sourceSubject ? { sourceSubject: source.sourceSubject } : {}),
    ...(source.sourceFrom ? { sourceFrom: source.sourceFrom } : {}),
  });
  try {
    await mail.send({
      to: config.ownerAddress,
      subject: rendered.subject,
      body: rendered.body,
      from: config.botAddress,
      signature: false,
    });
    ctx.log("info", `Clarification envoyee pour ${messageId}`);
  } catch (error) {
    ctx.log(
      "error",
      `Echec de l'envoi de la clarification pour ${messageId}`,
      error
    );
  }
}

/**
 * Envoie le recap prive et rattache son fil a la proposition. Une panne
 * d'envoi ou de relecture est journalisee sans interrompre le lot : la
 * proposition reste visible en statut `pending`.
 */
export async function sendRecap(
  ctx: ModuleContext,
  mail: ModuleMail,
  config: AssistantConfig,
  proposal: Proposal
): Promise<void> {
  const rendered = formatRecapMail(proposal);
  let sentId: string;
  try {
    sentId = await mail.send({
      to: config.ownerAddress,
      subject: rendered.subject,
      body: rendered.body,
      from: config.botAddress,
      signature: false,
    });
  } catch (error) {
    ctx.log(
      "error",
      `Echec de l'envoi du recap pour la proposition ${proposal.id}`,
      error
    );
    await ctx.activity?.(
      "email_assistant_recap_failed",
      "Recapitulatif de proposition non envoye"
    );
    return;
  }

  try {
    const sent = await mail.getMessage(sentId);
    if (!sent) {
      ctx.log("warn", `Message de recap ${sentId} introuvable apres envoi`);
      await updateProposal(proposal.id, (current) => {
        current.recapMessageId = sentId;
      });
      return;
    }
    await updateProposal(proposal.id, (current) => {
      current.recapMessageId = sentId;
      current.backstageThreadId = sent.threadId;
    });
  } catch (error) {
    ctx.log(
      "error",
      `Recuperation du fil du recap impossible pour la proposition ${proposal.id}`,
      error
    );
  }
}
