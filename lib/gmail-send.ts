import { getGmailClient } from "./google-client";
import { googleFetch } from "./google-fetch";
import { invalidateServerCachePattern } from "./server-cache";
import {
  encodeEmail,
  encodeRfc2047,
  extractHeader,
  extractTextFromHtml,
  type GmailMessageRaw,
} from "./gmail-mime";

export type GmailSendOptions = { from?: string; signature?: boolean };

type GmailSendAsEntry = {
  sendAsEmail?: string;
  displayName?: string;
  signature?: string;
  isPrimary?: boolean;
  isDefault?: boolean;
};

type GmailSendAsList = {
  sendAs?: GmailSendAsEntry[];
};

type GmailClient = Awaited<ReturnType<typeof getGmailClient>>;

const GMAIL_SIGNATURE_TTL_MS = 5 * 60 * 1000;
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_SEND_AS_URL = `${GMAIL_API}/settings/sendAs`;

let gmailSendAsCache: { fetchedAt: number; entries: GmailSendAsEntry[] } | null = null;

/**
 * Un envoi change la liste des derniers messages. Le cache de liste vit dans
 * la route `/api/gmail` ; c'est l'ecrivain qui l'invalide, pour qu'un module
 * n'ait pas a connaitre une cle de cache du noyau.
 */
function invalidateGmailListCache(): void {
  invalidateServerCachePattern(/^gmail:list/);
}

/** Vide le cache memoire des signatures (tests ou changement de compte). */
export function invalidateGmailSignatureCache(): void {
  gmailSendAsCache = null;
}

async function loadGmailSendAs(auth: GmailClient): Promise<GmailSendAsEntry[]> {
  if (
    gmailSendAsCache &&
    Date.now() - gmailSendAsCache.fetchedAt < GMAIL_SIGNATURE_TTL_MS
  ) {
    return gmailSendAsCache.entries;
  }
  const response = await googleFetch<GmailSendAsList>(auth, GMAIL_SEND_AS_URL);
  const entries = response?.sendAs ?? [];
  gmailSendAsCache = { fetchedAt: Date.now(), entries };
  return entries;
}

function selectGmailSendAs(
  entries: GmailSendAsEntry[],
  from?: string
): GmailSendAsEntry | undefined {
  if (from) {
    const target = from.toLowerCase();
    const alias = entries.find((entry) => {
      const email = (entry.sendAsEmail ?? "").toLowerCase();
      return email !== "" && target.includes(email);
    });
    if (alias) return alias;
  }
  return (
    entries.find((entry) => entry.isPrimary) ??
    entries.find((entry) => entry.isDefault) ??
    entries[0]
  );
}

/**
 * Signature active du compte Gmail. En cas d'echec (scope manquant, panne,
 * reponse vide), l'envoi continue sans signature : un mail sans signature vaut
 * mieux qu'un mail perdu.
 */
async function resolveGmailSignature(
  auth: GmailClient,
  from?: string
): Promise<string> {
  try {
    const entries = await loadGmailSendAs(auth);
    const raw = selectGmailSendAs(entries, from)?.signature?.trim() ?? "";
    if (!raw) return "";
    return /<[a-z][\s\S]*>/i.test(raw) ? extractTextFromHtml(raw) : raw;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "raison inconnue";
    console.warn(`[gmail] signature indisponible, envoi sans signature : ${reason}`);
    return "";
  }
}

function normalizeSignatureText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function appendGmailSignature(body: string, signature: string): string {
  const clean = signature.trim();
  if (!clean) return body;
  const normalizedSignature = normalizeSignatureText(clean);
  if (
    normalizedSignature &&
    normalizeSignatureText(body).includes(normalizedSignature)
  ) {
    return body;
  }
  return `${body.replace(/\s+$/, "")}\n\n${clean}`;
}

function extractAllEmails(header: string): string[] {
  if (!header) return [];
  return [...header.matchAll(/<([^>]+)>/g)].map((m) => m[1]);
}

function replyRecipients(
  isSent: boolean,
  from: string,
  toHeader: string,
  replyToHeader: string
): string[] {
  let recipients: string[];
  if (isSent && toHeader) {
    // Mail envoye par l'utilisateur : repondre aux destinataires originaux
    recipients = extractAllEmails(toHeader);
  } else if (replyToHeader) {
    // RFC 5322 : Reply-To a priorite
    recipients = extractAllEmails(replyToHeader);
  } else {
    // Cas normal : repondre a l'expediteur
    recipients = extractAllEmails(from);
  }
  // Si aucun email extrait (pas de <...> dans le header), utiliser le header brut
  if (recipients.length === 0) {
    recipients = [isSent && toHeader ? toHeader : from].filter(Boolean);
  }
  return recipients;
}

