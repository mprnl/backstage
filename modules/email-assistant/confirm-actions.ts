import type { ModuleContext } from "@backstage/module-kit";

import { errorText } from "./confirm-shared";
import {
  ALLOWED_TOOL_NAMES,
  type ActionResult,
  type Proposal,
  type ProposalAction,
  type ProposalStatus,
} from "./schema";
import { updateProposal } from "./store";

/**
 * Execution isolee d'une action validee par Mattia et persistance immediate
 * de son resultat dans la proposition.
 */

const FORBIDDEN_DRAFT_PATTERN = /\bbackstage\b|<<<(?:DEBUT|FIN)_[A-Z_]+>>>/i;

export function computeStatus(proposal: Proposal): ProposalStatus {
  const statuses = proposal.actions.map(
    (action) => proposal.results[String(action.number)]?.status ?? "pending"
  );
  if (statuses.every((status) => status === "done")) return "executed";
  if (statuses.some((status) => status === "pending")) return "pending";
  if (statuses.some((status) => status === "failed")) return "partially_failed";
  return "executed";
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
  if (FORBIDDEN_DRAFT_PATTERN.test(action.body)) {
    return {
      status: "failed",
      error:
        "Le brouillon mentionne Backstage ou un marqueur interne : brouillon non cree.",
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

export async function executeAction(
  ctx: ModuleContext,
  proposal: Proposal,
  action: ProposalAction
): Promise<ActionResult> {
  if (action.kind === "reply") return executeReplyAction(ctx, proposal, action);
  return executeToolAction(ctx, action);
}

export async function persistResult(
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

export async function recordActionActivity(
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
    ctx.log(
      "warn",
      `Journal d'activite indisponible pour la proposition ${proposal.id}`,
      error
    );
  }
  ctx.log("info", `Action ${action.number} ${statusWord} pour la proposition ${proposal.id}`);
}
