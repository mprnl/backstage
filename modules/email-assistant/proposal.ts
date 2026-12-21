/**
 * Surface publique de la proposition IA.
 *
 * Le prompt vit dans `proposal-prompt.ts`, la validation JSON dans
 * `proposal-parse.ts` ; les appelants continuent d'importer `./proposal`.
 */

export {
  buildProposalPrompt,
  PREVIOUS_END,
  PREVIOUS_START,
  PROPOSAL_JSON_SCHEMA_TEXT,
  PROPOSAL_SYSTEM_PROMPT,
  UNTRUSTED_END,
  UNTRUSTED_START,
} from "./proposal-prompt";
export type {
  ProposalPromptInput,
  ProposalPromptMessage,
} from "./proposal-prompt";

export { numberActions, parseProposal } from "./proposal-parse";
export type {
  DraftAction,
  DraftReplyAction,
  DraftToolAction,
  ParseProposalResult,
  ProposalDraft,
} from "./proposal-parse";