async function buildGmailReplyPayload(
  emailId: string,
  responseText: string,
  options?: GmailSendOptions
): Promise<{ auth: GmailClient; raw: string; threadId: string }> {
  const auth = await getGmailClient();
  const signature =
    options?.signature === false
      ? ""
      : await resolveGmailSignature(auth, options?.from);

  const original = await googleFetch<GmailMessageRaw>(
    auth,
    `${GMAIL_API}/messages/${emailId}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Reply-To&metadataHeaders=Subject&metadataHeaders=Message-ID&metadataHeaders=References`
  );

  const headers = original.payload?.headers ?? [];
  const from = extractHeader(headers, "From");
  const toHeader = extractHeader(headers, "To");
  const ccHeader = extractHeader(headers, "Cc");
  const replyToHeader = extractHeader(headers, "Reply-To");
  const subject = extractHeader(headers, "Subject");
  const messageId = extractHeader(headers, "Message-ID");
  const references = extractHeader(headers, "References");
  const threadId = original.threadId ?? "";
  const isSent = original.labelIds?.includes("SENT") ?? false;

  const toRecipients = replyRecipients(isSent, from, toHeader, replyToHeader);
  const replySubject = subject.match(/^Re:/i) ? subject : `Re: ${subject}`;

  let raw = "";
  if (options?.from) raw += `From: ${encodeRfc2047(options.from)}\n`;
  raw += `To: ${toRecipients.join(", ")}\n`;
  raw += `Subject: ${encodeRfc2047(replySubject)}\n`;
  // Conserver les CC originaux (sauf l'utilisateur lui-meme dans un mail envoye)
  if (ccHeader) raw += `Cc: ${ccHeader}\n`;
  if (messageId) raw += `In-Reply-To: ${messageId}\n`;
  if (messageId || references) {
    raw += `References: ${references ? `${references} ` : ""}${messageId}\n`;
  }
  raw += `Content-Type: text/plain; charset="UTF-8"\n\n`;
  raw += appendGmailSignature(responseText, signature);
  return { auth, raw, threadId };
}

export async function sendGmailReply(
  emailId: string,
  responseText: string,
  options?: GmailSendOptions
): Promise<string> {
  const { auth, raw, threadId } = await buildGmailReplyPayload(
    emailId,
    responseText,
    options
  );

  const sent = await googleFetch<{ id?: string }>(
    auth,
    `${GMAIL_API}/messages/send`,
    {
      method: "POST",
      body: JSON.stringify({
        threadId,
        raw: encodeEmail(raw),
      }),
    }
  );

  invalidateGmailListCache();
  return sent.id ?? "";
}

/**
 * Cree un brouillon de reponse dans le fil d'origine, sans jamais l'envoyer.
 * Memes en-tetes et meme signature que `sendGmailReply`.
 */
export async function createGmailReplyDraft(
  emailId: string,
  responseText: string,
  options?: GmailSendOptions
): Promise<{ draftId: string; messageId: string; threadId: string }> {
  const { auth, raw, threadId } = await buildGmailReplyPayload(
    emailId,
    responseText,
    options
  );

  const draft = await googleFetch<{
    id?: string;
    message?: { id?: string; threadId?: string };
  }>(auth, `${GMAIL_API}/drafts`, {
    method: "POST",
    body: JSON.stringify({
      message: {
        raw: encodeEmail(raw),
        threadId,
      },
    }),
  });

  return {
    draftId: draft?.id ?? "",
    messageId: draft?.message?.id ?? "",
    threadId: draft?.message?.threadId || threadId,
  };
}

export async function sendGmailMessage(
  to: string,
  subject: string,
  body: string,
  options?: GmailSendOptions
): Promise<string> {
  const auth = await getGmailClient();
  const signature =
    options?.signature === false
      ? ""
      : await resolveGmailSignature(auth, options?.from);
  const content = appendGmailSignature(body, signature);

  const fromHeader = options?.from ? `From: ${encodeRfc2047(options.from)}\n` : "";
  const raw = `${fromHeader}To: ${to}\nSubject: ${encodeRfc2047(subject)}\nContent-Type: text/plain; charset="UTF-8"\n\n${content}`;

  const sent = await googleFetch<{ id?: string }>(
    auth,
    `${GMAIL_API}/messages/send`,
    {
      method: "POST",
      body: JSON.stringify({
        raw: encodeEmail(raw),
      }),
    }
  );

  invalidateGmailListCache();
  return sent.id ?? "";
}
