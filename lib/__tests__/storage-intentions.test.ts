import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IntentionsData } from "@/lib/types";

const core = {
  readOrCreate: vi.fn(),
  mutateJson: vi.fn(),
  newId: vi.fn(() => "i1"),
};

vi.mock("@/lib/storage-core", () => core);

const {
  getIntentions,
  addIntention,
  listPendingIntentions,
  resolveIntention,
} = await import("@/lib/storage/intentions");

let data: IntentionsData;

beforeEach(() => {
  vi.clearAllMocks();
  data = { intentions: [] };
  core.readOrCreate.mockImplementation(async () => data);
  core.mutateJson.mockImplementation(
    async (
      _file: string,
      _fallback: unknown,
      mutator: (value: IntentionsData) => unknown
    ) => mutator(data)
  );
  core.newId.mockReturnValue("i1");
});

function intention(overrides: Record<string, unknown> = {}) {
  return {
    id: "i1",
    subject: "Relancer la salle",
    dueAt: "2026-12-01T09:00:00.000Z",
    status: "pending" as const,
    createdAt: "2026-11-30T09:00:00.000Z",
    ...overrides,
  };
}

describe("storage des intentions", () => {
  it("lit le fichier des intentions", async () => {
    data = { intentions: [intention()] };
    await expect(getIntentions()).resolves.toEqual(data);
  });

  it("ajoute une intention en tete avec un sujet nettoye", async () => {
    const created = await addIntention({
      subject: "  Relancer la salle  ",
      message: "  ",
      dueAt: "2026-12-01T09:00:00.000Z",
    });

    expect(created).toMatchObject({
      id: "i1",
      subject: "Relancer la salle",
      dueAt: "2026-12-01T09:00:00.000Z",
      status: "pending",
    });
    expect(created.message).toBeUndefined();
    expect(data.intentions[0]).toEqual(created);
  });

  it("garde un message non vide", async () => {
    const created = await addIntention({
      subject: "Relancer",
      message: "  Message utile  ",
      dueAt: "2026-12-01T09:00:00.000Z",
    });

    expect(created.message).toBe("Message utile");
  });

  it("ne liste que les intentions en attente", async () => {
    data = {
      intentions: [
        intention({ id: "a" }),
        intention({ id: "b", status: "done" }),
        intention({ id: "c", status: "cancelled" }),
      ],
    };

    await expect(listPendingIntentions()).resolves.toEqual([intention({ id: "a" })]);
  });

  it("marque une intention comme faite", async () => {
    data = { intentions: [intention()] };

    await expect(resolveIntention("i1", "done")).resolves.toBe(true);

    expect(data.intentions[0]).toMatchObject({ status: "done" });
    expect(data.intentions[0]?.resolvedAt).toBeDefined();
  });

  it("annule une intention sans toucher aux autres", async () => {
    data = { intentions: [intention({ id: "a" }), intention({ id: "b" })] };

    await expect(resolveIntention("b", "cancelled")).resolves.toBe(true);

    expect(data.intentions[0]).toEqual(intention({ id: "a" }));
    expect(data.intentions[1]).toMatchObject({ status: "cancelled" });
  });

  it("rend false pour un identifiant inconnu", async () => {
    data = { intentions: [intention()] };
    await expect(resolveIntention("absent", "done")).resolves.toBe(false);
  });
});
