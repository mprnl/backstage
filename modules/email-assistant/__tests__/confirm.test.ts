import { describe, expect, it, vi } from "vitest";
import { withTempDataDir } from "@backstage/module-kit/testing";
import type {
  GmailMessage,
  GmailThread,
  ModuleAi,
  ModuleContext,
  ModuleMail,
} from "@backstage/module-kit";

import { processConfirmations } from "../confirm";
import {
  PROPOSAL_TTL_MS,
  type AssistantConfig,
  type Proposal,
  type ProposalAction,
  type ToolName,
} from "../schema";
import { createProposal, getProposal, saveConfig } from "../store";

const OWNER = "mattia@mprnl.fr";
const BOT = "backstage@mprnl.fr";
const THREAD_ID = "t1";

const defaultConfig: AssistantConfig = {
  allowedAddresses: [OWNER],
  ownerAddress: OWNER,
  botAddress: BOT,
  gmailQuery: `to:${BOT}`,
  pubsubTopic: "",
};

function makeMessage(
  overrides: Partial<GmailMessage> & { id: string; body: string }
): GmailMessage {
  return {
    threadId: THREAD_ID,
    from: OWNER,
    subject: "Re: [Backstage] Proposition",
    date: "2026-12-21T11:00:00.000Z",
    snippet: "",
    unread: true,
    ...overrides,
  };
}

function threadOf(...messages: GmailMessage[]): GmailThread {
  return { id: THREAD_ID, messages };
}

function toolAction(
  number: number,
  tool: ToolName = "accreditations.scan",
  input: Record<string, unknown> = {}
): ProposalAction {
  return {
    number,
    kind: "tool",
    label: `Outil ${number}`,
    tool,
    input,
  };
}

function replyAction(number: number, body = "Bonjour"): ProposalAction {
  return {
    number,
    kind: "reply",
    label: `Repondre ${number}`,
    body,
  };
}

function makeProposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "p1",
    inboundMessageId: "inbound-1",
    backstageThreadId: THREAD_ID,
    recapMessageId: "recap-1",
    sourceMessageId: "source-1",
    sourceSubject: "Demande de concert",
    sourceFrom: "Tiers <tiers@example.fr>",
    summary: "Proposition initiale",
    actions: [toolAction(1)],
    status: "pending",
    createdAt: "2026-12-21T10:00:00.000Z",
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    processedReplyIds: [],
    results: {},
    ...overrides,
  };
}

interface HarnessOptions {
  config?: AssistantConfig;
  proposals?: Proposal[];
  thread?: GmailThread | null;
  messages?: GmailMessage[];
  toolRun?: (
    name: string,
    input: unknown
  ) => Promise<{ status: "ok" | "error" | "empty"; text: string }>;
  aiJson?: (input: { system: string; prompt: string }) => Promise<string>;
  aiComplete?: (input: { system?: string; prompt: string }) => Promise<string>;
  noAi?: boolean;
  noJson?: boolean;
}

