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
  let encoded = Buffer.from(raw)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_");
  while (encoded.endsWith("=")) encoded = encoded.slice(0, -1);
  return encoded;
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

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&nbsp;": " ",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|nbsp|lt|gt|quot|#39);/gi, (entity) => {
    return ENTITIES[entity.toLowerCase()] ?? entity;
  });
}

function isBlockCloseTag(tag: string): boolean {
  return /^<\/(?:p|div|tr|li|h[1-6]|table)(?:\s[^>]*)?>$/i.test(tag);
}

// Les emails HTML-only n'ont pas de version texte : on extrait le texte du HTML
// plutôt que de renvoyer un contenu vide ou du HTML brut illisible.
export function extractTextFromHtml(html: string): string {
  const lower = html.toLowerCase();
  const chunks: string[] = [];
  let index = 0;

  while (index < html.length) {
    const lt = html.indexOf("<", index);
    if (lt < 0) {
      chunks.push(html.slice(index));
      break;
    }
    chunks.push(html.slice(index, lt));

    const isStyle = lower.startsWith("<style", lt);
    const isScript = lower.startsWith("<script", lt);
    if (isStyle || isScript) {
      const closingTag = isStyle ? "</style" : "</script";
      const openEnd = html.indexOf(">", lt);
      if (openEnd < 0) break;
      const closeStart = lower.indexOf(closingTag, openEnd + 1);
      if (closeStart < 0) break;
      const closeEnd = html.indexOf(">", closeStart);
      index = closeEnd < 0 ? html.length : closeEnd + 1;
      continue;
    }

    const gt = html.indexOf(">", lt);
    if (gt < 0) {
      chunks.push(html.slice(lt));
      break;
    }
    const tag = html.slice(lt, gt + 1);
    const tagLower = tag.toLowerCase();
    if (tagLower === "<br>" || tagLower.startsWith("<br ") || tagLower.startsWith("<br/")) {
      chunks.push("\n");
    } else if (isBlockCloseTag(tag)) {
      chunks.push("\n");
    }
    index = gt + 1;
  }

  const lines = decodeEntities(chunks.join(""))
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim());

  const result: string[] = [];
  for (const line of lines) {
    if (line === "" && result.at(-1) === "") continue;
    result.push(line);
  }
  return result.join("\n").replace(/^\n+|\n+$/g, "").trim();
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
