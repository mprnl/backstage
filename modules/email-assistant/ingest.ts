import { randomUUID } from "node:crypto";

import type { GmailMessage, ModuleContext, ModuleMail } from "@backstage/module-kit";

import { extractNewReplyText } from "./commands";
import { formatClarificationMail, formatRecapMail } from "./format";
import {
  buildProposalPrompt,
  parseProposal,
  PROPOSAL_SYSTEM_PROMPT,
  type ProposalDraft,
} from "./proposal";
import {
  PROPOSAL_TTL_MS,
  proposalSchema,
  type AssistantConfig,
  type Proposal,
  type ProposalAction,
} from "./schema";
import {
  buildSourceSearchQuery,
  extractEmailAddress,
  parseForwardedHeaders,
  rankSourceCandidates,
  type ForwardedHeaders,
} from "./source";
import {
  createProposal,
  findPendingProposalByThread,
  findProposalByInboundMessage,
  isProcessed,
  loadConfig,
  loadState,
  markProcessed,
  updateProposal,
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
/** Nombre de candidats examines pour retrouver le mail d'origine. */
const SOURCE_PAGE_SIZE = 5;
/**
 * Seuil de confiance pour retenir un mail d'origine.
 *
 * Le score maximal vaut 120 (sujet 60, expediteur 35, date 25). Un sujet exact
 * seul (60) ou un expediteur et une date proches (35 + 25) suffisent ; un
 * simple sujet partiel ou une date proche ne suffisent pas. Le meilleur
 * candidat doit en outre devancer le second d'au moins 10 points : une egalite
 * ou un ecart faible reste une ambiguite, donc aucune source n'est retenue.
 */
const MIN_SOURCE_SCORE = 50;
const MIN_SOURCE_MARGIN = 10;
/** Marge de sortie IA pour une proposition JSON (defaut du kit : 2 000). */
const AI_MAX_CHARS = 8000;

const RESEND_ORIGINAL_QUESTION =
  "Pouvez-vous renvoyer le mail d'origine (ou preciser votre demande) pour que je puisse preparer les bonnes actions ?";
const UNREADABLE_PROPOSAL_QUESTION =
  "Je n'ai pas reussi a analyser ce mail de facon fiable. Pouvez-vous renvoyer le mail d'origine ou preciser votre demande ?";

interface ResolvedSource {
  readonly sourceMessageId?: string;
  readonly sourceThreadId?: string;
  readonly sourceSubject?: string;
  readonly sourceFrom?: string;
}

interface SourceResolution {
  readonly source: ResolvedSource;
  readonly headers: ForwardedHeaders;
}

type AiOutcome =
  | { readonly ok: true; readonly draft: ProposalDraft }
  | { readonly ok: false; readonly error: string };

function normalizeAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const extracted = extractEmailAddress(value);
  if (extracted) return extracted;
  const trimmed = value.trim().toLowerCase();
  return trimmed || undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

/**
 * Retrouve le mail d'origine d'un transfert. Un candidat n'est retenu que s'il
 * depasse `MIN_SOURCE_SCORE` et devance le suivant de `MIN_SOURCE_MARGIN`.
 */
async function resolveSource(
  ctx: ModuleContext,
  mail: ModuleMail,
  message: GmailMessage
): Promise<SourceResolution> {
  const headers = parseForwardedHeaders(message.body);
  const query = buildSourceSearchQuery(headers).trim();
  let matched: GmailMessage | undefined;

  if (query) {
    try {
      const candidates = await mail.listMessages(query, SOURCE_PAGE_SIZE);
      const ranked = rankSourceCandidates(candidates, headers);
      const best = ranked[0];
      const second = ranked[1];
      const clearlyAhead = !second || best.score - second.score >= MIN_SOURCE_MARGIN;
      if (best && best.score >= MIN_SOURCE_SCORE && clearlyAhead) {
        matched = best.candidate;
      }
    } catch (error) {
      ctx.log(
        "warn",
        `Recherche du mail d'origine impossible pour ${message.id}`,
        error
      );
    }
  }

  const sourceSubject = headers.subject ?? matched?.subject;
  const sourceFrom = headers.from ?? matched?.from;
  const source: ResolvedSource = {
    ...(matched
      ? { sourceMessageId: matched.id, sourceThreadId: matched.threadId }
      : {}),
    ...(sourceSubject ? { sourceSubject } : {}),
    ...(sourceFrom ? { sourceFrom } : {}),
  };
  return { source, headers };
}

async function findPreviousProposal(
  message: GmailMessage,
  source: ResolvedSource
): Promise<Proposal | undefined> {
  const byThread = await findPendingProposalByThread(message.threadId);
  if (byThread) return byThread;
  if (!source.sourceMessageId) return undefined;
  const state = await loadState();
  return state.proposals.find(
    (proposal) =>
      (proposal.status === "pending" || proposal.status === "awaiting_confirm") &&
      proposal.sourceMessageId === source.sourceMessageId
  );
}

async function requestProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  message: GmailMessage,
  resolution: SourceResolution,
  instruction: string,
  previous: Proposal | undefined,
  now: Date
): Promise<AiOutcome> {
  const ai = ctx.ai;
  if (!ai) {
    return { ok: false, error: "Fournisseur IA absent" };
  }

  const { source, headers } = resolution;
  const prompt = buildProposalPrompt({
    message: {
      from: source.sourceFrom ?? message.from,
      subject: source.sourceSubject ?? message.subject,
      date: headers.date ?? message.date,
      body: message.body,
    },
    ...(instruction ? { instruction } : {}),
    ...(previous
      ? {
          previousProposal: {
            id: previous.id,
            summary: previous.summary,
            actions: previous.actions,
            status: previous.status,
          },
        }
      : {}),
    now,
    ownerAddress: config.ownerAddress,
  });

  let raw: string;
  try {
    if (ai.json) {
      raw = await ai.json({
        system: PROPOSAL_SYSTEM_PROMPT,
        prompt,
        maxChars: AI_MAX_CHARS,
      });
    } else {
      raw = await ai.complete({
        system: PROPOSAL_SYSTEM_PROMPT,
        prompt,
        maxChars: AI_MAX_CHARS,
      });
    }
  } catch (error) {
    return { ok: false, error: `Appel IA en echec : ${describeError(error)}` };
  }
  return parseProposal(raw);
}

async function sendClarification(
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
async function sendRecap(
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
    const { source, headers } = resolution;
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
