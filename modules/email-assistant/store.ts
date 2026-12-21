import { jsonStore } from "@backstage/module-kit/json-store";

import {
  assistantConfigSchema,
  defaultAssistantConfig,
  emailAssistantStateSchema,
  emptyState,
  MAX_PROCESSED_MESSAGE_IDS,
  type AssistantConfig,
  type EmailAssistantState,
  type Proposal,
} from "./schema";

const MODULE_ID = "email-assistant";

const configStore = jsonStore({
  moduleId: MODULE_ID,
  file: "config.json",
  schema: assistantConfigSchema,
  fallback: defaultAssistantConfig,
});

const stateStore = jsonStore({
  moduleId: MODULE_ID,
  file: "state.json",
  schema: emailAssistantStateSchema,
  fallback: emptyState,
});

function requireId(value: string, label: string): void {
  if (!value || typeof value !== "string") {
    throw new Error(`${label} requis`);
  }
}

function isPendingStatus(status: Proposal["status"]): boolean {
  return status === "pending" || status === "awaiting_confirm";
}

export async function loadConfig(): Promise<AssistantConfig> {
  return configStore.read();
}

export async function saveConfig(config: AssistantConfig): Promise<void> {
  await configStore.write(config);
}

export async function loadState(): Promise<EmailAssistantState> {
  return stateStore.read();
}

export async function mutateState(
  mutator: (state: EmailAssistantState) => EmailAssistantState | null | void
): Promise<EmailAssistantState | null> {
  return stateStore.mutate(mutator);
}

export async function isProcessed(messageId: string): Promise<boolean> {
  requireId(messageId, "Identifiant de message");
  const state = await stateStore.read();
  return state.processedMessageIds.includes(messageId);
}

export async function markProcessed(messageId: string): Promise<void> {
  requireId(messageId, "Identifiant de message");
  await stateStore.mutate((state) => {
    const rest = state.processedMessageIds.filter((id) => id !== messageId);
    const nextIds = [messageId, ...rest].slice(0, MAX_PROCESSED_MESSAGE_IDS);
    const unchanged =
      nextIds.length === state.processedMessageIds.length &&
      nextIds.every((id, index) => id === state.processedMessageIds[index]);
    if (unchanged) return null;
    state.processedMessageIds = nextIds;
    return state;
  });
}

export async function pruneProcessed(): Promise<void> {
  await stateStore.mutate((state) => {
    if (state.processedMessageIds.length <= MAX_PROCESSED_MESSAGE_IDS) return null;
    state.processedMessageIds = state.processedMessageIds.slice(
      0,
      MAX_PROCESSED_MESSAGE_IDS
    );
    return state;
  });
}

export async function createProposal(proposal: Proposal): Promise<Proposal> {
  let created: Proposal | null = null;
  await stateStore.mutate((state) => {
    if (state.proposals.some((entry) => entry.id === proposal.id)) {
      throw new Error(`Proposition deja existante : ${proposal.id}`);
    }
    state.proposals.unshift(proposal);
    created = proposal;
    return state;
  });
  if (!created) {
    throw new Error("Creation de proposition refusee");
  }
  return created;
}

export async function getProposal(id: string): Promise<Proposal | undefined> {
  requireId(id, "Identifiant de proposition");
  const state = await stateStore.read();
  return state.proposals.find((proposal) => proposal.id === id);
}

export async function findPendingProposalByThread(
  threadId: string
): Promise<Proposal | undefined> {
  requireId(threadId, "Identifiant de fil");
  const state = await stateStore.read();
  return state.proposals.find(
    (proposal) =>
      proposal.backstageThreadId === threadId && isPendingStatus(proposal.status)
  );
}

export async function findProposalByInboundMessage(
  messageId: string
): Promise<Proposal | undefined> {
  requireId(messageId, "Identifiant de message");
  const state = await stateStore.read();
  return state.proposals.find(
    (proposal) => proposal.inboundMessageId === messageId
  );
}

export async function listPendingProposals(
  now: Date | number = Date.now()
): Promise<Proposal[]> {
  const nowMs = typeof now === "number" ? now : now.getTime();
  const state = await stateStore.read();
  return state.proposals.filter((proposal) => {
    if (!isPendingStatus(proposal.status)) return false;
    const expiresAt = Date.parse(proposal.expiresAt);
    return Number.isFinite(expiresAt) && expiresAt > nowMs;
  });
}

export async function updateProposal(
  id: string,
  mutator: (proposal: Proposal) => Proposal | null | void
): Promise<Proposal | null> {
  requireId(id, "Identifiant de proposition");
  let updated: Proposal | null = null;
  await stateStore.mutate((state) => {
    const index = state.proposals.findIndex((proposal) => proposal.id === id);
    if (index < 0) return null;
    const current = state.proposals[index];
    if (!current) return null;
    const result = mutator(current);
    if (result === null) return null;
    const next = result ?? current;
    if (next.id !== id) {
      throw new Error("L'identifiant d'une proposition ne peut pas changer");
    }
    state.proposals[index] = next;
    updated = next;
    return state;
  });
  return updated;
}

export async function tryAcquireLock(
  owner: string,
  ttlMs: number,
  now: number = Date.now()
): Promise<boolean> {
  requireId(owner, "Proprietaire du verrou");
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error("Duree de verrou invalide");
  }
  let acquired = false;
  await stateStore.mutate((state) => {
    if (state.lock) {
      const expiresAt = Date.parse(state.lock.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt > now) return null;
    }
    state.lock = { owner, expiresAt: new Date(now + ttlMs).toISOString() };
    acquired = true;
    return state;
  });
  return acquired;
}

export async function releaseLock(owner: string): Promise<boolean> {
  requireId(owner, "Proprietaire du verrou");
  let released = false;
  await stateStore.mutate((state) => {
    if (!state.lock || state.lock.owner !== owner) return null;
    state.lock = null;
    released = true;
    return state;
  });
  return released;
}
