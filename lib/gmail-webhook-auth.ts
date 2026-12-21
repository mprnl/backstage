import { timingSafeEqual } from "node:crypto";

import { OAuth2Client } from "google-auth-library";

import { getConfig } from "@/lib/config";

export interface GmailWebhookAuthInput {
  readonly authorization: string | null;
  readonly token: string | null;
  readonly url: string;
  readonly config?: {
    readonly GMAIL_WEBHOOK_AUDIENCE?: string | undefined;
    readonly GMAIL_WEBHOOK_SERVICE_ACCOUNT?: string | undefined;
    readonly GMAIL_WEBHOOK_TOKEN?: string | undefined;
  };
}

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function defaultAudience(url: string): string {
  const parsed = new URL(url);
  return `${parsed.origin}/api/webhooks/gmail`;
}

/**
 * Verifie une notification Gmail Pub/Sub.
 *
 * Deux modes acceptes : jeton partage configure dans GMAIL_WEBHOOK_TOKEN
 * (header ou query `token`, utile pour un test manuel) ou jeton OIDC Google
 * pousse par Pub/Sub. En OIDC, l'audience doit etre l'URL du webhook ou
 * GMAIL_WEBHOOK_AUDIENCE, et le compte de service doit correspondre a
 * GMAIL_WEBHOOK_SERVICE_ACCOUNT quand il est configure.
 */
export async function isAuthorizedGmailWebhook(
  input: GmailWebhookAuthInput
): Promise<boolean> {
  const config = input.config ?? getConfig();

  const sharedToken = config.GMAIL_WEBHOOK_TOKEN?.trim();
  if (sharedToken && input.token && sameSecret(input.token.trim(), sharedToken)) {
    return true;
  }

  const header = input.authorization?.trim() ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const idToken = header.slice("Bearer ".length).trim();
  if (!idToken) return false;

  const audience =
    config.GMAIL_WEBHOOK_AUDIENCE?.trim() || defaultAudience(input.url);
  try {
    const client = new OAuth2Client();
    const ticket = await client.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    if (!payload) return false;
    const issuer = payload.iss ?? "";
    if (issuer !== "accounts.google.com" && issuer !== "https://accounts.google.com") {
      return false;
    }
    const expectedEmail = config.GMAIL_WEBHOOK_SERVICE_ACCOUNT?.trim().toLowerCase();
    if (expectedEmail) {
      const email = (payload.email ?? "").trim().toLowerCase();
      if (email !== expectedEmail) return false;
    }
    return Boolean(payload.email || payload.sub);
  } catch {
    return false;
  }
}
