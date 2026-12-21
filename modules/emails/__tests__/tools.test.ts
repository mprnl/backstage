import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertToolEmpty,
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
} from "@backstage/module-kit/testing";
import type { GmailMessage, ModuleMail } from "@backstage/module-kit";

import emailsModule from "../module";
import { replyEmailTool, searchEmailsTool, sendEmailTool, triageEmailsTool } from "../tools";

const email: GmailMessage = {
  id: "m1",
  threadId: "t1",
  from: "a@b.fr",
  to: "me@b.fr",
  subject: "Accreditation",
  date: "2026-11-18",
  snippet: "Confirme le pass",
  body: "Bonjour, confirme le pass.",
  unread: true,
};

function fakeMail() {
  return {
    listThreads: vi.fn<ModuleMail["listThreads"]>(),
    getThread: vi.fn<ModuleMail["getThread"]>(),
    getMessage: vi.fn<ModuleMail["getMessage"]>(),
    listMessages: vi.fn<ModuleMail["listMessages"]>(),
    sendReply: vi.fn<ModuleMail["sendReply"]>(),
    send: vi.fn<ModuleMail["send"]>(),
    createReplyDraft: vi.fn<ModuleMail["createReplyDraft"]>(),
    watch: vi.fn<ModuleMail["watch"]>(),
  } satisfies ModuleMail;
}

const tools = [searchEmailsTool, triageEmailsTool, replyEmailTool, sendEmailTool];

describe("outils emails", () => {
  let mail: ReturnType<typeof fakeMail>;

  beforeEach(() => {
    mail = fakeMail();
  });

  it("cherche les emails et rend leur contenu", async () => {
    mail.listMessages.mockResolvedValue([email]);
    const ctx = createTestContext({ moduleId: "emails", mail });

    const result = await runTool(searchEmailsTool, { query: "accred" }, ctx);

    assertToolOk(result);
    expect(result.text).toContain("ID: m1");
    expect(result.text).toContain("Sujet: Accreditation");
    expect(mail.listMessages).toHaveBeenCalledWith("accred", 10);
  });

  it("rend un resultat vide sans email", async () => {
    mail.listMessages.mockResolvedValue([]);
    const ctx = createTestContext({ moduleId: "emails", mail });

    assertToolEmpty(await runTool(searchEmailsTool, {}, ctx));
    expect(mail.listMessages).toHaveBeenCalledWith(undefined, 10);
  });

  it("trie un email urgent et un email normal", async () => {
    mail.listMessages.mockResolvedValue([
      { ...email, subject: "URGENT deadline" },
      { ...email, id: "m2", threadId: "t2", subject: "Newsletter", unread: false },
    ]);
    const ctx = createTestContext({ moduleId: "emails", mail });

    const result = await runTool(triageEmailsTool, { max_results: 5 }, ctx);

    assertToolOk(result);
    expect(result.text).toContain("URGENT");
    expect(result.text).toContain("URGENT deadline");
    expect(result.text).toContain("Newsletter");
    expect(mail.listMessages).toHaveBeenCalledWith(undefined, 5);
  });

  it("repond a un email et rend l'identifiant envoye", async () => {
    mail.sendReply.mockResolvedValue("sent-1");
    const ctx = createTestContext({ moduleId: "emails", mail });

    const result = await runTool(
      replyEmailTool,
      { email_id: "m1", response_text: "Bonjour" },
      ctx
    );

    assertToolOk(result);
    expect(result.text).toContain("sent-1");
    expect(mail.sendReply).toHaveBeenCalledWith("m1", "Bonjour");
  });

  it("envoie un email neuf et rend l'identifiant envoye", async () => {
    mail.send.mockResolvedValue("sent-2");
    const ctx = createTestContext({ moduleId: "emails", mail });

    const result = await runTool(
      sendEmailTool,
      { to: "x@y.fr", subject: "Objet", body: "Bonjour" },
      ctx
    );

    assertToolOk(result);
    expect(result.text).toContain("sent-2");
    expect(mail.send).toHaveBeenCalledWith({ to: "x@y.fr", subject: "Objet", body: "Bonjour" });
  });

  it("exige destinataire, objet et corps pour envoyer", () => {
    expect(sendEmailTool.params.safeParse({ to: "", subject: "x", body: "y" }).success).toBe(false);
    expect(sendEmailTool.params.safeParse({ to: "x@y.fr", subject: "", body: "y" }).success).toBe(
      false
    );
    expect(sendEmailTool.params.safeParse({ to: "x@y.fr", subject: "x", body: "" }).success).toBe(
      false
    );
    expect(sendEmailTool.params.safeParse({ to: "x@y.fr", subject: "x", body: "y" }).success).toBe(
      true
    );
  });

  it("exige un identifiant et un texte pour repondre", () => {
    expect(replyEmailTool.params.safeParse({ email_id: "", response_text: "x" }).success).toBe(
      false
    );
    expect(replyEmailTool.params.safeParse({ email_id: "m1", response_text: "" }).success).toBe(
      false
    );
  });

  it("declare ses effets : lectures non fiables, envois externes confirmes", () => {
    expect(searchEmailsTool.sideEffect).toBe("read");
    expect(searchEmailsTool.trust).toBe("untrusted");
    expect(triageEmailsTool.sideEffect).toBe("read");
    expect(triageEmailsTool.trust).toBe("untrusted");
    expect(replyEmailTool.sideEffect).toBe("external");
    expect(replyEmailTool.requiresConfirmation).toBeUndefined();
    expect(sendEmailTool.sideEffect).toBe("external");
    expect(sendEmailTool.requiresConfirmation).toBeUndefined();
  });

  it("degrade proprement sans capacite mail", async () => {
    const ctx = createTestContext({ moduleId: "emails" });

    assertToolError(
      await runTool(searchEmailsTool, {}, ctx),
      /capacité ctx\.mail absente/
    );
    assertToolError(
      await runTool(triageEmailsTool, {}, ctx),
      /capacité ctx\.mail absente/
    );
    assertToolError(
      await runTool(replyEmailTool, { email_id: "m1", response_text: "Bonjour" }, ctx),
      /capacité ctx\.mail absente/
    );
    assertToolError(
      await runTool(sendEmailTool, { to: "x@y.fr", subject: "Objet", body: "Bonjour" }, ctx),
      /capacité ctx\.mail absente/
    );
  });

  it("expose un manifeste valide", () => {
    expectValidModule(emailsModule);
    expect(emailsModule.tools?.map((tool) => tool.name)).toEqual(tools.map((tool) => tool.name));
    expect(emailsModule.capabilities).toEqual({});
  });
});

describe("description de l'envoi", () => {
  it("rend le destinataire et un apercu du corps", () => {
    const text = sendEmailTool.describeAction?.({
      to: "a@b.fr",
      subject: "Objet",
      body: "x".repeat(200),
    } as never);

    expect(text).toContain("Envoyer un email a a@b.fr");
    expect(text).toContain("…");
  });
});
