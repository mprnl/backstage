import { z } from "zod";

import {
  toolNameSchema,
  type ProposalAction,
  type ReplyAction,
  type ToolAction,
  type ToolName,
} from "./schema";

/**
 * Validation de la proposition JSON renvoyee par le modele.
 *
 * Le modele ne fait que proposer : aucune action n'est executee ici et une
 * reponse (kind reply) reste un brouillon, jamais un envoi direct.
 */

export interface DraftReplyAction {
  readonly kind: "reply";
  readonly label: string;
  readonly body: string;
  readonly targetMessageId?: string;
}

export interface DraftToolAction {
  readonly kind: "tool";
  readonly label: string;
  readonly tool: string;
  readonly input: Record<string, unknown>;
}

export type DraftAction = DraftReplyAction | DraftToolAction;

export interface ProposalDraft {
  readonly summary: string;
  readonly question?: string;
  readonly actions: ProposalAction[];
}

export type ParseProposalResult =
  | { readonly ok: true; readonly draft: ProposalDraft }
  | { readonly ok: false; readonly error: string };

const TOOL_INPUT_SCHEMAS: Record<ToolName, z.ZodType> = {
  "reminders.add": z
    .object({
      title: z.string().trim().min(1),
      due_at: z.string().trim().min(1),
      notes: z.string().trim().optional(),
      recurrence: z.enum(["daily", "weekly", "monthly"]).optional(),
    })
    .strict(),
  "calendar.create": z
    .object({
      title: z.string().trim().min(1),
      start_time: z.string().trim().min(1),
      end_time: z.string().trim().min(1),
      location: z.string().trim().optional(),
      color_id: z.string().trim().optional(),
    })
    .strict(),
  "photo.add": z
    .object({
      title: z.string().trim().min(1),
      date: z.string().trim().min(1),
      client: z.string().trim().min(1),
      notes: z.string().trim().optional(),
      status: z
        .enum([
          "upcoming",
          "done",
          "on_pc",
          "sorted",
          "edited",
          "exported",
          "sent",
        ])
        .optional(),
    })
    .strict(),
  "accreditations.scan": z.object({}).strict(),
};

export function numberActions(actions: readonly DraftAction[]): ProposalAction[] {
  return actions.map((action, index): ProposalAction => {
    const number = index + 1;
    if (action.kind === "reply") {
      const reply: ReplyAction = {
        number,
        kind: "reply",
        label: action.label,
        body: action.body,
        ...(action.targetMessageId ? { targetMessageId: action.targetMessageId } : {}),
      };
      return reply;
    }
    const tool: ToolAction = {
      number,
      kind: "tool",
      label: action.label,
      tool: action.tool,
      input: action.input,
    };
    return tool;
  });
}

const rawReplyActionSchema = z.object({
  kind: z.literal("reply"),
  label: z.string().trim().min(1, "Libelle d'action requis"),
  body: z.string().trim().min(1, "Corps de reponse requis"),
});

const rawToolActionSchema = z.object({
  kind: z.literal("tool"),
  label: z.string().trim().min(1, "Libelle d'action requis"),
  tool: z.string().trim().min(1, "Outil requis"),
  input: z.record(z.string(), z.unknown()).default({}),
});

const rawActionSchema = z.union([rawReplyActionSchema, rawToolActionSchema], {
  error: "Action invalide : kind doit etre reply ou tool",
});

const rawProposalSchema = z.object({
  summary: z.string().trim().min(1, "Resume requis"),
  question: z.string().trim().nullable().optional(),
  actions: z.array(rawActionSchema).default([]),
});

function extractJson(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced?.[1]) return fenced[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

function describeError(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join(".") || "(racine)";
      return `${path} : ${issue.message}`;
    })
    .join("; ");
}

/**
 * Valide la sortie brute du modele. Refuse le JSON invalide, les actions vides,
 * un outil inconnu, des arguments hors schema et une reponse sans corps.
 */
export function parseProposal(raw: string): ParseProposalResult {
  if (!raw || !raw.trim()) {
    return { ok: false, error: "Reponse IA vide" };
  }

  let json: unknown;
  try {
    json = JSON.parse(extractJson(raw));
  } catch {
    return { ok: false, error: "Reponse IA illisible : JSON invalide" };
  }

  const parsed = rawProposalSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, error: `Proposition invalide : ${describeError(parsed.error)}` };
  }

  const { summary, actions: rawActions } = parsed.data;
  const question = parsed.data.question?.trim() ?? "";

  if (rawActions.length === 0) {
    if (!question) {
      return {
        ok: false,
        error: "Action vide : propose au moins une action ou une question de precision",
      };
    }
    return { ok: true, draft: { summary, question, actions: [] } };
  }

  if (question) {
    return {
      ok: false,
      error: "Une proposition avec actions ne doit pas contenir de question",
    };
  }

  const draftActions: DraftAction[] = [];
  for (let index = 0; index < rawActions.length; index++) {
    const action = rawActions[index];
    if (!action) continue;
    if (action.kind === "reply") {
      draftActions.push({
        kind: "reply",
        label: action.label,
        body: action.body,
      });
      continue;
    }

    const toolName = toolNameSchema.safeParse(action.tool);
    if (!toolName.success) {
      return {
        ok: false,
        error: `Outil inconnu : ${action.tool} (autorises : ${toolNameSchema.options.join(", ")})`,
      };
    }
    const inputSchema = TOOL_INPUT_SCHEMAS[toolName.data];
    const inputParsed = inputSchema.safeParse(action.input);
    if (!inputParsed.success) {
      return {
        ok: false,
        error: `Arguments invalides pour ${toolName.data} : ${describeError(inputParsed.error)}`,
      };
    }
    draftActions.push({
      kind: "tool",
      label: action.label,
      tool: toolName.data,
      input: inputParsed.data as Record<string, unknown>,
    });
  }

  return {
    ok: true,
    draft: { summary, actions: numberActions(draftActions) },
  };
}
