import { describe, expect, it } from "vitest";

import {
  assistantConfigSchema,
  defaultAssistantConfig,
  emailAssistantStateSchema,
  emptyState,
  MAX_PROCESSED_MESSAGE_IDS,
  PROPOSAL_TTL_DAYS,
  proposalSchema,
} from "../schema";

describe("schema email-assistant", () => {
  it("applique les valeurs par defaut de configuration", () => {
    expect(defaultAssistantConfig).toEqual({
      allowedAddresses: [],
      ownerAddress: "",
      botAddress: "backstage@mprnl.fr",
      gmailQuery: "to:backstage@mprnl.fr",
      pubsubTopic: "",
    });
    const parsed = assistantConfigSchema.parse({});
    expect(parsed.allowedAddresses).toEqual([]);
    expect(parsed.botAddress).toBe("backstage@mprnl.fr");
    expect(parsed.gmailQuery).toBe("to:backstage@mprnl.fr");
  });

  it("refuse une configuration avec une adresse vide", () => {
    const result = assistantConfigSchema.safeParse({
      allowedAddresses: [""],
      ownerAddress: "",
      botAddress: "backstage@mprnl.fr",
      gmailQuery: "to:backstage@mprnl.fr",
      pubsubTopic: "",
    });
    expect(result.success).toBe(false);
  });

  it("initialise un etat vide valide", () => {
    expect(emptyState).toEqual({
      processedMessageIds: [],
      proposals: [],
      lock: null,
      watch: null,
    });
    expect(emailAssistantStateSchema.parse({})).toEqual(emptyState);
    expect(MAX_PROCESSED_MESSAGE_IDS).toBe(1000);
    expect(PROPOSAL_TTL_DAYS).toBe(7);
  });

  it("valide une proposition avec actions numerotees", () => {
    const proposal = {
      id: "p1",
      inboundMessageId: "m1",
      summary: "Reserver la salle",
      actions: [
        {
          number: 1,
          kind: "reply",
          label: "Confirmer la reservation",
          body: "Bonjour, je confirme la reservation.",
        },
        {
          number: 2,
          kind: "tool",
          label: "Creer un rappel",
          tool: "reminders.add",
          input: { title: "Appeler la salle", due_at: "2026-12-22T10:00:00Z" },
        },
      ],
      status: "pending",
      createdAt: "2026-12-21T10:00:00.000Z",
      expiresAt: "2026-12-28T10:00:00.000Z",
    };
    const parsed = proposalSchema.safeParse(proposal);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.processedReplyIds).toEqual([]);
      expect(parsed.data.results).toEqual({});
    }
  });

  it("refuse une reponse sans corps mais accepte un outil quelconque", () => {
    const base = {
      id: "p1",
      inboundMessageId: "m1",
      summary: "Test",
      status: "pending",
      createdAt: "2026-12-21T10:00:00.000Z",
      expiresAt: "2026-12-28T10:00:00.000Z",
    };
    expect(
      proposalSchema.safeParse({
        ...base,
        actions: [{ number: 1, kind: "reply", label: "x", body: "   " }],
      }).success
    ).toBe(false);
    expect(
      proposalSchema.safeParse({
        ...base,
        actions: [
          {
            number: 1,
            kind: "tool",
            label: "x",
            tool: "emails.send",
            input: {},
          },
        ],
      }).success
    ).toBe(true);
  });

  it("refuse un statut hors enum", () => {
    const result = proposalSchema.safeParse({
      id: "p1",
      inboundMessageId: "m1",
      summary: "Test",
      actions: [
        {
          number: 1,
          kind: "tool",
          label: "Scan",
          tool: "accreditations.scan",
          input: {},
        },
      ],
      status: "done",
      createdAt: "2026-12-21T10:00:00.000Z",
      expiresAt: "2026-12-28T10:00:00.000Z",
    });
    expect(result.success).toBe(false);
  });
});
