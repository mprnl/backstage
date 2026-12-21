import { randomUUID } from "node:crypto";

import type {
  GmailMessage,
  ModuleContext,
  ModuleMail,
} from "@backstage/module-kit";

import { extractNewReplyText } from "./commands";
import { requestProposal } from "./ingest-ai";
import { sendClarification, sendRecap } from "./ingest-outbound";
import {
  findPreviousProposal,
  resolveSource,
  type ResolvedSource,
} from "./ingest-source";
import {
  PROPOSAL_TTL_MS,
  proposalSchema,
  type AssistantConfig,
  type Proposal,
  type ProposalAction,
} from "./schema";
import { extractEmailAddress } from "./source";
import {
  createProposal,
  findProposalByInboundMessage,
  isProcessed,
  loadConfig,
  markProcessed,
} from "./store";

/**
 * Traitement des mails entrants adresses au bot.
 *
 * Le verrou cron est porte par l'appelant : cette fonction suppose qu'un seul
 * passage s'execute a la fois. Toute entree/sortie passe par `ctx.mail`,
 * `ctx.ai`, `ctx.log`, `ctx.activity` et le store du module.
 */

/** Nombre de messages entrants lus par passage. */
const INBOX_PAGE_SIZE = 20;

const RESEND_ORIGINAL_QUESTION =
  "Pouvez-vous renvoyer le mail d'origine (ou preciser votre demande) pour que je puisse preparer les bonnes actions ?";
const UNREADABLE_PROPOSAL_QUESTION =
  "Je n'ai pas reussi a analyser ce mail de facon fiable. Pouvez-vous renvoyer le mail d'origine ou preciser votre demande ?";

function normalizeAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const extracted = extractEmailAddress(value);
  if (extracted) return extracted;
  const trimmed = value.trim().toLowerCase();
  return trimmed || undefined;
}

function renumberActions(actions: readonly ProposalAction[]): ProposalAction[] {
  return actions.map((action, index): ProposalAction => {
    const number = index + 1;
    if (action.kind === "reply") {
      return { ...action, number };
    }
    return { ...action, number };
  });
}

function sourceFields(source: ResolvedSource): Partial<Proposal> {
  const fields: Partial<Proposal> = {};
  if (source.sourceMessageId) fields.sourceMessageId = source.sourceMessageId;
  if (source.sourceThreadId) fields.sourceThreadId = source.sourceThreadId;
  if (source.sourceSubject) fields.sourceSubject = source.sourceSubject;
  if (source.sourceFrom) fields.sourceFrom = source.sourceFrom;
  return fields;
}

async function processMessage(
  ctx: ModuleContext,
  mail: ModuleMail,
  config: AssistantConfig,
  allowedAddresses: ReadonlySet<string>,
  message: GmailMessage,
  now: Date
): Promise<void> {
  const existing = await findProposalByInboundMessage(message.id);
  if ((await isProcessed(message.id)) || existing) {
    await markProcessed(message.id);
    return;
  }

  if (message.fromMe) {
    await markProcessed(message.id);
    ctx.log(
      "info",
      `Message ${message.id} ignore : copie envoyee par l'utilisateur`
    );
    return;
  }

  const sender = normalizeAddress(message.from);
  const bot = normalizeAddress(config.botAddress);
  const owner = normalizeAddress(config.ownerAddress);
  const isBot = sender !== undefined && bot !== undefined && sender === bot;
  const isAuthorized =
    sender !== undefined &&
    (allowedAddresses.has(sender) || (owner !== undefined && sender === owner));

  if (!isAuthorized || isBot) {
    await markProcessed(message.id);
    ctx.log(
      "info",
      isBot
        ? `Message ${message.id} ignore : envoye par le bot`
        : `Message ${message.id} ignore : expediteur hors allowlist`
    );
    return;
  }

  if (!ctx.ai) {
    await markProcessed(message.id);
    ctx.log(
      "error",
      `IA absente : message ${message.id} marque traite sans proposition`
    );
    return;
  }

  try {
    const resolution = await resolveSource(ctx, mail, message);
    const { source } = resolution;
    const previous = await findPreviousProposal(message, source);
    const instruction = extractNewReplyText(message.body);
    const outcome = await requestProposal(
      ctx,
      config,
      message,
      resolution,
      instruction,
      previous,
      now
    );

    if (!outcome.ok) {
      ctx.log(
        "warn",
        `Proposition IA inexploitable pour ${message.id} : ${outcome.error}`
      );
      await sendClarification(
        ctx,
        mail,
        config,
        UNREADABLE_PROPOSAL_QUESTION,
        source,
        message.id
      );
      await markProcessed(message.id);
      return;
    }

    const draft = outcome.draft;
    if (draft.actions.length === 0) {
      const question = draft.question?.trim() || UNREADABLE_PROPOSAL_QUESTION;
      await sendClarification(ctx, mail, config, question, source, message.id);
      await markProcessed(message.id);
      return;
    }

    const hasSource =
      Boolean(source.sourceMessageId) && Boolean(source.sourceThreadId);
    const keptActions = hasSource
      ? draft.actions
      : draft.actions.filter((action) => action.kind !== "reply");

    if (keptActions.length === 0) {
      ctx.log(
        "info",
        `Source introuvable pour ${message.id} : clarification demandee`
      );
      await sendClarification(
        ctx,
        mail,
        config,
        RESEND_ORIGINAL_QUESTION,
        source,
        message.id
      );
      await markProcessed(message.id);
      return;
    }

    const actions = renumberActions(keptActions);
    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + PROPOSAL_TTL_MS).toISOString();
    const proposal = proposalSchema.parse({
      id: randomUUID(),
      inboundMessageId: message.id,
      summary: draft.summary,
      actions,
      status: "pending",
      createdAt,
      expiresAt,
      processedReplyIds: [],
      results: {},
      ...sourceFields(source),
    });

    await createProposal(proposal);
    await sendRecap(ctx, mail, config, proposal);
    await markProcessed(message.id);
    ctx.log(
      "info",
      `Proposition ${proposal.id} creee pour ${message.id} (${actions.length} action(s))`
    );
    await ctx.activity?.(
      "email_assistant_proposal",
      `Proposition mail preparee (${actions.length} action(s))`
    );
  } catch (error) {
    ctx.log("error", `Traitement du message ${message.id} en echec`, error);
  }
}

export async function processInbound(ctx: ModuleContext): Promise<void> {
  const config = await loadConfig();
  const allowedAddresses = new Set(
    config.allowedAddresses
      .map(normalizeAddress)
      .filter((address): address is string => Boolean(address))
  );
  if (allowedAddresses.size === 0 || !config.ownerAddress.trim()) {
    ctx.log(
      "warn",
      "Assistant mail non configure : adresse proprietaire ou allowlist manquante"
    );
    return;
  }

  const mail = ctx.mail;
  if (!mail) {
    ctx.log("warn", "Boite mail indisponible : traitement entrant ignore");
    return;
  }

  let messages: GmailMessage[];
  try {
    messages = await mail.listMessages(config.gmailQuery, INBOX_PAGE_SIZE);
  } catch (error) {
    ctx.log("error", "Lecture des messages entrants impossible", error);
    return;
  }

  // L'hote rend les messages du plus recent au plus ancien : on traite dans
  // l'ordre chronologique pour garder un fil de propositions coherent.
  const ordered = [...messages].reverse();
  const now = new Date();
  for (const message of ordered) {
    await processMessage(ctx, mail, config, allowedAddresses, message, now);
  }
}
