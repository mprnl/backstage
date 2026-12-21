import type { GmailMessage, ModuleContext } from "@backstage/module-kit";

import { requestAgentProposal } from "./agent-proposal";
import { loadCalendarContext } from "./calendar-context";
import {
  clarificationFor,
  sendRenderedReply,
} from "./confirm-shared";
import { formatRecapMail } from "./format";
import {
  buildProposalPrompt,
  parseProposal,
  PROPOSAL_SYSTEM_PROMPT,
} from "./proposal";
import type { ParseProposalResult } from "./proposal-parse";
import {
  PROPOSAL_TTL_MS,
  type AssistantConfig,
  type Proposal,
} from "./schema";
import { updateProposal } from "./store";

/**
 * Revision d'une proposition a la demande de Mattia : aucune action n'est
 * executee, la proposition est remplacee par un nouveau recapitulatif.
 */

function hasStartedAction(proposal: Proposal): boolean {
  return proposal.actions.some((action) => {
    const result = proposal.results[String(action.number)];
    return result?.status === "done" || result?.status === "failed";
  });
}

async function getOriginalMessage(
  ctx: ModuleContext,
  messageId: string
): Promise<GmailMessage | null> {
  if (!ctx.mail) return null;
  try {
    return await ctx.mail.getMessage(messageId);
  } catch (error) {
    ctx.log("warn", "Lecture du message d'origine impossible", error);
    return null;
  }
}

async function requestRevision(
  ctx: ModuleContext,
  prompt: string
): Promise<string | null> {
  const ai = ctx.ai;
  if (!ai) return null;
  if (ai.json) {
    try {
      return await ai.json({ system: PROPOSAL_SYSTEM_PROMPT, prompt });
    } catch (error) {
      ctx.log("warn", "Appel IA json echoue, repli sur complete", error);
    }
  }
  try {
    return await ai.complete({ system: PROPOSAL_SYSTEM_PROMPT, prompt });
  } catch (error) {
    ctx.log("error", "Appel IA complete echoue", error);
    return null;
  }
}

function promptMessageFor(
  proposal: Proposal,
  original: GmailMessage | null
): { from?: string; subject?: string; date?: string; body: string } {
  if (original) {
    return {
      from: original.from,
      subject: original.subject,
      date: original.date,
      body: original.body,
    };
  }
  return {
    body: "",
    ...(proposal.sourceFrom ? { from: proposal.sourceFrom } : {}),
    ...(proposal.sourceSubject ? { subject: proposal.sourceSubject } : {}),
  };
}

async function refuseRevision(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage
): Promise<void> {
  const clarification = clarificationFor(
    proposal,
    "Cette proposition a deja des actions executees ou en echec : la revision est refusee. Annulez-la puis renvoyez une nouvelle demande par transfert."
  );
  await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
  ctx.log("info", `Revision refusee : action deja traitee pour ${proposal.id}`);
}

export async function reviseProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage,
  instruction: string
): Promise<void> {
  if (hasStartedAction(proposal)) {
    await refuseRevision(ctx, config, proposal, message);
    return;
  }

  const now = new Date();
  let parsed: ParseProposalResult;

  if (ctx.agent) {
    const original = await getOriginalMessage(ctx, proposal.inboundMessageId);
    parsed = await requestAgentProposal(ctx, {
      message: promptMessageFor(proposal, original),
      instruction,
      ...(proposal.sourceMessageId ? { sourceMessageId: proposal.sourceMessageId } : {}),
      ownerAddress: config.ownerAddress,
      now,
      previous: {
        id: proposal.id,
        summary: proposal.summary,
        actions: proposal.actions,
        status: proposal.status,
      },
    });
  } else {
    if (!ctx.ai) {
      ctx.log("error", `IA indisponible : revision impossible pour la proposition ${proposal.id}`);
      const clarification = clarificationFor(
        proposal,
        "L'IA n'est pas disponible pour reviser la proposition. Aucune action n'a ete lancee."
      );
      await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
      return;
    }
    const calendar = await loadCalendarContext(ctx, now);
    const original = await getOriginalMessage(ctx, proposal.inboundMessageId);
    const prompt = buildProposalPrompt({
      message: promptMessageFor(proposal, original),
      instruction,
      previousProposal: {
        id: proposal.id,
        summary: proposal.summary,
        actions: proposal.actions,
        status: proposal.status,
      },
      now,
      ownerAddress: config.ownerAddress,
      ...(calendar ? { calendar } : {}),
    });
    const raw = await requestRevision(ctx, prompt);
    if (raw === null) {
      ctx.log("error", `Revision IA en echec pour la proposition ${proposal.id}`);
      const clarification = clarificationFor(
        proposal,
        "La revision de la proposition a echoue. Aucune action n'a ete lancee. Precisez votre demande."
      );
      await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
      return;
    }
    parsed = parseProposal(raw);
  }

  if (!parsed.ok) {
    ctx.log("error", `Proposition revisee invalide pour ${proposal.id} : ${parsed.error}`);
    const clarification = clarificationFor(
      proposal,
      "La revision n'a pas pu aboutir. Aucune action n'a ete lancee. Precisez votre demande."
    );
    await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
    return;
  }

  if (parsed.draft.actions.length === 0) {
    const question = parsed.draft.question?.trim() || "Precisez votre demande.";
    const clarification = clarificationFor(proposal, question);
    await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
    ctx.log("info", `Question de clarification pour la proposition ${proposal.id}`);
    return;
  }

  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS).toISOString();
  const updated = await updateProposal(proposal.id, (stored) => {
    stored.summary = parsed.draft.summary;
    stored.actions = parsed.draft.actions;
    stored.results = {};
    stored.expiresAt = expiresAt;
    stored.status = "pending";
    return stored;
  });
  const next: Proposal = updated ?? {
    ...proposal,
    summary: parsed.draft.summary,
    actions: parsed.draft.actions,
    results: {},
    expiresAt,
    status: "pending",
  };
  const recap = formatRecapMail(next);
  const sentId = await sendRenderedReply(ctx, config, message.id, recap, proposal.id);
  if (sentId) {
    await updateProposal(proposal.id, (stored) => {
      stored.recapMessageId = sentId;
      return stored;
    });
  }
  ctx.log("info", `Proposition ${proposal.id} revisee (${next.actions.length} action(s))`);
}
