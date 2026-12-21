import { describe, expect, it } from "vitest";
import { withTempDataDir } from "@backstage/module-kit/testing";

import {
  createProposal,
  findPendingProposalByThread,
  findProposalByInboundMessage,
  getProposal,
  isProcessed,
  listPendingProposals,
  loadConfig,
  loadState,
  markProcessed,
  mutateState,
  pruneProcessed,
  releaseLock,
  saveConfig,
  tryAcquireLock,
  updateProposal,
} from "../store";
import type { Proposal } from "../schema";

function proposal(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: "p1",
    inboundMessageId: "m1",
    backstageThreadId: "t1",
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
    status: "pending",
    createdAt: "2026-12-21T10:00:00.000Z",
    expiresAt: "2026-12-28T10:00:00.000Z",
    processedReplyIds: [],
    results: {},
    ...overrides,
  };
}

describe("store email-assistant", () => {
  it("lit les reglages par defaut et enregistre une configuration", async () => {
    await withTempDataDir(async () => {
      const initial = await loadConfig();
      expect(initial.botAddress).toBe("backstage@mprnl.fr");
      await saveConfig({
        allowedAddresses: ["a@b.fr"],
        ownerAddress: "mattia@mprnl.fr",
        botAddress: "bot@mprnl.fr",
        pubsubTopic: "",
        gmailQuery: "to:bot@mprnl.fr",
      });
      const updated = await loadConfig();
      expect(updated.allowedAddresses).toEqual(["a@b.fr"]);
      expect(updated.gmailQuery).toBe("to:bot@mprnl.fr");
    });
  });

  it("memorise les messages traites sans doublon, plus recent en tete", async () => {
    await withTempDataDir(async () => {
      expect(await isProcessed("m1")).toBe(false);
      await markProcessed("m1");
      await markProcessed("m2");
      await markProcessed("m1");
      expect(await isProcessed("m1")).toBe(true);
      const state = await loadState();
      expect(state.processedMessageIds).toEqual(["m1", "m2"]);
    });
  });

  it("plafonne les messages traites a 1000 et prune nettoie un exces", async () => {
    await withTempDataDir(async () => {
      const ids = Array.from({ length: 1000 }, (_, index) => `old-${index}`);
      await mutateState((state) => {
        state.processedMessageIds = ids;
        return state;
      });
      await markProcessed("new");
      const state = await loadState();
      expect(state.processedMessageIds).toHaveLength(1000);
      expect(state.processedMessageIds[0]).toBe("new");
      expect(state.processedMessageIds).not.toContain("old-999");

      await mutateState((current) => {
        current.processedMessageIds = Array.from(
          { length: 1005 },
          (_, index) => `x-${index}`
        );
        return current;
      });
      await pruneProcessed();
      expect((await loadState()).processedMessageIds).toHaveLength(1000);
    });
  });

  it("cree, relit et retrouve une proposition", async () => {
    await withTempDataDir(async () => {
      const created = await createProposal(proposal());
      expect(created.id).toBe("p1");
      expect((await getProposal("p1"))?.summary).toBe("Test");
      expect(await getProposal("absent")).toBeUndefined();
      expect((await findPendingProposalByThread("t1"))?.id).toBe("p1");
      expect(await findPendingProposalByThread("t2")).toBeUndefined();
      expect((await findProposalByInboundMessage("m1"))?.id).toBe("p1");
      await expect(createProposal(proposal())).rejects.toThrow(/deja existante/);
    });
  });

  it("liste les propositions actives non expirees", async () => {
    await withTempDataDir(async () => {
      await createProposal(
        proposal({ id: "p1", backstageThreadId: "t1", inboundMessageId: "m1" })
      );
      await createProposal(
        proposal({
          id: "p2",
          backstageThreadId: "t2",
          inboundMessageId: "m2",
          status: "awaiting_confirm",
        })
      );
      await createProposal(
        proposal({
          id: "p3",
          backstageThreadId: "t3",
          inboundMessageId: "m3",
          status: "executed",
        })
      );
      await createProposal(
        proposal({
          id: "p4",
          backstageThreadId: "t4",
          inboundMessageId: "m4",
          expiresAt: "2026-12-20T10:00:00.000Z",
        })
      );
      const now = new Date("2026-12-21T12:00:00.000Z");
      const pending = await listPendingProposals(now);
      expect(pending.map((entry) => entry.id).sort()).toEqual(["p1", "p2"]);
    });
  });

  it("met a jour une proposition sous verrou et refuse un changement d'identifiant", async () => {
    await withTempDataDir(async () => {
      await createProposal(proposal());
      const updated = await updateProposal("p1", (current) => {
        current.status = "executed";
        current.results = { "1": { status: "done", result: "ok" } };
      });
      expect(updated?.status).toBe("executed");
      expect((await getProposal("p1"))?.results["1"]?.result).toBe("ok");
      expect(await updateProposal("absent", () => {})).toBeNull();
      await expect(
        updateProposal("p1", (current) => {
          current.id = "autre";
        })
      ).rejects.toThrow(/identifiant/);
      expect(await updateProposal("p1", () => null)).toBeNull();
    });
  });

  it("gere un verrou exclusif avec TTL et expiration", async () => {
    await withTempDataDir(async () => {
      expect(await tryAcquireLock("a", 1000, 1000)).toBe(true);
      expect(await tryAcquireLock("b", 1000, 1500)).toBe(false);
      expect(await tryAcquireLock("a", 1000, 1500)).toBe(false);
      expect(await releaseLock("b")).toBe(false);
      expect(await releaseLock("a")).toBe(true);
      expect(await releaseLock("a")).toBe(false);
      expect(await tryAcquireLock("b", 1000, 2000)).toBe(true);
      expect(await tryAcquireLock("c", 1000, 5000)).toBe(true);
    });
  });
});