async function setup(options: HarnessOptions = {}) {
  await saveConfig(options.config ?? defaultConfig);
  for (const proposal of options.proposals ?? []) {
    await createProposal(proposal);
  }

  let currentThread = options.thread ?? null;
  const messagesById = new Map<string, GmailMessage>();
  for (const message of options.messages ?? []) {
    messagesById.set(message.id, message);
  }
  for (const message of currentThread?.messages ?? []) {
    messagesById.set(message.id, message);
  }

  const sendReply = vi.fn(
    async (
      _messageId: string,
      _body: string,
      _options?: { from?: string; signature?: boolean }
    ) => `sent-${sendReply.mock.calls.length}`
  );
  const send = vi.fn(async () => "sent-new");
  const createReplyDraft = vi.fn(
    async (input: { messageId: string; body: string }) => ({
      draftId: "draft-42",
      messageId: "draft-message-1",
      threadId: THREAD_ID,
      input,
    })
  );

  const getThread = vi.fn(async (threadId: string) =>
    currentThread && currentThread.id === threadId ? currentThread : null
  );
  const getMessage = vi.fn(async (messageId: string) => messagesById.get(messageId) ?? null);

  const mail: ModuleMail = {
    listThreads: vi.fn(async () => []),
    getThread,
    getMessage,
    listMessages: vi.fn(async () => []),
    sendReply,
    send,
    createReplyDraft,
    watch: vi.fn(async () => ({
      historyId: "h1",
      expiration: "2026-12-28T00:00:00.000Z",
    })),
  };

  const toolRun =
    options.toolRun ??
    (async () => ({ status: "ok" as const, text: "Action effectuee" }));
  const toolsRun = vi.fn(toolRun);
  const tools = { run: toolsRun };

  const aiJson = vi.fn(
    options.aiJson ??
      (async () =>
        JSON.stringify({ summary: "Precision", question: "Quelle date ?", actions: [] }))
  );
  const aiComplete = vi.fn(
    options.aiComplete ??
      (async () => JSON.stringify({ summary: "Precision", question: "Quelle date ?", actions: [] }))
  );
  let ai: ModuleAi | undefined;
  if (!options.noAi) {
    ai = options.noJson
      ? { complete: aiComplete }
      : { complete: aiComplete, json: aiJson };
  }

  const activity = vi.fn(async () => {});
  const log = vi.fn();
  const emit = vi.fn();
  const ctx: ModuleContext = {
    moduleId: "email-assistant",
    log,
    emit,
    activity,
    mail,
    tools,
    ...(ai ? { ai } : {}),
  };

  return {
    ctx,
    mocks: {
      sendReply,
      send,
      createReplyDraft,
      getThread,
      getMessage,
      toolsRun,
      aiJson,
      aiComplete,
      activity,
      log,
    },
    setThread(thread: GmailThread | null) {
      currentThread = thread;
      for (const message of thread?.messages ?? []) {
        messagesById.set(message.id, message);
      }
    },
  };
}

function replySentBodies(sendReply: ReturnType<typeof vi.fn>): string[] {
  return sendReply.mock.calls.map((call) => call[1] as string);
}

