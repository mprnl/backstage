import type {
  GmailMessage,
  GmailThread,
  ModuleContext,
} from "@backstage/module-kit";

import { parseCommand, type ParsedCommand } from "./commands";
import {
  computeStatus,
  executeAction,
  persistResult,
  recordActionActivity,
} from "./confirm-actions";
import { reviseProposal } from "./confirm-revise";
import {
  clarificationFor,
  isExpired,
  isOwnerReply,
  mergeProcessedIds,
  normalizeAddress,
  sendRenderedReply,
  sortNewestFirst,
} from "./confirm-shared";
import {
  formatActionResultMail,
  formatCancellationMail,
  formatExpirationMail,
} from "./format";
import {
  isActiveProposalStatus,
  type ActionResult,
  type AssistantConfig,
  type Proposal,
  type ProposalAction,
} from "./schema";
import { loadConfig, loadState, updateProposal } from "./store";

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
  botAddress: string | undefined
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
    ctx.log(
      "error",
      `Traitement de la reponse impossible pour la proposition ${proposal.id}`,
      error
    );
  }
}

function buildAllowedAddresses(
  config: AssistantConfig,
  botAddress: string | undefined
): Set<string> {
  const allowed = new Set<string>();
  for (const address of config.allowedAddresses) {
    const normalized = normalizeAddress(address);
    if (normalized) allowed.add(normalized);
  }
  const owner = normalizeAddress(config.ownerAddress);
  if (owner && owner !== botAddress) allowed.add(owner);
  return allowed;
}

/**
 * Passe les fils des propositions actives a la recherche de reponses du
 * proprietaire et execute les commandes reconnues. Rend la main sans lever en
 * cas d'erreur d'un fil ou d'une action.
 */
export async function processConfirmations(ctx: ModuleContext): Promise<void> {
  const config = await loadConfig();
  if (config.allowedAddresses.length === 0 || !config.ownerAddress.trim()) {
    ctx.log(
      "warn",
      "Configuration incomplete (allowedAddresses ou ownerAddress) : confirmations ignorees"
    );
    return;
  }
  if (!ctx.mail) {
    ctx.log("warn", "Acces mail indisponible : confirmations ignorees");
    return;
  }

  const botAddress = normalizeAddress(config.botAddress);
  const allowed = buildAllowedAddresses(config, botAddress);
  const state = await loadState();
  const active = state.proposals.filter(
    (proposal) => isActiveProposalStatus(proposal.status) && Boolean(proposal.backstageThreadId)
  );

  for (const proposal of active) {
    await processProposal(ctx, config, proposal, allowed, botAddress);
  }
}
