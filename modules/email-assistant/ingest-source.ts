import type {
  GmailMessage,
  ModuleContext,
  ModuleMail,
} from "@backstage/module-kit";

import type { Proposal } from "./schema";
import {
  buildSourceSearchQuery,
  parseForwardedHeaders,
  rankSourceCandidates,
  type ForwardedHeaders,
} from "./source";
import { findPendingProposalByThread, loadState } from "./store";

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

export interface ResolvedSource {
  readonly sourceMessageId?: string;
  readonly sourceThreadId?: string;
  readonly sourceSubject?: string;
  readonly sourceFrom?: string;
}

export interface SourceResolution {
  readonly source: ResolvedSource;
  readonly headers: ForwardedHeaders;
}

/**
 * Retrouve le mail d'origine d'un transfert. Un candidat n'est retenu que s'il
 * depasse `MIN_SOURCE_SCORE` et devance le suivant de `MIN_SOURCE_MARGIN`.
 */
export async function resolveSource(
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
      if (best) {
        const second = ranked[1];
        const clearlyAhead =
          !second || best.score - second.score >= MIN_SOURCE_MARGIN;
        if (best.score >= MIN_SOURCE_SCORE && clearlyAhead) {
          matched = best.candidate;
        }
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

export async function findPreviousProposal(
  message: GmailMessage,
  source: ResolvedSource
): Promise<Proposal | undefined> {
  const byThread = await findPendingProposalByThread(message.threadId);
  if (byThread) return byThread;
  if (!source.sourceMessageId) return undefined;
  const state = await loadState();
  return state.proposals.find(
    (proposal) =>
      (proposal.status === "pending" ||
        proposal.status === "awaiting_confirm") &&
      proposal.sourceMessageId === source.sourceMessageId
  );
}
