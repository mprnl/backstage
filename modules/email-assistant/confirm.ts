import type {
  GmailMessage,
  GmailThread,
  ModuleContext,
} from "@backstage/module-kit";

import { parseCommand, type ParsedCommand } from "./commands";
import {
  formatActionResultMail,
  formatCancellationMail,
  formatClarificationMail,
  formatExpirationMail,
  formatRecapMail,
  type RenderedMail,
} from "./format";
import {
  buildProposalPrompt,
  parseProposal,
  PROPOSAL_SYSTEM_PROMPT,
} from "./proposal";
import {
  ALLOWED_TOOL_NAMES,
  isActiveProposalStatus,
  MAX_PROCESSED_MESSAGE_IDS,
  PROPOSAL_TTL_MS,
  type ActionResult,
  type AssistantConfig,
  type Proposal,
  type ProposalAction,
  type ProposalStatus,
} from "./schema";
import { extractEmailAddress } from "./source";
import {
  loadConfig,
  loadState,
  updateProposal,
} from "./store";

/**
 * Traitement des reponses de Mattia aux recapitulations de l'assistant mail.
 *
 * Le verrou cron est porte par l'appelant : cette fonction suppose qu'un seul
 * passage s'execute a la fois. Pour chaque proposition active, seul le message
 * proprietaire non traite le plus recent fait foi ; les messages plus anciens
 * du meme fil sont marques traites sans etre rejoues. Chaque action executee
 * est persistee immediatement et un message deja traite ne l'est jamais deux
 * fois.
 */

function normalizeAddress(value: string | undefined): string {
  if (!value) return "";
  return extractEmailAddress(value) ?? value.trim().toLowerCase();
}

