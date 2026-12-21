import { NextResponse } from "next/server";

import { isAuthorizedGmailWebhook } from "@/lib/gmail-webhook-auth";
import { createModuleContext } from "@/lib/kernel/context";
import { registry } from "@/lib/kernel/registry";
import { initializeKernelRuntime } from "@/lib/kernel/runtime";
import { serverLog } from "@/lib/logger";

export const runtime = "nodejs";

/**
 * Webhook Gmail Pub/Sub.
 *
 * Verifie l'autorisation (jeton partage ou OIDC Google), puis declenche le
 * job email-assistant. Le job porte son propre verrou et son idempotence :
 * un doublon Pub/Sub ou un passage concurrent avec le cron ne cree ni doublon
 * ni action en double. Repond 204 pour acquitter la notification.
 */
export async function POST(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const authorized = await isAuthorizedGmailWebhook({
    authorization: request.headers.get("authorization"),
    token: url.searchParams.get("token"),
    url: request.url,
  });
  if (!authorized) {
    return NextResponse.json({ error: "Non autorise" }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Payload invalide" }, { status: 400 });
  }
  const message = (payload as { message?: { data?: unknown } } | null)?.message;
  if (!message || typeof message.data !== "string" || !message.data.trim()) {
    return NextResponse.json({ error: "Notification invalide" }, { status: 400 });
  }

  const entry = registry.job("email-assistant");
  if (!entry) {
    return NextResponse.json({ error: "Job inconnu" }, { status: 404 });
  }

  try {
    initializeKernelRuntime();
    await entry.job.handler(createModuleContext(entry.moduleId));
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    void serverLog("webhook/gmail", "error", "Echec de la notification Gmail", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
