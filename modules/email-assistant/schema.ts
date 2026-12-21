import { z } from "zod";

/** Adresse d'envoi par defaut du bot Backstage. */
export const DEFAULT_BOT_ADDRESS = "backstage@mprnl.fr";

/** Requete Gmail par defaut : les mails adresses au bot. */
export const DEFAULT_GMAIL_QUERY = `to:${DEFAULT_BOT_ADDRESS}`;

/** Duree de vie d'une proposition avant expiration. */
export const PROPOSAL_TTL_DAYS = 7;
export const PROPOSAL_TTL_MS = PROPOSAL_TTL_DAYS * 24 * 60 * 60 * 1000;

/** Plafond de messages traites memorises, les plus recents en tete. */
export const MAX_PROCESSED_MESSAGE_IDS = 1000;

/** Outils que l'assistant peut proposer d'executer apres confirmation. */
export const ALLOWED_TOOL_NAMES = [
  "reminders.add",
  "calendar.create",
  "photo.add",
  "accreditations.scan",
] as const;

export const toolNameSchema = z.enum(ALLOWED_TOOL_NAMES);
export type ToolName = z.infer<typeof toolNameSchema>;

export const assistantConfigSchema = z.looseObject({
  allowedAddresses: z.array(z.string().trim().min(1)).default([]),
  ownerAddress: z.string().trim().default(""),
  botAddress: z.string().trim().min(1).default(DEFAULT_BOT_ADDRESS),
  gmailQuery: z.string().trim().min(1).default(DEFAULT_GMAIL_QUERY),
  // Watch Gmail Pub/Sub (optionnel) : topic complet projects/<id>/topics/<nom>.
  pubsubTopic: z.string().trim().default(""),
});

export type AssistantConfig = z.infer<typeof assistantConfigSchema>;

export const defaultAssistantConfig: AssistantConfig = {
  allowedAddresses: [],
  ownerAddress: "",
  botAddress: DEFAULT_BOT_ADDRESS,
  gmailQuery: DEFAULT_GMAIL_QUERY,
  pubsubTopic: "",
};

const actionCommon = {
  number: z.number().int().min(1),
  label: z.string().trim().min(1),
};

export const replyActionSchema = z.object({
  ...actionCommon,
  kind: z.literal("reply"),
  body: z.string().trim().min(1),
  targetMessageId: z.string().trim().min(1).optional(),
});

export const toolActionSchema = z.object({
  ...actionCommon,
  kind: z.literal("tool"),
  tool: z.string().trim().min(1),
  input: z.record(z.string(), z.unknown()),
});

export const proposalActionSchema = z.discriminatedUnion("kind", [
  replyActionSchema,
  toolActionSchema,
]);

export type ReplyAction = z.infer<typeof replyActionSchema>;
export type ToolAction = z.infer<typeof toolActionSchema>;
export type ProposalAction = z.infer<typeof proposalActionSchema>;

export const actionStatusSchema = z.enum(["pending", "done", "failed"]);
export type ActionStatus = z.infer<typeof actionStatusSchema>;

export const actionResultSchema = z.object({
  status: actionStatusSchema,
  result: z.string().optional(),
  error: z.string().optional(),
});
export type ActionResult = z.infer<typeof actionResultSchema>;

export const actionResultsSchema = z.record(z.string(), actionResultSchema);
export type ActionResults = z.infer<typeof actionResultsSchema>;

export const proposalStatusSchema = z.enum([
  "pending",
  "awaiting_confirm",
  "executed",
  "partially_failed",
  "cancelled",
  "expired",
  "superseded",
]);
export type ProposalStatus = z.infer<typeof proposalStatusSchema>;

export const proposalSchema = z
  .object({
    id: z.string().min(1),
    inboundMessageId: z.string().min(1),
    backstageThreadId: z.string().min(1).optional(),
    recapMessageId: z.string().min(1).optional(),
    sourceMessageId: z.string().min(1).optional(),
    sourceThreadId: z.string().min(1).optional(),
    sourceSubject: z.string().optional(),
    sourceFrom: z.string().optional(),
    summary: z.string().trim().min(1),
    actions: z.array(proposalActionSchema).min(1),
    status: proposalStatusSchema,
    createdAt: z.string().min(1),
    expiresAt: z.string().min(1),
    processedReplyIds: z.array(z.string().min(1)).default([]),
    results: actionResultsSchema.default({}),
  })
  .superRefine((proposal, ctx) => {
    const seen = new Set<number>();
    for (let index = 0; index < proposal.actions.length; index++) {
      const action = proposal.actions[index];
      if (!action) continue;
      if (action.number !== index + 1) {
        ctx.addIssue({
          code: "custom",
          path: ["actions", index, "number"],
          message: "Les actions doivent etre numerotees de 1 a N dans l'ordre.",
        });
      }
      if (seen.has(action.number)) {
        ctx.addIssue({
          code: "custom",
          path: ["actions", index, "number"],
          message: "Numero d'action en double.",
        });
      }
      seen.add(action.number);
    }
  });

export type Proposal = z.infer<typeof proposalSchema>;

export const lockSchema = z.object({
  owner: z.string().min(1),
  expiresAt: z.string().min(1),
});
export type AssistantLock = z.infer<typeof lockSchema>;

export const gmailWatchSchema = z.object({
  topicName: z.string().min(1),
  historyId: z.string().min(1),
  expiration: z.string().min(1),
});
export type GmailWatchState = z.infer<typeof gmailWatchSchema>;

export const emailAssistantStateSchema = z.looseObject({
  processedMessageIds: z.array(z.string().min(1)).default([]),
  proposals: z.array(proposalSchema).default([]),
  lock: lockSchema.nullable().default(null),
  watch: gmailWatchSchema.nullable().default(null),
});

export type EmailAssistantState = z.infer<typeof emailAssistantStateSchema>;
export type State = EmailAssistantState;

export const emptyAssistantState: EmailAssistantState = {
  processedMessageIds: [],
  proposals: [],
  lock: null,
  watch: null,
};

export const emptyState = emptyAssistantState;

export const activeProposalStatuses: readonly ProposalStatus[] = [
  "pending",
  "awaiting_confirm",
];

export function isActiveProposalStatus(status: ProposalStatus): boolean {
  return activeProposalStatuses.includes(status);
}
