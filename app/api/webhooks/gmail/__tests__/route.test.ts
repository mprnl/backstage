import { beforeEach, describe, expect, it, vi } from "vitest";

const { authorized, handler, createContext, initRuntime, serverLog } = vi.hoisted(() => ({
  authorized: vi.fn(),
  handler: vi.fn(),
  createContext: vi.fn(() => ({ moduleId: "email-assistant" })),
  initRuntime: vi.fn(),
  serverLog: vi.fn(),
}));

vi.mock("@/lib/gmail-webhook-auth", () => ({ isAuthorizedGmailWebhook: authorized }));
vi.mock("@/lib/kernel/context", () => ({ createModuleContext: createContext }));
vi.mock("@/lib/kernel/registry", () => ({
  registry: { job: vi.fn(() => ({ moduleId: "email-assistant", job: { id: "email-assistant", handler } })) },
}));
vi.mock("@/lib/kernel/tool-bridge", () => ({ initializeModuleTools: vi.fn() }));
vi.mock("@/lib/kernel/runtime", () => ({ initializeKernelRuntime: initRuntime }));
vi.mock("@/lib/logger", () => ({ serverLog }));

import { POST } from "../route";

function makeRequest(body: unknown) {
  return new Request("https://backstage.mprnl.fr/api/webhooks/gmail", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/webhooks/gmail", () => {
  beforeEach(() => {
    authorized.mockReset();
    handler.mockReset();
    initRuntime.mockReset();
  });

  it("refuse une requete non autorisee", async () => {
    authorized.mockResolvedValue(false);
    const res = await POST(makeRequest({ message: { data: "eA==" } }));
    expect(res.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuse un payload sans message.data", async () => {
    authorized.mockResolvedValue(true);
    const res = await POST(makeRequest({ message: {} }));
    expect(res.status).toBe(400);
  });

  it("declenche le job email-assistant et acquitte en 204", async () => {
    authorized.mockResolvedValue(true);
    handler.mockResolvedValue(undefined);
    const res = await POST(makeRequest({ message: { data: "eA==" } }));
    expect(res.status).toBe(204);
    expect(initRuntime).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ moduleId: "email-assistant" });
  });

  it("repond 500 et journalise si le handler leve", async () => {
    authorized.mockResolvedValue(true);
    handler.mockRejectedValue(new Error("boom"));
    const res = await POST(makeRequest({ message: { data: "eA==" } }));
    expect(res.status).toBe(500);
    expect(serverLog).toHaveBeenCalled();
  });
});
