import type {
  GmailMessage,
  ModuleContext,
} from "@backstage/module-kit";

import { requestAgentProposal } from "./agent-proposal";
import { loadCalendarContext } from "./calendar-context";
import type { SourceResolution } from "./ingest-source";
import {
  buildProposalPrompt,
  parseProposal,
  PROPOSAL_SYSTEM_PROMPT,
  type ProposalDraft,
} from "./proposal";
import type { AssistantConfig, Proposal } from "./schema";

/** Marge de sortie IA pour une proposition JSON (defaut du kit : 2 000). */
const AI_MAX_CHARS = 8000;

export type AiOutcome =
  | { readonly ok: true; readonly draft: ProposalDraft }
  | { readonly ok: false; readonly error: string };

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function requestProposal(
  ctx: ModuleContext,
  config: AssistantConfig,
  message: GmailMessage,
  resolution: SourceResolution,
  instruction: string,
  previous: Proposal | undefined,
  now: Date
): Promise<AiOutcome> {
  const { source, headers } = resolution;
  if (ctx.agent) {
    return requestAgentProposal(ctx, {
      message: {
        from: source.sourceFrom ?? message.from,
        subject: source.sourceSubject ?? message.subject,
        date: headers.date ?? message.date,
        body: message.body,
      },
      ...(instruction ? { instruction } : {}),
      ...(source.sourceMessageId ? { sourceMessageId: source.sourceMessageId } : {}),
      ownerAddress: config.ownerAddress,
      now,
      ...(previous
        ? {
            previous: {
              id: previous.id,
              summary: previous.summary,
              actions: previous.actions,
              status: previous.status,
            },
          }
        : {}),
    });
  }

  const ai = ctx.ai;
  if (!ai) {
    return { ok: false, error: "Fournisseur IA absent" };
  }
  const calendar = await loadCalendarContext(ctx, now);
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
    ...(calendar ? { calendar } : {}),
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
