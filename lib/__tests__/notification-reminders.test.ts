import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = {
  getReminders: vi.fn(),
  listPendingIntentions: vi.fn(),
  resolveIntention: vi.fn(),
};
const push = { sendPushToAll: vi.fn() };
const focus = { isFocusActive: vi.fn() };
const cards = {
  readLiveCards: vi.fn(),
  writeLiveCards: vi.fn(),
  dismissLiveCard: vi.fn(),
};

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/push-dispatch", () => push);
vi.mock("@/lib/notification-focus", () => focus);
vi.mock("@/lib/notification-live-cards", () => cards);

const { checkIntentions } = await import("@/lib/notification-reminders");

function intention(overrides: Record<string, unknown> = {}) {
  return {
    id: "i1",
    subject: "Relancer la salle",
    message: "",
    dueAt: new Date(Date.now() - 60_000).toISOString(),
    ...overrides,
  };
}

describe("checkIntentions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    focus.isFocusActive.mockResolvedValue(false);
    push.sendPushToAll.mockResolvedValue({ sent: true, devices: 1 });
    storage.resolveIntention.mockResolvedValue(true);
  });

  it("n'envoie rien pendant le focus", async () => {
    focus.isFocusActive.mockResolvedValue(true);

    await checkIntentions();

    expect(storage.listPendingIntentions).not.toHaveBeenCalled();
    expect(push.sendPushToAll).not.toHaveBeenCalled();
  });

  it("envoie les intentions dues puis les marque faites", async () => {
    storage.listPendingIntentions.mockResolvedValue([intention()]);

    await checkIntentions();

    expect(push.sendPushToAll).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(push.sendPushToAll.mock.calls[0][0] as string);
    expect(payload.title).toBe("Relance : Relancer la salle");
    expect(storage.resolveIntention).toHaveBeenCalledWith("i1", "done");
  });

  it("ignore les intentions qui ne sont pas encore dues", async () => {
    storage.listPendingIntentions.mockResolvedValue([
      intention({ dueAt: new Date(Date.now() + 3600_000).toISOString() }),
    ]);

    await checkIntentions();

    expect(push.sendPushToAll).not.toHaveBeenCalled();
  });

  it("laisse l'intention en attente si l'envoi echoue", async () => {
    storage.listPendingIntentions.mockResolvedValue([intention()]);
    push.sendPushToAll.mockResolvedValue({ sent: false, devices: 0 });

    await checkIntentions();

    expect(storage.resolveIntention).not.toHaveBeenCalled();
  });
});
