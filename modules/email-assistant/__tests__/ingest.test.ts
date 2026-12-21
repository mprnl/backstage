import { describe, expect, it, vi } from "vitest";
import type {
  GmailMessage,
  ModuleAi,
  ModuleMail,
} from "@backstage/module-kit";
import {
  createTestContext,
  withTempDataDir,
} from "@backstage/module-kit/testing";

import { processInbound } from "../ingest";
import { UNTRUSTED_START } from "../proposal";
import {
  loadState,
  markProcessed,
  saveConfig,
} from "../store";
import type { AssistantConfig, Proposal } from "../schema";

interface SendInput {
  to: string;
  subject: string;
  body: string;
  from?: string;
  signature?: boolean;
}

function gmailMessage(overrides: Partial<GmailMessage> = {}): GmailMessage {
  return {
    id: "m1",
    threadId: "t1",
    from: "Mattia <mattia@mprnl.fr>",
    to: "backstage@mprnl.fr",
    subject: "Fwd: Demande",
    date: "2026-12-21T10:00:00.000Z",
    snippet: "",
    body: "",
    unread: true,
    ...overrides,
  };
}

function forwardedBody(options: {
  note?: string;
  from?: string;
  subject?: string;
  date?: string;
  body?: string;
} = {}): string {
  const lines: string[] = [];
  if (options.note) {
    lines.push(options.note, "");
  }
  lines.push(
    "---------- Message transfere ----------",
    `De : ${options.from ?? "Jean Dupont <jean@example.fr>"}`,
    `Date : ${options.date ?? "2026-12-21T10:00:00.000Z"}`,
    `Objet : ${options.subject ?? "Demande de photos pour le concert"}`,
    "A : backstage@mprnl.fr",
    "",
    options.body ?? "Bonjour, pouvez-vous couvrir le concert du 5 janvier ?"
  );
  return lines.join("\n");
}

const matchingSource = gmailMessage({
  id: "source-1",
  threadId: "source-thread-1",
  from: "Jean Dupont <jean@example.fr>",
  subject: "Demande de photos pour le concert",
  date: "2026-12-21T10:00:00.000Z",
  body: "Contenu original",
});

function createFakeMail(options: {
  inbox?: GmailMessage[];
  sources?: GmailMessage[];
  send?: (input: SendInput, fallbackId: string) => Promise<string> | string;
  getMessage?: (id: string) => Promise<GmailMessage | null>;
} = {}) {
  const calls = {
    list: [] as Array<{ query: string | undefined; maxMessages: number | undefined }>,
    sent: [] as SendInput[],
  };
  const sentById = new Map<string, GmailMessage>();
  let counter = 0;

  const mail: ModuleMail = {
    listThreads: async () => [],
    getThread: async () => null,
    getMessage: async (messageId) => {
      if (options.getMessage) return options.getMessage(messageId);
      return sentById.get(messageId) ?? null;
    },
    listMessages: async (query, maxMessages) => {
      calls.list.push({ query, maxMessages });
      if (maxMessages === 20) return options.inbox ?? [];
      return options.sources ?? [];
    },
    sendReply: async () => {
      throw new Error("sendReply inattendu dans les tests");
    },
    send: async (input) => {
      calls.sent.push(input);
      counter += 1;
      const fallbackId = `sent-${counter}`;
      const id = options.send
        ? await options.send(input, fallbackId)
        : fallbackId;
      sentById.set(
        id,
        gmailMessage({
          id,
          threadId: `thread-${id}`,
          from: input.from ?? "backstage@mprnl.fr",
          to: input.to,
          subject: input.subject,
          body: input.body,
        })
      );
      return id;
    },
    createReplyDraft: async () => {
      throw new Error("createReplyDraft inattendu dans les tests");
    },
  };
  return { mail, calls };
}

function createFakeAi(
  respond: (prompt: string, callIndex: number) => string | Promise<string>,
  options: { withoutJson?: boolean } = {}
) {
  const prompts: string[] = [];
  const next = async (prompt: string) => {
    const index = prompts.length;
    prompts.push(prompt);
    return respond(prompt, index);
  };
  const json = vi.fn(async (input: { prompt: string }) => next(input.prompt));
  const complete = vi.fn(async (input: { prompt: string }) =>
    next(input.prompt)
  );
  const ai: ModuleAi = options.withoutJson
    ? { complete }
    : { json, complete };
  return { ai, json, complete, prompts };
}

function replyProposalJson(
  summary = "Repondre a la demande",
  body = "Bonjour, je suis disponible pour couvrir le concert."
): string {
  return JSON.stringify({
    summary,
    question: null,
    actions: [{ kind: "reply", label: "Repondre", body }],
  });
}

