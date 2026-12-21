import type { GmailMessage } from "@/lib/types";

export type GmailHeader = { name?: string; value?: string };
export type GmailPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
};
export type GmailMessageRaw = {
  id: string;
  threadId: string;
  payload?: {
    headers?: GmailHeader[];
    parts?: GmailPart[];
    body?: { data?: string };
    mimeType?: string;
  };
  labelIds?: string[];
};

export type GmailThreadRaw = {
  id: string;
  messages?: GmailMessageRaw[];
};

export type GmailListResponse = {
  messages?: { id: string; threadId: string }[];
  threads?: { id: string }[];
  resultSizeEstimate?: number;
  nextPageToken?: string;
};

function decodeBase64Url(input: string): string {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + (4 - (base64.length % 4)) % 4, "=");
  return Buffer.from(padded, "base64").toString("utf-8");
}

export function encodeEmail(raw: string): string {
  return Buffer.from(raw)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function extractHeader(headers: GmailHeader[], name: string): string {
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";
}

// Encodage RFC 2047 pour les headers contenant des caractères non-ASCII.
// Ex: "Validation photos Dina - Pagaille" -> "=?UTF-8?B?VmFsaWRhdGlv...?="
export function encodeRfc2047(value: string): string {
  if (!/[^\x00-\x7F]/.test(value)) return value;
  const encoded = Buffer.from(value, "utf-8").toString("base64");
  return `=?UTF-8?B?${encoded}?=`;
}

// Les emails HTML-only n'ont pas de version texte : on extrait le texte du HTML
// plutôt que de renvoyer un contenu vide ou du HTML brut illisible.
export function extractTextFromHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findBodyPart(
  parts: GmailPart[] | undefined,
  mimeType: string | undefined,
  body: { data?: string } | undefined,
  target: "text/plain" | "text/html"
): string {
  if (mimeType === target && body?.data) return decodeBase64Url(body.data);
  if (!parts) return "";
  for (const part of parts) {
    const found = findBodyPart(part.parts, part.mimeType, part.body, target);
    if (found) return found;
  }
  return "";
}

export function extractBody(
  parts: GmailPart[] | undefined,
  mimeType: string | undefined,
  body: { data?: string } | undefined
): string {
  const plain = findBodyPart(parts, mimeType, body, "text/plain");
  if (plain) return plain;
  const html = findBodyPart(parts, mimeType, body, "text/html");
  return html ? extractTextFromHtml(html) : "";
}

/** Traduit un message Gmail brut en message exploitable (headers + corps). */
export function toGmailMessage(msg: GmailMessageRaw): GmailMessage {
  const headers = msg.payload?.headers ?? [];
  const body = msg.payload
    ? extractBody(msg.payload.parts, msg.payload.mimeType, msg.payload.body)
    : "";
  return {
    id: msg.id,
    threadId: msg.threadId,
    from: extractHeader(headers, "From"),
    to: extractHeader(headers, "To") || undefined,
    subject: extractHeader(headers, "Subject"),
    date: extractHeader(headers, "Date"),
    snippet: body,
    body,
    unread: msg.labelIds?.includes("UNREAD") ?? true,
    messageId: extractHeader(headers, "Message-ID"),
    fromMe: msg.labelIds?.includes("SENT") ?? false,
  };
}
