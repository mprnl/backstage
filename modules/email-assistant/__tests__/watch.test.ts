import { describe, expect, it, vi } from "vitest";
import type { ModuleContext, ModuleMail } from "@backstage/module-kit";
import { withTempDataDir } from "@backstage/module-kit/testing";

import { loadState, saveConfig } from "../store";
import { ensureGmailWatch } from "../watch";

function mailWithWatch(watch: ModuleMail["watch"]): ModuleMail {
  return {
    listThreads: vi.fn(),
    getThread: vi.fn(),
    getMessage: vi.fn(),
    listMessages: vi.fn(),
    sendReply: vi.fn(),
    send: vi.fn(),
    createReplyDraft: vi.fn(),
    watch,
  } as unknown as ModuleMail;
}

function ctx(mail?: ModuleMail): ModuleContext {
  return { moduleId: "email-assistant", log: vi.fn(), emit: vi.fn(), ...(mail ? { mail } : {}) };
}

describe("ensureGmailWatch", () => {
  it("ne fait rien sans topic ou sans boite mail", async () => {
    await withTempDataDir(async () => {
      const watch = vi.fn();
      await saveConfig({
        allowedAddresses: ["mattia@mprnl.fr"],
        ownerAddress: "mattia@mprnl.fr",
        botAddress: "backstage@mprnl.fr",
        gmailQuery: "to:backstage@mprnl.fr",
        pubsubTopic: "",
      });
      await ensureGmailWatch(ctx(mailWithWatch(watch)));
      expect(watch).not.toHaveBeenCalled();
      expect((await loadState()).watch).toBeNull();
    });
  });

  it("active le watch et le conserve s'il reste plus de 24 h", async () => {
    await withTempDataDir(async () => {
      await saveConfig({
        allowedAddresses: ["mattia@mprnl.fr"],
        ownerAddress: "mattia@mprnl.fr",
        botAddress: "backstage@mprnl.fr",
        gmailQuery: "to:backstage@mprnl.fr",
        pubsubTopic: "projects/p/topics/gmail",
      });
      const expiration = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
      const watch = vi.fn(async () => ({ historyId: "h1", expiration }));
      const c = ctx(mailWithWatch(watch));
      await ensureGmailWatch(c);
      expect(watch).toHaveBeenCalledWith("projects/p/topics/gmail");
      expect((await loadState()).watch).toEqual({
        topicName: "projects/p/topics/gmail",
        historyId: "h1",
        expiration,
      });
      await ensureGmailWatch(c);
      expect(watch).toHaveBeenCalledTimes(1);
    });
  });

  it("renouvelle un watch proche de l'expiration et journalise un echec", async () => {
    await withTempDataDir(async () => {
      await saveConfig({
        allowedAddresses: ["mattia@mprnl.fr"],
        ownerAddress: "mattia@mprnl.fr",
        botAddress: "backstage@mprnl.fr",
        gmailQuery: "to:backstage@mprnl.fr",
        pubsubTopic: "projects/p/topics/gmail",
      });
      const expiring = vi.fn(async () => ({
        historyId: "h1",
        expiration: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }));
      const c = ctx(mailWithWatch(expiring));
      await ensureGmailWatch(c);
      await ensureGmailWatch(c);
      expect(expiring).toHaveBeenCalledTimes(2);
      const log = vi.fn();
      await ensureGmailWatch({
        moduleId: "email-assistant",
        log,
        emit: vi.fn(),
        mail: mailWithWatch(vi.fn(async () => { throw new Error("boom"); })),
      });
      expect(log).toHaveBeenCalledWith("error", expect.any(String), expect.any(Error));
    });
  });
});
