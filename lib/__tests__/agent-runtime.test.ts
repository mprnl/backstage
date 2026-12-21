import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  chatCompletion: vi.fn(),
  getModel: vi.fn(async () => ({ primary: "model-general", alt: "model-alt" })),
  buildSystemPrompt: vi.fn(async () => "PROMPT BACKSTAGE"),
  toolPolicy: vi.fn(),
  runTool: vi.fn(),
  describeToolAction: vi.fn((name: string, args: Record<string, unknown>) => `Action ${name} ${JSON.stringify(args)}`),
  normalizeToolName: vi.fn((name: string) => name),
}));

vi.mock("@/lib/ai-providers", () => ({ chatCompletion: mocks.chatCompletion }));
vi.mock("@/lib/app-config", () => ({ getModel: mocks.getModel }));
vi.mock("@/lib/chat-prompts", () => ({ buildSystemPrompt: mocks.buildSystemPrompt }));
vi.mock("@/lib/chat-tools", () => ({
  tools: [{ name: "reminders.add" }, { name: "calendar.search" }],
  toolPolicy: mocks.toolPolicy,
  runTool: mocks.runTool,
}));
vi.mock("@/lib/kernel/describe-tool-action", () => ({ describeToolAction: mocks.describeToolAction }));
vi.mock("@/lib/chat-tool-aliases", () => ({ normalizeToolName: mocks.normalizeToolName }));
vi.mock("@/lib/tool-result", () => ({
  renderToolText: (status: string, text: string) => `[${status.toUpperCase()}] ${text}`,
}));

import { runAgent } from "../kernel/agent-runtime";

describe("runAgent", () => {
  beforeEach(() => {
    mocks.chatCompletion.mockReset();
    mocks.runTool.mockReset();
    mocks.toolPolicy.mockReset();
    mocks.getModel.mockClear();
    mocks.buildSystemPrompt.mockClear();
  });

  it("utilise le prompt systeme, tous les outils, execute les lectures et propose les ecritures", async () => {
    mocks.chatCompletion
      .mockResolvedValueOnce({
        content: "",
        toolCalls: [
          { id: "c1", name: "calendar.search", arguments: "{\"query\":\"demain\"}" },
          { id: "c2", name: "reminders.add", arguments: "{\"title\":\"Test\",\"due_at\":\"2026-12-22T10:00:00Z\"}" },
        ],
      })
      .mockResolvedValueOnce({ content: "Je propose un rappel.", toolCalls: [] });
    mocks.toolPolicy.mockImplementation((name: string) =>
      name === "reminders.add"
        ? { requiresConfirmation: false, confirmable: true, write: true, untrusted: false }
        : { requiresConfirmation: false, confirmable: true, write: false, untrusted: false }
    );
    mocks.runTool.mockResolvedValue({ status: "ok", text: "2 evenements", rendered: "2 evenements" });

    const result = await runAgent({
      prompt: "Mail transmis",
      systemContext: "Canal email",
    });

    expect(mocks.buildSystemPrompt).toHaveBeenCalledWith("general", []);
    expect(mocks.chatCompletion.mock.calls[0]?.[2]).toHaveLength(2);
    expect(mocks.chatCompletion.mock.calls[0]?.[1][0].content).toContain("PROMPT BACKSTAGE");
    expect(mocks.chatCompletion.mock.calls[0]?.[1][0].content).toContain("Canal email");
    expect(mocks.runTool).toHaveBeenCalledWith("calendar.search", { query: "demain" });
    expect(mocks.runTool).toHaveBeenCalledTimes(1);
    expect(result.text).toBe("Je propose un rappel.");
    expect(result.actions).toEqual([
      {
        name: "reminders.add",
        arguments: { title: "Test", due_at: "2026-12-22T10:00:00Z" },
        argumentsJson: "{\"title\":\"Test\",\"due_at\":\"2026-12-22T10:00:00Z\"}",
        label: "Action reminders.add {\"title\":\"Test\",\"due_at\":\"2026-12-22T10:00:00Z\"}",
      },
    ]);
  });

  it("signale des arguments invalides comme resultat d'erreur au modele", async () => {
    mocks.chatCompletion
      .mockResolvedValueOnce({
        content: "",
        toolCalls: [{ id: "c1", name: "calendar.search", arguments: "pas du json" }],
      })
      .mockResolvedValueOnce({ content: "Desole.", toolCalls: [] });
    const result = await runAgent({ prompt: "Test" });
    expect(mocks.runTool).not.toHaveBeenCalled();
    const messages = mocks.chatCompletion.mock.calls[1]?.[1];
    expect(JSON.stringify(messages)).toContain("Arguments d'outil invalides");
    expect(result.actions).toEqual([]);
  });
});