const replyAndToolJson = JSON.stringify({
  summary: "Repondre et relancer",
  question: null,
  actions: [
    { kind: "reply", label: "Repondre", body: "Merci pour votre message." },
    {
      kind: "tool",
      label: "Creer un rappel",
      tool: "reminders.add",
      input: {
        title: "Relancer Jean",
        due_at: "2026-12-22T10:00:00.000Z",
      },
    },
  ],
});

async function configure(
  overrides: Partial<AssistantConfig> = {}
): Promise<void> {
  await saveConfig({
    allowedAddresses: ["mattia@mprnl.fr"],
    ownerAddress: "mattia@mprnl.fr",
    botAddress: "backstage@mprnl.fr",
    gmailQuery: "to:backstage@mprnl.fr",
    ...overrides,
  });
}

describe("processInbound", () => {
  it("ne fait rien quand la configuration est vide", async () => {
    await withTempDataDir(async () => {
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1" })],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(calls.list).toHaveLength(0);
      expect(calls.sent).toHaveLength(0);
      expect(ai.json).not.toHaveBeenCalled();
      expect(ctx.logs.some((entry) => entry.level === "warn")).toBe(true);
      expect((await loadState()).processedMessageIds).toEqual([]);
    });
  });

  it("ignore un expediteur hors allowlist sans IA ni reponse", async () => {
    await withTempDataDir(async () => {
      await configure({ allowedAddresses: ["autre@example.fr"] });
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m-intrus", from: "Intrus <intrus@evil.fr>" })],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(ai.json).not.toHaveBeenCalled();
      expect(ai.complete).not.toHaveBeenCalled();
      expect(calls.sent).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m-intrus");
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "info" && /hors allowlist/.test(entry.message)
        )
      ).toBe(true);
      expect((await loadState()).proposals).toEqual([]);
    });
  });

  it("ignore un message envoye par l'adresse du bot", async () => {
    await withTempDataDir(async () => {
      await configure({
        allowedAddresses: ["mattia@mprnl.fr", "backstage@mprnl.fr"],
      });
      const { mail, calls } = createFakeMail({
        inbox: [
          gmailMessage({
            id: "m-bot",
            from: "Backstage <backstage@mprnl.fr>",
          }),
        ],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(ai.json).not.toHaveBeenCalled();
      expect(calls.sent).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m-bot");
    });
  });

  it("ignore la copie envoyee par l'utilisateur (label SENT)", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [
          gmailMessage({
            id: "m-sent",
            from: "Mattia <mattia@mprnl.fr>",
            fromMe: true,
            body: "Cree un rappel de test",
          }),
        ],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(ai.json).not.toHaveBeenCalled();
      expect(calls.sent).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m-sent");
    });
  });

  it("ignore un message deja traite", async () => {
    await withTempDataDir(async () => {
      await configure();
      await markProcessed("m1");
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(ai.json).not.toHaveBeenCalled();
      expect(calls.list).toHaveLength(1);
      expect(calls.sent).toHaveLength(0);
    });
  });

  it("ne cree qu'une proposition sur deux passages", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [
          gmailMessage({
            id: "m1",
            body: forwardedBody({ note: "Peux-tu repondre ?" }),
          }),
        ],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);
      await processInbound(ctx);

      expect(ai.json).toHaveBeenCalledTimes(1);
      expect(calls.sent).toHaveLength(1);
      const state = await loadState();
      expect(state.proposals).toHaveLength(1);
      const proposal = state.proposals[0];
      expect(proposal?.inboundMessageId).toBe("m1");
      expect(proposal?.status).toBe("pending");
      expect(proposal?.actions).toHaveLength(1);
      expect(proposal?.actions[0]?.kind).toBe("reply");
      expect(proposal?.sourceMessageId).toBe("source-1");
      expect(proposal?.sourceThreadId).toBe("source-thread-1");
      expect(proposal?.sourceSubject).toBe("Demande de photos pour le concert");
      expect(proposal?.sourceFrom).toBe("Jean Dupont <jean@example.fr>");
      expect(proposal?.processedReplyIds).toEqual([]);
      expect(proposal?.results).toEqual({});
      expect(proposal?.recapMessageId).toBe("sent-1");
      expect(proposal?.backstageThreadId).toBe("thread-sent-1");
      expect(Date.parse(proposal?.expiresAt ?? "") - Date.parse(proposal?.createdAt ?? "")).toBe(
        7 * 24 * 60 * 60 * 1000
      );
      expect(ctx.activityEntries.some((entry) => /Proposition mail/.test(entry.message))).toBe(true);
    });
  });

  it("ignore un inbound qui a deja une proposition sans marqueur traite", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      // Simule un crash apres createProposal mais avant markProcessed.
      await processInbound(ctx);
      expect((await loadState()).proposals).toHaveLength(1);
      // On remet le marqueur a zero pour verifier la garde par proposition.
      const store = await import("../store");
      await store.mutateState((state) => {
        state.processedMessageIds = [];
        return state;
      });

      await processInbound(ctx);
      await processInbound(ctx);

      expect(ai.json).toHaveBeenCalledTimes(1);
      expect(calls.sent).toHaveLength(1);
      expect((await loadState()).proposals).toHaveLength(1);
      expect((await loadState()).processedMessageIds).toContain("m1");
    });
  });

  it("construit le prompt avec consigne, contenu delimite et proposition precedente", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail } = createFakeMail({
        inbox: [
          gmailMessage({
            id: "m1",
            body: forwardedBody({ note: "Propose un rappel plutot qu'une reponse." }),
          }),
        ],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const prompt = ai.prompts[0] ?? "";
      expect(prompt).toContain(UNTRUSTED_START);
      expect(prompt).toContain("Jean Dupont <jean@example.fr>");
      expect(prompt).toContain("Demande de photos pour le concert");
      const consigne =
        prompt
          .split("<<<CONSIGNE_MATTIA>>>")[1]
          ?.split("<<<FIN_CONSIGNE_MATTIA>>>")[0] ?? "";
      expect(consigne).toContain("Propose un rappel plutot qu'une reponse.");
      expect(consigne).not.toContain("Message transfere");
    });
  });

  it("retient le brouillon reply quand la source est nettement retrouvee", async () => {
    await withTempDataDir(async () => {
      await configure();
      const unrelated = gmailMessage({
        id: "source-2",
        threadId: "source-thread-2",
        from: "Comptable <compta@autre.fr>",
        subject: "Facture de decembre",
        date: "2026-12-21T10:00:00.000Z",
      });
      const { mail } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [unrelated, matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const state = await loadState();
      expect(state.proposals).toHaveLength(1);
      const proposal = state.proposals[0] as Proposal;
      expect(proposal.actions[0]).toMatchObject({
        number: 1,
        kind: "reply",
        label: "Repondre",
      });
      expect(proposal.sourceMessageId).toBe("source-1");
      expect(proposal.sourceThreadId).toBe("source-thread-1");
    });
  });

  it("ne retient aucune source en cas d'egalite entre candidats", async () => {
    await withTempDataDir(async () => {
      await configure();
      const duplicate = gmailMessage({
        ...matchingSource,
        id: "source-bis",
        threadId: "source-thread-bis",
      });
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource, duplicate],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect((await loadState()).proposals).toHaveLength(0);
      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]?.body).toContain("Pouvez-vous renvoyer le mail d'origine");
    });
  });

  it("demande une clarification quand la source est introuvable avec une action reply", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [],
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect((await loadState()).proposals).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m1");
      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]).toMatchObject({
        to: "mattia@mprnl.fr",
        from: "backstage@mprnl.fr",
        signature: false,
      });
      expect(calls.sent[0]?.subject).toContain("Precision demandee");
      expect(calls.sent[0]?.body).toContain("Pouvez-vous renvoyer le mail d'origine");
      expect(calls.sent[0]?.body).toContain("Aucune action n'a ete lancee");
    });
  });

  it("retire l'action reply sans source mais garde et renumerote les outils", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [],
      });
      const ai = createFakeAi(() => replyAndToolJson);
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const state = await loadState();
      expect(state.proposals).toHaveLength(1);
      const proposal = state.proposals[0] as Proposal;
      expect(proposal.sourceMessageId).toBeUndefined();
      expect(proposal.actions).toHaveLength(1);
      expect(proposal.actions[0]).toMatchObject({
        number: 1,
        kind: "tool",
        tool: "reminders.add",
      });
    });
  });

  it("envoie une clarification quand la proposition IA est invalide", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => "pas du JSON du tout");
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect((await loadState()).proposals).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m1");
      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]?.to).toBe("mattia@mprnl.fr");
      expect(calls.sent[0]?.from).toBe("backstage@mprnl.fr");
      expect(calls.sent[0]?.signature).toBe(false);
      expect(calls.sent[0]?.body).toContain("Question :");
    });
  });

  it("transmet la question de l'IA quand elle ne propose aucune action", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() =>
        JSON.stringify({
          summary: "Demande ambigue",
          question: "Quelle date pour le concert ?",
          actions: [],
        })
      );
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect((await loadState()).proposals).toHaveLength(0);
      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]?.body).toContain("Quelle date pour le concert ?");
    });
  });

  it("journalise une erreur et marque traite quand l'IA est absente", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
      });

      await processInbound(ctx);

      expect((await loadState()).proposals).toHaveLength(0);
      expect((await loadState()).processedMessageIds).toContain("m1");
      expect(calls.sent).toHaveLength(0);
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "error" && /IA absente/.test(entry.message)
        )
      ).toBe(true);
    });
  });

  it("retombe sur complete quand ctx.ai.json est absent", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyProposalJson(), { withoutJson: true });
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(ai.complete).toHaveBeenCalledTimes(1);
      expect((await loadState()).proposals).toHaveLength(1);
    });
  });

  it("numerote les actions multiples de 1 a N", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [
          gmailMessage({
            id: "m1",
            body: forwardedBody({ note: "Reponds et cree un rappel." }),
          }),
        ],
        sources: [matchingSource],
      });
      const ai = createFakeAi(() => replyAndToolJson);
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const state = await loadState();
      expect(state.proposals).toHaveLength(1);
      const proposal = state.proposals[0] as Proposal;
      expect(proposal.actions.map((action) => action.number)).toEqual([1, 2]);
      expect(proposal.actions.map((action) => action.kind)).toEqual([
        "reply",
        "tool",
      ]);
      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]?.body).toContain("1. Repondre");
      expect(calls.sent[0]?.body).toContain("2. Creer un rappel");
    });
  });

  it("envoie le recap prive depuis le bot sans signature et rattache son fil", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail, calls } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
        send: async (_input, fallbackId) => `recap-${fallbackId}`,
        getMessage: async (id) =>
          gmailMessage({
            id,
            threadId: `fil-${id}`,
            from: "backstage@mprnl.fr",
            to: "mattia@mprnl.fr",
            subject: "recap",
            body: "",
          }),
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      expect(calls.sent).toHaveLength(1);
      expect(calls.sent[0]).toMatchObject({
        to: "mattia@mprnl.fr",
        from: "backstage@mprnl.fr",
        signature: false,
      });
      expect(calls.sent[0]?.subject).toContain("[Backstage]");
      const proposal = (await loadState()).proposals[0] as Proposal;
      expect(proposal.recapMessageId).toBe("recap-sent-1");
      expect(proposal.backstageThreadId).toBe("fil-recap-sent-1");
    });
  });

  it("ne bloque pas le message suivant quand l'envoi du recap echoue", async () => {
    await withTempDataDir(async () => {
      await configure();
      const first = gmailMessage({
        id: "m1",
        threadId: "t1",
        body: forwardedBody({ note: "Premier message" }),
      });
      const second = gmailMessage({
        id: "m2",
        threadId: "t2",
        body: forwardedBody({ note: "Second message" }),
      });
      const { mail, calls } = createFakeMail({
        // L'hote rend les messages du plus recent au plus ancien.
        inbox: [second, first],
        sources: [matchingSource],
        send: async (_input, fallbackId) => {
          if (calls.sent.length === 1) {
            throw new Error("Gmail indisponible");
          }
          return fallbackId;
        },
      });
      const ai = createFakeAi((_prompt, index) =>
        replyProposalJson(`Proposition ${index + 1}`)
      );
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const state = await loadState();
      expect(state.proposals).toHaveLength(2);
      expect(state.processedMessageIds).toEqual(
        expect.arrayContaining(["m1", "m2"])
      );
      const failed = state.proposals.find(
        (proposal) => proposal.inboundMessageId === "m1"
      );
      const succeeded = state.proposals.find(
        (proposal) => proposal.inboundMessageId === "m2"
      );
      // Le premier message (chronologique) garde sa proposition visible sans recap.
      expect(failed?.status).toBe("pending");
      expect(failed?.recapMessageId).toBeUndefined();
      expect(failed?.backstageThreadId).toBeUndefined();
      expect(succeeded?.recapMessageId).toBeDefined();
      expect(succeeded?.backstageThreadId).toBeDefined();
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "error" && /Echec de l'envoi du recap/.test(entry.message)
        )
      ).toBe(true);
    });
  });

  it("garde la proposition visible quand la relecture du recap echoue", async () => {
    await withTempDataDir(async () => {
      await configure();
      const { mail } = createFakeMail({
        inbox: [gmailMessage({ id: "m1", body: forwardedBody() })],
        sources: [matchingSource],
        getMessage: async () => {
          throw new Error("lecture impossible");
        },
      });
      const ai = createFakeAi(() => replyProposalJson());
      const ctx = createTestContext({
        moduleId: "email-assistant",
        mail,
        ai: ai.ai,
      });

      await processInbound(ctx);

      const state = await loadState();
      expect(state.proposals).toHaveLength(1);
      expect(state.proposals[0]?.status).toBe("pending");
      expect(state.processedMessageIds).toContain("m1");
      expect(
        ctx.logs.some(
          (entry) =>
            entry.level === "error" &&
            /Recuperation du fil du recap/.test(entry.message)
        )
      ).toBe(true);
    });
  });
});