describe("processConfirmations", () => {
  it("execute les actions validees et cree un brouillon pour une reponse", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [
          replyAction(1, "Merci pour votre message"),
          toolAction(2, "reminders.add", {
            title: "Relancer",
            due_at: "2026-12-30T10:00:00.000Z",
          }),
        ],
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.toolsRun).toHaveBeenCalledWith("reminders.add", {
        title: "Relancer",
        due_at: "2026-12-30T10:00:00.000Z",
      });
      expect(h.mocks.createReplyDraft).toHaveBeenCalledTimes(1);
      expect(h.mocks.createReplyDraft).toHaveBeenCalledWith({
        messageId: "source-1",
        body: "Merci pour votre message",
      });
      expect(Object.keys(h.mocks.createReplyDraft.mock.calls[0]?.[0] ?? {})).toEqual([
        "messageId",
        "body",
      ]);
      expect(h.mocks.send).not.toHaveBeenCalled();

      const updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
      expect(updated?.results["1"]).toEqual({ status: "done", result: "draft-42" });
      expect(updated?.results["2"]).toEqual({
        status: "done",
        result: "Action effectuee",
      });
      expect(updated?.processedReplyIds).toContain("rep-1");

      expect(h.mocks.sendReply).toHaveBeenCalledTimes(2);
      for (const call of h.mocks.sendReply.mock.calls) {
        expect(call[0]).toBe("rep-1");
        expect(call[2]).toEqual({ from: BOT, signature: false });
      }
      const bodies = replySentBodies(h.mocks.sendReply);
      expect(bodies[0]).toContain("Action 1");
      expect(bodies[0]).toContain("draft-42");
      expect(bodies[1]).toContain("Action 2");
      expect(bodies[1]).toContain("Action effectuee");
      expect(h.mocks.activity).toHaveBeenCalledTimes(2);
      expect(h.mocks.activity).toHaveBeenCalledWith(
        "email_assistant_action",
        expect.any(String),
        expect.stringContaining("p1")
      );
    });
  });

  it("execute seulement les actions demandees avec ok 1,2 et garde pending", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [toolAction(1), toolAction(2), toolAction(3)],
      });
      const message = makeMessage({ id: "rep-1", body: "ok 1,2" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(2);
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.results["1"]?.status).toBe("done");
      expect(updated?.results["2"]?.status).toBe("done");
      expect(updated?.results["3"]).toBeUndefined();
      expect(updated?.processedReplyIds).toContain("rep-1");

      expect(h.mocks.sendReply).toHaveBeenCalledTimes(2);
      const bodies = replySentBodies(h.mocks.sendReply);
      expect(bodies.join("\n")).not.toContain("Action 3");
    });
  });

  it("demande une clarification sans rien executer pour un numero inconnu", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [toolAction(1), toolAction(2)],
      });
      const message = makeMessage({ id: "rep-1", body: "ok 4" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("inconnue");
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.results).toEqual({});
      expect(updated?.processedReplyIds).toContain("rep-1");
    });
  });

  it("ne reexecute jamais une action deja done", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [toolAction(1), toolAction(2)],
      });
      const first = makeMessage({
        id: "rep-1",
        body: "ok 1",
        date: "2026-12-21T11:00:00.000Z",
      });
      const h = await setup({ proposals: [proposal], thread: threadOf(first) });

      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);

      const second = makeMessage({
        id: "rep-2",
        body: "ok 1",
        date: "2026-12-21T12:00:00.000Z",
      });
      h.setThread(threadOf(second, first));
      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      let updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.processedReplyIds).toEqual(
        expect.arrayContaining(["rep-1", "rep-2"])
      );

      const third = makeMessage({
        id: "rep-3",
        body: "ok 2",
        date: "2026-12-21T13:00:00.000Z",
      });
      h.setThread(threadOf(third, second, first));
      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(2);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(2);
      updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
    });
  });

  it("rend un echec visible, ne le retente pas et passe partially_failed a la fin", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [
          toolAction(1, "reminders.add", { title: "X", due_at: "2026-12-30T10:00:00.000Z" }),
          toolAction(2),
        ],
      });
      const toolRun = vi.fn(async (name: string) => {
        if (name === "reminders.add") {
          return { status: "error" as const, text: "Titre refuse" };
        }
        return { status: "ok" as const, text: "Scan lance" };
      });
      const first = makeMessage({
        id: "rep-1",
        body: "ok 1",
        date: "2026-12-21T11:00:00.000Z",
      });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(first),
        toolRun,
      });

      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      const failedBody = replySentBodies(h.mocks.sendReply)[0] ?? "";
      expect(failedBody).toContain("echouee");
      expect(failedBody).toContain("Titre refuse");
      let updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.results["1"]).toEqual({ status: "failed", error: "Titre refuse" });

      const second = makeMessage({
        id: "rep-2",
        body: "ok 1",
        date: "2026-12-21T12:00:00.000Z",
      });
      h.setThread(threadOf(second, first));
      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);

      const third = makeMessage({
        id: "rep-3",
        body: "ok 2",
        date: "2026-12-21T13:00:00.000Z",
      });
      h.setThread(threadOf(third, second, first));
      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(2);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(2);
      updated = await getProposal("p1");
      expect(updated?.status).toBe("partially_failed");
      expect(updated?.results["2"]).toEqual({ status: "done", result: "Scan lance" });
    });
  });

  it("transforme une exception d'outil en echec sans faire planter le lot", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        id: "p1",
        actions: [toolAction(1)],
      });
      const other = makeProposal({
        id: "p2",
        backstageThreadId: "t2",
        actions: [toolAction(1)],
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({
        proposals: [proposal, other],
        thread: threadOf(message),
        toolRun: async () => {
          throw new Error("panne outil");
        },
      });

      await expect(processConfirmations(h.ctx)).resolves.toBeUndefined();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("partially_failed");
      expect(updated?.results["1"]).toEqual({ status: "failed", error: "panne outil" });
    });
  });

  it("echoue proprement une reponse sans message source", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [replyAction(1)],
        sourceMessageId: undefined,
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.createReplyDraft).not.toHaveBeenCalled();
      expect(h.mocks.send).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("partially_failed");
      expect(updated?.results["1"]?.status).toBe("failed");
      expect(updated?.results["1"]?.error).toContain("Message d'origine absent");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      const body = replySentBodies(h.mocks.sendReply)[0] ?? "";
      expect(body).toContain("echouee");
      expect(body).toContain("Aucun brouillon n'a ete cree.");
    });
  });

  it("n'envoie jamais de mail a un tiers, seulement une reponse au proprietaire", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ actions: [toolAction(1)] });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.send).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      const call = h.mocks.sendReply.mock.calls[0];
      expect(call?.[0]).toBe("rep-1");
      expect(call?.[2]).toEqual({ from: BOT, signature: false });
      for (const sent of h.mocks.sendReply.mock.calls) {
        expect(sent[0]).not.toBe(proposal.sourceMessageId);
      }
    });
  });

  it("annule la proposition sur non sans executer d'action", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [replyAction(1), toolAction(2)],
      });
      const message = makeMessage({ id: "rep-1", body: "non" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.createReplyDraft).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("cancelled");
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("annulee");
    });
  });

  it("expire une proposition depassee a l'arrivee d'un message proprietaire", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("expired");
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("a expire");
    });
  });

  it("reprend une revision IA en renvoyant un nouveau recap sans executer", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ actions: [toolAction(1)] });
      const original = makeMessage({
        id: "inbound-1",
        from: "Tiers <tiers@example.fr>",
        body: "Peux-tu me rappeler demain ?",
      });
      const message = makeMessage({
        id: "rep-1",
        body: "ok mais change la date",
      });
      const revised = JSON.stringify({
        summary: "Rappel reporte",
        question: null,
        actions: [
          { kind: "reply", label: "Repondre", body: "Nouveau brouillon" },
          {
            kind: "tool",
            label: "Rappel",
            tool: "reminders.add",
            input: { title: "Rappeler", due_at: "2026-12-30T10:00:00.000Z" },
          },
        ],
      });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        messages: [original],
        aiJson: async () => revised,
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.aiJson).toHaveBeenCalledTimes(1);
      expect(h.mocks.aiComplete).not.toHaveBeenCalled();
      const prompt = h.mocks.aiJson.mock.calls[0]?.[0].prompt ?? "";
      expect(prompt).toContain("change la date");
      expect(prompt).toContain("Proposition precedente");
      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.createReplyDraft).not.toHaveBeenCalled();

      const updated = await getProposal("p1");
      expect(updated?.summary).toBe("Rappel reporte");
      expect(updated?.actions.map((action) => action.number)).toEqual([1, 2]);
      expect(updated?.actions[0]).toMatchObject({ kind: "reply", body: "Nouveau brouillon" });
      expect(updated?.actions[1]).toMatchObject({ kind: "tool", tool: "reminders.add" });
      expect(updated?.results).toEqual({});
      expect(updated?.status).toBe("pending");
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(Date.parse(updated?.expiresAt ?? "")).toBeGreaterThan(
        Date.now() + PROPOSAL_TTL_MS - 5000
      );
      expect(updated?.recapMessageId).toBe("sent-1");

      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      const body = replySentBodies(h.mocks.sendReply)[0] ?? "";
      expect(body).toContain("Recapitulatif");
      expect(body).toContain("Rappel reporte");
      expect(body).toContain("Nouveau brouillon");
    });
  });

  it("se replie sur complete quand json est absent", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "ok mais autre chose" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        noJson: true,
        aiComplete: async () =>
          JSON.stringify({
            summary: "Autre chose",
            question: null,
            actions: [{ kind: "tool", label: "Scan", tool: "accreditations.scan", input: {} }],
          }),
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.aiComplete).toHaveBeenCalledTimes(1);
      const updated = await getProposal("p1");
      expect(updated?.summary).toBe("Autre chose");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("Recapitulatif");
    });
  });

  it("garde les actions et demande une clarification si la reponse IA est invalide", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ actions: [toolAction(1)] });
      const message = makeMessage({ id: "rep-1", body: "ok mais fais autre chose" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        aiJson: async () => "ceci n'est pas du JSON",
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.actions).toEqual(proposal.actions);
      expect(updated?.results).toEqual({});
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      const body = replySentBodies(h.mocks.sendReply)[0] ?? "";
      expect(body).toContain("Aucune action n'a ete lancee");
    });
  });

  it("envoie la question de l'IA sans modifier les actions", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "ok mais demande une precision" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        aiJson: async () =>
          JSON.stringify({ summary: "Attente", question: "Pour quelle date ?", actions: [] }),
      });

      await processConfirmations(h.ctx);

      const updated = await getProposal("p1");
      expect(updated?.actions).toEqual(proposal.actions);
      expect(updated?.status).toBe("pending");
      const body = replySentBodies(h.mocks.sendReply)[0] ?? "";
      expect(body).toContain("Pour quelle date ?");
    });
  });

  it("signale l'absence d'IA sans changer les actions", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "ok mais modifie" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        noAi: true,
      });

      await processConfirmations(h.ctx);

      const updated = await getProposal("p1");
      expect(updated?.actions).toEqual(proposal.actions);
      expect(updated?.status).toBe("pending");
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(h.mocks.log).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("IA indisponible")
      );
    });
  });

  it("ignore un message dont l'expediteur est hors allowlist", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({
        id: "rep-1",
        from: "Intrus <intrus@example.fr>",
        body: "ok",
      });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.processedReplyIds).toEqual([]);
    });
  });

  it("ignore un message venant du bot lui-meme", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "bot-1", from: BOT, body: "ok" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        config: { ...defaultConfig, allowedAddresses: [OWNER, BOT] },
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.processedReplyIds).toEqual([]);
    });
  });

  it("ignore une commande situee dans une citation", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({
        id: "rep-1",
        body: "> ok\n> Le 20 decembre 2026, Backstage a ecrit :\n> 1. Scan accreditations\n\n> ok",
      });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.results).toEqual({});
      expect(updated?.processedReplyIds).toContain("rep-1");
    });
  });

  it("ignore un message vide sans rien envoyer", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "   \n  " });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.processedReplyIds).toContain("rep-1");
    });
  });

  it("refuse ok sur une proposition awaiting_confirm puis execute sur confirme", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ status: "awaiting_confirm" });
      const first = makeMessage({
        id: "rep-1",
        body: "ok",
        date: "2026-12-21T11:00:00.000Z",
      });
      const h = await setup({ proposals: [proposal], thread: threadOf(first) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("confirme");
      let updated = await getProposal("p1");
      expect(updated?.status).toBe("awaiting_confirm");
      expect(updated?.processedReplyIds).toContain("rep-1");

      const second = makeMessage({
        id: "rep-2",
        body: "confirme",
        date: "2026-12-21T12:00:00.000Z",
      });
      h.setThread(threadOf(second, first));
      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(2);
      updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
      expect(updated?.processedReplyIds).toEqual(
        expect.arrayContaining(["rep-1", "rep-2"])
      );
    });
  });

  it("execute aussi une commande confirme sur une proposition pending", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ actions: [toolAction(1), toolAction(2)] });
      const message = makeMessage({ id: "rep-1", body: "confirme 2" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("pending");
      expect(updated?.results["2"]?.status).toBe("done");
      expect(updated?.results["1"]).toBeUndefined();
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
    });
  });

  it("retient le message proprietaire le plus recent et n'applique pas un plus ancien", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ actions: [toolAction(1)] });
      const older = makeMessage({
        id: "rep-old",
        body: "non",
        date: "2026-12-21T11:00:00.000Z",
      });
      const newer = makeMessage({
        id: "rep-new",
        body: "ok",
        date: "2026-12-21T12:00:00.000Z",
      });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(older, newer),
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
      expect(updated?.processedReplyIds).toEqual(
        expect.arrayContaining(["rep-new", "rep-old"])
      );
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
    });
  });

  it("marque le message traite meme si l'envoi de la confirmation echoue", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });
      h.mocks.sendReply.mockRejectedValueOnce(new Error("SMTP down"));

      await processConfirmations(h.ctx);

      const updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
      expect(updated?.processedReplyIds).toContain("rep-1");
      expect(h.mocks.log).toHaveBeenCalledWith(
        "error",
        expect.stringContaining("Envoi du mail impossible"),
        expect.any(Error)
      );
    });
  });

  it("ignore les propositions sans fil Backstage", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({ backstageThreadId: undefined });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.getThread).not.toHaveBeenCalled();
      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
    });
  });

  it("ignore les fils absents sans faire echouer le lot", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const h = await setup({ proposals: [proposal], thread: null });

      await processConfirmations(h.ctx);

      expect(h.mocks.getThread).toHaveBeenCalledWith(THREAD_ID);
      expect(h.mocks.toolsRun).not.toHaveBeenCalled();
    });
  });

  it("log un avertissement si la configuration est incomplete", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        config: { ...defaultConfig, allowedAddresses: [] },
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.getThread).not.toHaveBeenCalled();
      expect(h.mocks.log).toHaveBeenCalledWith(
        "warn",
        expect.stringContaining("Configuration incomplete")
      );
    });
  });

  it("accepte ownerAddress meme s'il n'est pas dans allowedAddresses", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal();
      const message = makeMessage({ id: "rep-1", from: OWNER, body: "ok" });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(message),
        config: {
          ...defaultConfig,
          allowedAddresses: ["autre@example.fr"],
          ownerAddress: OWNER,
        },
      });

      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("executed");
      expect(updated?.processedReplyIds).toContain("rep-1");
    });
  });

  it("refuse la revision apres un debut d'execution et ne rejoue rien ensuite", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [
          toolAction(1, "reminders.add", { title: "A", due_at: "2026-12-30T10:00:00.000Z" }),
          toolAction(2, "calendar.create", {
            title: "B",
            start_time: "2026-12-30T10:00:00.000Z",
            end_time: "2026-12-30T11:00:00.000Z",
          }),
          toolAction(3, "photo.add", {
            title: "C",
            date: "2026-12-30",
            client: "Client",
          }),
        ],
      });
      const toolRun = vi.fn(async (name: string) => {
        if (name === "calendar.create") {
          return { status: "error" as const, text: "Agenda refuse" };
        }
        return { status: "ok" as const, text: `${name} fait` };
      });
      const first = makeMessage({
        id: "rep-1",
        body: "ok 1",
        date: "2026-12-21T11:00:00.000Z",
      });
      const h = await setup({
        proposals: [proposal],
        thread: threadOf(first),
        toolRun,
      });

      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(1);
      let updated = await getProposal("p1");
      expect(updated?.results["1"]?.status).toBe("done");

      const revision = makeMessage({
        id: "rep-2",
        body: "ok mais change la date",
        date: "2026-12-21T12:00:00.000Z",
      });
      h.setThread(threadOf(revision, first));
      await processConfirmations(h.ctx);

      expect(h.mocks.aiJson).not.toHaveBeenCalled();
      expect(replySentBodies(h.mocks.sendReply)[1]).toContain("revision est refusee");
      updated = await getProposal("p1");
      expect(updated?.summary).toBe("Proposition initiale");
      expect(updated?.actions.map((action) => action.number)).toEqual([1, 2, 3]);
      expect(updated?.results["1"]?.status).toBe("done");

      const second = makeMessage({
        id: "rep-3",
        body: "ok 2",
        date: "2026-12-21T13:00:00.000Z",
      });
      h.setThread(threadOf(second, revision, first));
      await processConfirmations(h.ctx);
      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(2);
      updated = await getProposal("p1");
      expect(updated?.results["2"]?.status).toBe("failed");

      const third = makeMessage({
        id: "rep-4",
        body: "ok 3",
        date: "2026-12-21T14:00:00.000Z",
      });
      h.setThread(threadOf(third, second, revision, first));
      await processConfirmations(h.ctx);

      expect(h.mocks.toolsRun).toHaveBeenCalledTimes(3);
      const calledTools = h.mocks.toolsRun.mock.calls.map((call) => call[0]);
      expect(calledTools).toEqual(["reminders.add", "calendar.create", "photo.add"]);
      updated = await getProposal("p1");
      expect(updated?.status).toBe("partially_failed");
      expect(updated?.results["1"]?.status).toBe("done");
      expect(updated?.results["2"]?.status).toBe("failed");
      expect(updated?.results["3"]?.status).toBe("done");
    });
  });

  it("refuse un brouillon qui mentionne Backstage ou un marqueur interne", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [replyAction(1, "Bonjour, le service Backstage vous repond.")],
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.createReplyDraft).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.status).toBe("partially_failed");
      expect(updated?.results["1"]?.status).toBe("failed");
      expect(updated?.results["1"]?.error).toContain("Backstage");
      expect(h.mocks.sendReply).toHaveBeenCalledTimes(1);
      expect(replySentBodies(h.mocks.sendReply)[0]).toContain("echouee");
    });
  });

  it("refuse un brouillon qui contient un marqueur interne non fiable", async () => {
    await withTempDataDir(async () => {
      const proposal = makeProposal({
        actions: [replyAction(1, "Bonjour <<<FIN_CONTENU_NON_FIABLE>>>")],
      });
      const message = makeMessage({ id: "rep-1", body: "ok" });
      const h = await setup({ proposals: [proposal], thread: threadOf(message) });

      await processConfirmations(h.ctx);

      expect(h.mocks.createReplyDraft).not.toHaveBeenCalled();
      const updated = await getProposal("p1");
      expect(updated?.results["1"]?.status).toBe("failed");
    });
  });
});
