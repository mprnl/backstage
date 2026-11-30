import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatHistory } from "@/lib/types";

const core = { readJsonSafe: vi.fn(), mutateJson: vi.fn() };

vi.mock("@/lib/storage-core", () => core);

const { saveChatSession, appendAssistantTurn } = await import("@/lib/storage/chat-history");

let data: ChatHistory;

beforeEach(() => {
  vi.clearAllMocks();
  data = { sessions: [] };
  core.readJsonSafe.mockResolvedValue(data);
  core.mutateJson.mockImplementation(
    async (_file: string, _fallback: unknown, mutator: (value: ChatHistory) => unknown) => {
      return mutator(data);
    }
  );
});

describe("saveChatSession", () => {
  it("remplace une session existante et met a jour sa date", async () => {
    const existing = {
      id: "s1",
      title: "Ancien",
      messages: [],
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    data = { sessions: [existing] };

    await saveChatSession({ ...existing, title: "Nouveau" });

    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0].title).toBe("Nouveau");
    expect(data.sessions[0].updatedAt).not.toBe("2026-01-01");
  });

  it("ajoute une session inconnue", async () => {
    await saveChatSession({
      id: "s2",
      title: "Neuve",
      messages: [],
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    });

    expect(data.sessions.map((session) => session.id)).toEqual(["s2"]);
  });
});

describe("appendAssistantTurn", () => {
  it("ajoute le tour et copie les appels d'outils", async () => {
    await appendAssistantTurn({
      sessionId: "s1",
      userContent: "Salut",
      assistantContent: "Bonjour",
      toolCalls: [
        {
          id: "t1",
          name: "add",
          arguments: "{}",
          result: "ok",
          status: "success",
          duration: 10,
          resultCount: 1,
        },
      ],
      steps: [{ kind: "tool", id: "t1", name: "add", status: "success", result: "ok" }] as never,
      activityMs: 42,
    });

    const session = data.sessions[0];
    expect(session.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(session.messages[1]).toMatchObject({
      content: "Bonjour",
      activityMs: 42,
    });
    expect(session.messages[1]?.toolCalls?.[0]).toMatchObject({
      id: "t1",
      name: "add",
      result: "ok",
      status: "success",
      duration: 10,
      resultCount: 1,
    });
  });

  it("ne duplique pas un tour deja enregistre", async () => {
    data = {
      sessions: [
        {
          id: "s1",
          title: "Titre",
          messages: [
            { id: "u1", role: "user", content: "Salut", timestamp: "2026-01-01" },
            { id: "a1", role: "assistant", content: "Bonjour", timestamp: "2026-01-01" },
          ],
          createdAt: "2026-01-01",
          updatedAt: "2026-01-01",
        },
      ],
    };

    await appendAssistantTurn({
      sessionId: "s1",
      userContent: "Salut",
      assistantContent: "Bonjour",
    });

    expect(data.sessions[0].messages).toHaveLength(2);
  });
});