function mergeProcessedIds(existing: readonly string[], additions: readonly string[]): string[] {
  const merged: string[] = [];
  for (const id of [...additions, ...existing]) {
    if (!id || merged.includes(id)) continue;
    merged.push(id);
  }
  return merged.slice(0, MAX_PROCESSED_MESSAGE_IDS);
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

function isExpired(proposal: Proposal, now: number): boolean {
  const expiresAt = Date.parse(proposal.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

function isOwnerReply(
  message: GmailMessage,
  proposal: Proposal,
  allowed: ReadonlySet<string>,
  botAddress: string
): boolean {
  const sender = normalizeAddress(message.from);
  if (!sender || sender === botAddress || !allowed.has(sender)) return false;
  if (proposal.processedReplyIds.includes(message.id)) return false;
  if (message.id === proposal.recapMessageId) return false;
  if (message.id === proposal.inboundMessageId) return false;
  if (message.id === proposal.sourceMessageId) return false;
  return true;
}

function sortNewestFirst(messages: readonly GmailMessage[]): GmailMessage[] {
  return messages
    .map((message, index) => {
      const time = Date.parse(message.date);
      return { message, index, time: Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY };
    })
    .sort((left, right) => right.time - left.time || left.index - right.index)
    .map((entry) => entry.message);
}

function computeStatus(proposal: Proposal): ProposalStatus {
  const statuses = proposal.actions.map(
    (action) => proposal.results[String(action.number)]?.status ?? "pending"
  );
  if (statuses.every((status) => status === "done")) return "executed";
  if (statuses.some((status) => status === "pending")) return "pending";
  if (statuses.some((status) => status === "failed")) return "partially_failed";
  return "executed";
}

async function sendRenderedReply(
  ctx: ModuleContext,
  config: AssistantConfig,
  replyToMessageId: string,
  mail: RenderedMail,
  proposalId: string
): Promise<string | null> {
  const mailService = ctx.mail;
  if (!mailService) return null;
  try {
    return await mailService.sendReply(replyToMessageId, mail.body, {
      from: config.botAddress,
      signature: false,
    });
  } catch (error) {
    ctx.log("error", `Envoi du mail impossible pour la proposition ${proposalId}`, error);
    return null;
  }
}

async function executeReplyAction(
  ctx: ModuleContext,
  proposal: Proposal,
  action: Extract<ProposalAction, { kind: "reply" }>
): Promise<ActionResult> {
  if (!proposal.sourceMessageId) {
    return {
      status: "failed",
      error: "Message d'origine absent : brouillon de reponse non cree.",
    };
  }
  if (!ctx.mail) {
    return {
      status: "failed",
      error: "Acces mail indisponible : brouillon de reponse non cree.",
    };
  }
  try {
    const draft = await ctx.mail.createReplyDraft({
      messageId: proposal.sourceMessageId,
      body: action.body,
    });
    return { status: "done", result: draft.draftId };
  } catch (error) {
    return {
      status: "failed",
      error: errorText(error, "Creation du brouillon de reponse impossible."),
    };
  }
}

async function executeToolAction(
  ctx: ModuleContext,
  action: Extract<ProposalAction, { kind: "tool" }>
): Promise<ActionResult> {
  if (!(ALLOWED_TOOL_NAMES as readonly string[]).includes(action.tool)) {
    return { status: "failed", error: `Outil non autorise : ${action.tool}` };
  }
  if (!ctx.tools) {
    return { status: "failed", error: "Outils indisponibles : action non executee." };
  }
  try {
    const output = await ctx.tools.run(action.tool, action.input);
    if (output.status === "error") {
      return { status: "failed", error: output.text || "Echec de l'outil." };
    }
    return { status: "done", result: output.text };
  } catch (error) {
    return {
      status: "failed",
      error: errorText(error, "Echec de l'execution de l'outil."),
    };
  }
}

async function executeAction(
  ctx: ModuleContext,
  proposal: Proposal,
  action: ProposalAction
): Promise<ActionResult> {
  if (action.kind === "reply") return executeReplyAction(ctx, proposal, action);
  return executeToolAction(ctx, action);
}

async function persistResult(
  proposal: Proposal,
  actionNumber: number,
  result: ActionResult
): Promise<Proposal> {
  const key = String(actionNumber);
  const updated = await updateProposal(proposal.id, (stored) => {
    stored.results = { ...stored.results, [key]: result };
    return stored;
  });
  if (updated) return updated;
  return { ...proposal, results: { ...proposal.results, [key]: result } };
}

async function recordActionActivity(
  ctx: ModuleContext,
  proposal: Proposal,
  action: ProposalAction,
  result: ActionResult
): Promise<void> {
  const label = action.kind === "tool" ? action.tool : "reply";
  const statusWord = result.status === "done" ? "reussie" : "echouee";
  const message = `Action ${action.number} ${statusWord} : ${action.label}`;
  const detail = `proposition ${proposal.id}, action ${action.number} (${label})`;
  try {
    await ctx.activity?.("email_assistant_action", message, detail);
  } catch (error) {
    ctx.log("warn", `Journal d'activite indisponible pour la proposition ${proposal.id}`, error);
  }
  ctx.log("info", `Action ${action.number} ${statusWord} pour la proposition ${proposal.id}`);
}

function clarificationFor(
  proposal: Proposal,
  question: string
): RenderedMail {
  return formatClarificationMail({
    question,
    sourceSubject: proposal.sourceSubject,
    sourceFrom: proposal.sourceFrom,
  });
}

async function cancelProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage
): Promise<void> {
  await updateProposal(proposal.id, (stored) => {
    stored.status = "cancelled";
    return stored;
  });
  await sendRenderedReply(ctx, config, message.id, formatCancellationMail(proposal), proposal.id);
  ctx.log("info", `Proposition ${proposal.id} annulee`);
}

async function handleValidation(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage,
  command: Extract<ParsedCommand, { kind: "validate" | "confirm" }>
): Promise<void> {
  if (command.kind === "validate" && proposal.status === "awaiting_confirm") {
    const clarification = clarificationFor(
      proposal,
      "Cette proposition attend une confirmation explicite. Repondez « confirme » pour lancer les actions."
    );
    await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
    ctx.log("info", `Validation refusee : confirmation explicite attendue pour ${proposal.id}`);
    return;
  }

  const requestedIds = command.actionIds;
  if (requestedIds && requestedIds.length > 0) {
    const known = new Set(proposal.actions.map((action) => action.number));
    const unknown = requestedIds.filter((id) => !known.has(id));
    if (unknown.length > 0) {
      const available = proposal.actions.map((action) => action.number).join(", ");
      const clarification = clarificationFor(
        proposal,
        `Action(s) inconnue(s) : ${unknown.join(", ")}. Actions disponibles : ${available}. Aucune action n'a ete executee.`
      );
      await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
      ctx.log("info", `Numero d'action inconnu pour la proposition ${proposal.id}`);
      return;
    }
  }

  const targetNumbers = requestedIds && requestedIds.length > 0 ? new Set(requestedIds) : null;
  const targets = proposal.actions.filter(
    (action) => !targetNumbers || targetNumbers.has(action.number)
  );

  let current = proposal;
  const executed: Array<{ action: ProposalAction; result: ActionResult }> = [];

  for (const action of targets) {
    const existing = current.results[String(action.number)];
    if (existing && (existing.status === "done" || existing.status === "failed")) {
      continue;
    }
    const result = await executeAction(ctx, current, action);
    current = await persistResult(current, action.number, result);
    executed.push({ action, result });
    await recordActionActivity(ctx, current, action, result);
  }

  const nextStatus = computeStatus(current);
  if (nextStatus !== current.status) {
    const updated = await updateProposal(current.id, (stored) => {
      stored.status = nextStatus;
      return stored;
    });
    current = updated ?? { ...current, status: nextStatus };
  }

  for (const { action, result } of executed) {
    const confirmation = formatActionResultMail(current, action, result);
    await sendRenderedReply(ctx, config, message.id, confirmation, current.id);
  }

  if (executed.length > 0) {
    ctx.log(
      "info",
      `Proposition ${current.id} : ${executed.length} action(s) traitee(s), statut ${current.status}`
    );
  }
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

async function reviseProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage,
  instruction: string
): Promise<void> {
  if (!ctx.ai) {
    ctx.log("error", `IA indisponible : revision impossible pour la proposition ${proposal.id}`);
    const clarification = clarificationFor(
      proposal,
      "L'IA n'est pas disponible pour reviser la proposition. Aucune action n'a ete lancee."
    );
    await sendRenderedReply(ctx, config, message.id, clarification, proposal.id);
    return;
  }

  const original = await getOriginalMessage(ctx, proposal.inboundMessageId);
  const prompt = buildProposalPrompt({
    message: original
      ? {
          from: original.from,
          subject: original.subject,
          date: original.date,
          body: original.body,
        }
      : {
          from: proposal.sourceFrom,
          subject: proposal.sourceSubject,
          body: "",
        },
    instruction,
    previousProposal: {
      id: proposal.id,
      summary: proposal.summary,
      actions: proposal.actions,
      status: proposal.status,
    },
    now: new Date(),
    ownerAddress: config.ownerAddress,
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

  const parsed = parseProposal(raw);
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

async function handleIncoming(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  message: GmailMessage,
  handledIds: readonly string[]
): Promise<void> {
  const command = parseCommand(message.body);
  try {
    switch (command.kind) {
      case "empty":
        ctx.log("info", `Reponse sans commande pour la proposition ${proposal.id}, ignoree`);
        return;
      case "cancel":
        await cancelProposal(ctx, config, proposal, message);
        return;
      case "validate":
      case "confirm":
        await handleValidation(ctx, config, proposal, message, command);
        return;
      case "revise":
        await reviseProposal(ctx, config, proposal, message, command.text);
        return;
    }
  } finally {
    await updateProposal(proposal.id, (stored) => {
      stored.processedReplyIds = mergeProcessedIds(stored.processedReplyIds, handledIds);
      return stored;
    });
  }
}

async function processProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  proposal: Proposal,
  allowed: ReadonlySet<string>,
  botAddress: string
): Promise<void> {
  const threadId = proposal.backstageThreadId;
  const mailService = ctx.mail;
  if (!threadId || !mailService) return;

  let thread: GmailThread | null;
  try {
    thread = await mailService.getThread(threadId);
  } catch (error) {
    ctx.log("warn", `Lecture du fil impossible pour la proposition ${proposal.id}`, error);
    return;
  }
  if (!thread) return;

  const ownerMessages = thread.messages.filter((message) =>
    isOwnerReply(message, proposal, allowed, botAddress)
  );
  if (ownerMessages.length === 0) return;

  const ordered = sortNewestFirst(ownerMessages);
  const newest = ordered[0];
  if (!newest) return;
  const handledIds = ordered.map((message) => message.id);

  if (isExpired(proposal, Date.now())) {
    await updateProposal(proposal.id, (stored) => {
      stored.status = "expired";
      stored.processedReplyIds = mergeProcessedIds(stored.processedReplyIds, handledIds);
      return stored;
    });
    await sendRenderedReply(ctx, config, newest.id, formatExpirationMail(proposal), proposal.id);
    ctx.log("info", `Proposition ${proposal.id} expiree, aucune action executee`);
    return;
  }

  try {
    await handleIncoming(ctx, config, proposal, newest, handledIds);
  } catch (error) {
    ctx.log("error", `Traitement de la reponse impossible pour la proposition ${proposal.id}`, error);
  }
}

/**
 * Passe les fils des propositions actives a la recherche de reponses du
 * proprietaire et execute les commandes reconnues. Rend la main sans lever en
 * cas d'erreur d'un fil ou d'une action.
 */
export async function processConfirmations(ctx: ModuleContext): Promise<void> {
  const config = await loadConfig();
  if (config.allowedAddresses.length === 0 || !config.ownerAddress.trim()) {
    ctx.log("warn", "Configuration incomplete (allowedAddresses ou ownerAddress) : confirmations ignorees");
    return;
  }
  if (!ctx.mail) {
    ctx.log("warn", "Acces mail indisponible : confirmations ignorees");
    return;
  }

  const allowed = new Set(
    config.allowedAddresses
      .map((address) => normalizeAddress(address))
      .filter((address) => address.length > 0)
  );
  const botAddress = normalizeAddress(config.botAddress);
  const state = await loadState();
  const active = state.proposals.filter(
    (proposal) => isActiveProposalStatus(proposal.status) && Boolean(proposal.backstageThreadId)
  );

  for (const proposal of active) {
    await processProposal(ctx, config, proposal, allowed, botAddress);
  }
}
