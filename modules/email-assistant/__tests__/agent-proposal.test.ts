import { describe, expect, it, vi } from "vitest";
import type { ModuleAgent, ModuleContext } from "@backstage/module-kit";

import { requestAgentProposal } from "../agent-proposal";

function contextWithAgent(run?: ModuleAgent["run"]): ModuleContext {
  const agent = run ? { run } : undefined;
  return {
    moduleId: "email-assistant",
    log: vi.fn(),
    emit: vi.fn(),
    ...(agent ? { agent } : {}),
  };
}

const input = {
  message: { from: "Jean <jean@example.fr>", subject: "Rendez-vous", date: "2026-12-21", body: "Dispo demain 10h ?" },
  instruction: "Reponds que je ne suis pas dispo",
  sourceMessageId: "source-1",
  ownerAddress: "mattia@mprnl.fr",
  now: new Date("2026-12-21T12:00:00.000Z"),
};

describe("requestAgentProposal", () => {
  it("transmet le prompt a l'agent et mappe reply et outils arbitraires", async () => {
    const run = vi.fn(async () => ({
      text: "Je peux repondre et creer un rappel.",
      actions: [
        { name: "emails.reply", arguments: { email_id: "source-1", response_text: "Je ne suis pas disponible demain." }, argumentsJson: "{}", label: "Repondre" },
        { name: "reminders.add", arguments: { title: "Relancer", due_at: "2026-12-23T10:00:00Z" }, argumentsJson: "{}", label: "Rappel" },
        { name: "emails.send", arguments: { to: "x@y.fr", subject: "x", body: "y" }, argumentsJson: "{}", label: "Envoi interdit" },
      ],
    }));
    const result = await requestAgentProposal(contextWithAgent(run), input);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        systemContext: expect.stringContaining("emails.reply"),
        prompt: expect.stringContaining("source-1"),
      })
    );
    expect(result.draft.actions).toHaveLength(2);
    expect(result.draft.actions[0]).toMatchObject({
      number: 1,
      kind: "reply",
      body: "Je ne suis pas disponible demain.",
      targetMessageId: "source-1",
    });
    expect(result.draft.actions[1]).toMatchObject({
      number: 2,
      kind: "tool",
      tool: "reminders.add",
      input: { title: "Relancer", due_at: "2026-12-23T10:00:00Z" },
    });
  });

  it("rend une clarification quand l'agent ne propose aucune action", async () => {
    const run = vi.fn(async () => ({
      text: "Es-tu disponible demain a 10h ?",
      actions: [],
    }));
    const result = await requestAgentProposal(contextWithAgent(run), input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.draft.question).toContain("disponible");
    expect(result.draft.actions).toEqual([]);
  });

  it("echoue proprement sans agent ou si l'agent leve", async () => {
    const none = await requestAgentProposal(contextWithAgent(undefined), input);
    expect(none.ok).toBe(false);
    const failing = await requestAgentProposal(
      contextWithAgent(vi.fn(async () => { throw new Error("panne"); })),
      input
    );
    expect(failing.ok).toBe(false);
    if (!failing.ok) expect(failing.error).toContain("panne");
  });
});
