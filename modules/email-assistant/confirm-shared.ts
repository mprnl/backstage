import type {
  GmailMessage,
  ModuleContext,
} from "@backstage/module-kit";

import {
  formatClarificationMail,
  type RenderedMail,
} from "./format";
import {
  MAX_PROCESSED_MESSAGE_IDS,
  type AssistantConfig,
  type Proposal,
} from "./schema";
import { extractEmailAddress } from "./source";

export function normalizeAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const extracted = extractEmailAddress(value);
  if (extracted) return extracted;
  const trimmed = value.trim().toLowerCase();
  return trimmed || undefined;
}

export function mergeProcessedIds(
  existing: readonly string[],
  additions: readonly string[]
): string[] {
  const merged: string[] = [];
  for (const id of [...additions, ...existing]) {
    if (!id || merged.includes(id)) continue;
    merged.push(id);
  }
  return merged.slice(0, MAX_PROCESSED_MESSAGE_IDS);
}

export function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return fallback;
}

export function isExpired(proposal: Proposal, now: number): boolean {
  const expiresAt = Date.parse(proposal.expiresAt);
  return !Number.isFinite(expiresAt) || expiresAt <= now;
}

export function isOwnerReply(
  message: GmailMessage,
  proposal: Proposal,
  allowed: ReadonlySet<string>,
  botAddress: string | undefined
): boolean {
  const sender = normalizeAddress(message.from);
  if (!sender || (botAddress !== undefined && sender === botAddress)) return false;
  if (!allowed.has(sender)) return false;
  if (proposal.processedReplyIds.includes(message.id)) return false;
  if (message.id === proposal.recapMessageId) return false;
  if (message.id === proposal.inboundMessageId) return false;
  if (message.id === proposal.sourceMessageId) return false;
  return true;
}

export function sortNewestFirst(messages: readonly GmailMessage[]): GmailMessage[] {
  return messages
    .map((message, index) => {
      const time = Date.parse(message.date);
      return {
        message,
        index,
        time: Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY,
      };
    })
    .sort((left, right) => right.time - left.time || left.index - right.index)
    .map((entry) => entry.message);
}

export async function sendRenderedReply(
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

export function clarificationFor(
  proposal: Proposal,
  question: string
): RenderedMail {
  return formatClarificationMail({
    question,
    ...(proposal.sourceSubject ? { sourceSubject: proposal.sourceSubject } : {}),
    ...(proposal.sourceFrom ? { sourceFrom: proposal.sourceFrom } : {}),
  });
}
