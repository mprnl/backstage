import { beforeEach, describe, expect, it, vi } from "vitest";

const { verifyIdToken } = vi.hoisted(() => ({ verifyIdToken: vi.fn() }));
vi.mock("google-auth-library", () => ({
  OAuth2Client: class {
    verifyIdToken = verifyIdToken;
  },
}));

import { isAuthorizedGmailWebhook } from "../gmail-webhook-auth";

const base = {
  authorization: null,
  token: null,
  url: "https://backstage.mprnl.fr/api/webhooks/gmail",
};

describe("isAuthorizedGmailWebhook", () => {
  beforeEach(() => verifyIdToken.mockReset());

  it("accepte le jeton partage quand il correspond", async () => {
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        token: "secret-ok",
        config: { GMAIL_WEBHOOK_TOKEN: "secret-ok" },
      })
    ).toBe(true);
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        token: "mauvais",
        config: { GMAIL_WEBHOOK_TOKEN: "secret-ok" },
      })
    ).toBe(false);
  });

  it("verifie le jeton OIDC avec l'audience et le compte de service", async () => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => ({
        iss: "https://accounts.google.com",
        email: "pubsub@projet.iam.gserviceaccount.com",
        email_verified: true,
      }),
    });
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        authorization: "Bearer jeton",
        config: {
          GMAIL_WEBHOOK_AUDIENCE: "https://backstage.mprnl.fr/api/webhooks/gmail",
          GMAIL_WEBHOOK_SERVICE_ACCOUNT: "pubsub@projet.iam.gserviceaccount.com",
        },
      })
    ).toBe(true);
    expect(verifyIdToken).toHaveBeenCalledWith({
      idToken: "jeton",
      audience: "https://backstage.mprnl.fr/api/webhooks/gmail",
    });
  });

  it("refuse mauvais compte de service, mauvais emetteur ou erreur de verification", async () => {
    verifyIdToken.mockResolvedValue({
      getPayload: () => ({
        iss: "https://accounts.google.com",
        email: "autre@projet.iam.gserviceaccount.com",
        email_verified: true,
      }),
    });
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        authorization: "Bearer jeton",
        config: {
          GMAIL_WEBHOOK_AUDIENCE: "https://aud.fr",
          GMAIL_WEBHOOK_SERVICE_ACCOUNT: "pubsub@projet.iam.gserviceaccount.com",
        },
      })
    ).toBe(false);
    verifyIdToken.mockResolvedValue({
      getPayload: () => ({ iss: "evil", email: "a@b.c" }),
    });
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        authorization: "Bearer jeton",
        config: { GMAIL_WEBHOOK_AUDIENCE: "https://aud.fr" },
      })
    ).toBe(false);
    verifyIdToken.mockResolvedValue({ getPayload: () => null });
    expect(
      await isAuthorizedGmailWebhook({
        ...base,
        authorization: "Bearer jeton",
        config: { GMAIL_WEBHOOK_AUDIENCE: "https://aud.fr" },
      })
    ).toBe(false);
    expect(await isAuthorizedGmailWebhook({ ...base, config: {} })).toBe(false);
  });
});
