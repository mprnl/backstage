import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleContext } from "@backstage/module-kit";

const storage = {
  getReminders: vi.fn(),
  addReminder: vi.fn(),
  updateReminder: vi.fn(),
  deleteReminder: vi.fn(),
};
const scheduler = { dismissReminderCard: vi.fn() };
const sync = {
  pushNewReminderToMicrosoft: vi.fn(),
  pushReminderDeleteToMicrosoft: vi.fn(),
  pushReminderUpdateToMicrosoft: vi.fn(),
  reconcileRemindersWithMicrosoft: vi.fn(),
};

vi.mock("@/lib/storage", () => storage);
vi.mock("@/lib/notification-scheduler", () => scheduler);
vi.mock("@/lib/reminder-sync", () => sync);

const { removeReminderAction, markReminderStatusAction } = await import(
  "@/modules/reminders/actions"
);

function context(activity = vi.fn()) {
  return { moduleId: "reminders", activity } as unknown as ModuleContext;
}

function reminder(overrides: Record<string, unknown> = {}) {
  return {
    id: "r1",
    title: "Appeler la salle",
    dueAt: "2026-11-20T10:00:00.000Z",
    status: "pending",
    createdAt: "2026-11-17T10:00:00.000Z",
    ...overrides,
  };
}

describe("actions des rappels", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("remove", () => {
    it("supprime d'abord la tache Microsoft quand le rappel existe", async () => {
      storage.getReminders.mockResolvedValue({ reminders: [reminder()] });
      storage.deleteReminder.mockResolvedValue(true);

      await expect(removeReminderAction.run({ id: "r1" }, context())).resolves.toBe(true);

      expect(sync.pushReminderDeleteToMicrosoft).toHaveBeenCalledWith(
        expect.objectContaining({ id: "r1" })
      );
      expect(storage.deleteReminder).toHaveBeenCalledWith("r1");
      expect(scheduler.dismissReminderCard).toHaveBeenCalledWith("r1");
    });

    it("n'appelle pas Microsoft pour un identifiant inconnu", async () => {
      storage.getReminders.mockResolvedValue({ reminders: [] });
      storage.deleteReminder.mockResolvedValue(false);

      await expect(removeReminderAction.run({ id: "absent" }, context())).resolves.toBe(false);

      expect(sync.pushReminderDeleteToMicrosoft).not.toHaveBeenCalled();
    });
  });

  describe("markStatus", () => {
    it("retire la carte quand le rappel n'est plus en attente", async () => {
      storage.updateReminder.mockResolvedValue(reminder({ status: "done" }));

      await markReminderStatusAction.run({ id: "r1", status: "done" }, context());

      expect(sync.pushReminderUpdateToMicrosoft).toHaveBeenCalled();
      expect(scheduler.dismissReminderCard).toHaveBeenCalledWith("r1");
    });

    it("laisse la carte quand le rappel revient en attente", async () => {
      storage.updateReminder.mockResolvedValue(reminder({ status: "pending" }));

      await markReminderStatusAction.run({ id: "r1", status: "pending" }, context());

      expect(scheduler.dismissReminderCard).not.toHaveBeenCalled();
    });
  });
});
