import type { GmailMessage, GmailThread } from "@/lib/types";
import { googleFetch } from "./google-fetch";
import { getGmailClient } from "./google-client";
import {
  toGmailMessage,
  type GmailMessageRaw,
  type GmailThreadRaw,
  type GmailListResponse,
} from "./gmail-mime";

// Gmail compte 10 unites de quota par fil complet. Envoyer 200 requetes d'un
// coup depassait le quota par utilisateur et faisait echouer le scan ; quatre
// requetes a la fois restent sous le plafond et laissent le retry 429 agir.
const GMAIL_FETCH_CONCURRENCY = 4;
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

async function settleWithConcurrency<T, R>(
  items: readonly T[],
  worker: (item: T) => Promise<R>,
  limit = GMAIL_FETCH_CONCURRENCY
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let cursor = 0;

  async function run(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      const item = items[index];
      if (item === undefined) continue;
      try {
        results[index] = { status: "fulfilled", value: await worker(item) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => run())
  );
  return results;
}

function gmailTimestamp(date: string): number {
  const parsed = Date.parse(date);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function compareGmailMessages(a: GmailMessage, b: GmailMessage): number {
  const ta = gmailTimestamp(a.date);
  const tb = gmailTimestamp(b.date);
  if (ta !== tb) return tb - ta;
  // Dates identiques ou illisibles : l'ID departage.
  return a.id.localeCompare(b.id);
}

function compareGmailThreads(a: GmailThread, b: GmailThread): number {
  const first = a.messages[0];
  const second = b.messages[0];
  const ta = first ? gmailTimestamp(first.date) : Number.NEGATIVE_INFINITY;
  const tb = second ? gmailTimestamp(second.date) : Number.NEGATIVE_INFINITY;
  if (ta !== tb) return tb - ta;
  return a.id.localeCompare(b.id);
}

export async function fetchGmailMessages(
  query?: string,
  maxResults = 10
): Promise<GmailMessage[]> {
  const auth = await getGmailClient();

  // Pagination : l'API Gmail trie les resultats par pertinence quand une query
  // est fournie, donc on pagine pour recuperer jusqu'a `maxResults` messages
  // puis on trie par date cote client. Cela evite de rater les mails recents
  // noyes par des messages plus "pertinents" mais plus anciens.
  const collected: { id: string; threadId: string }[] = [];
  let pageToken: string | undefined;
  const pageSize = Math.min(Math.max(maxResults, 1), 100);
  while (collected.length < maxResults) {
    const params = new URLSearchParams({
      userId: "me",
      maxResults: String(Math.min(pageSize, maxResults - collected.length)),
    });
    if (query) params.set("q", query);
    if (pageToken) params.set("pageToken", pageToken);

    const list = await googleFetch<GmailListResponse>(
      auth,
      `${GMAIL_API}/messages?${params.toString()}`
    );
    const page = list.messages ?? [];
    collected.push(...page);
    pageToken = list.nextPageToken;
    if (!pageToken || page.length === 0) break;
  }

  const messages = collected.slice(0, maxResults);

  const results = await settleWithConcurrency(
    messages,
    async ({ id }) => {
      const msg = await googleFetch<GmailMessageRaw>(
        auth,
        `${GMAIL_API}/messages/${id}?format=full`
      );
      return toGmailMessage(msg);
    }
  );

  const fulfilled = results
    .filter((r) => r.status === "fulfilled")
    .map((r) => (r as { status: "fulfilled"; value: GmailMessage }).value);

  // Un message dont le MIME ne se decode pas est ignore seul : les autres
  // restent exploitables. On le signale sans exposer son contenu.
  const rejected = results.length - fulfilled.length;
  if (rejected > 0) {
    console.warn(`[gmail] ${rejected} message(s) illisible(s) ignore(s)`);
  }

  // Tri deterministe : Gmail ne garantit pas l'ordre de /messages. Deux appels
  // identiques doivent selectionner le meme lot.
  return fulfilled.sort(compareGmailMessages);
}

/**
 * Fils complets correspondant a une recherche Gmail.
 *
 * Gmail cherche dans un fil : une reponse sans mot-cle (« c'est ok pour
 * vendredi ») est donc ramenee avec la demande qui l'a declenchee. Chaque fil
 * arrive avec tous ses messages, du plus recent au plus ancien.
 */
export async function fetchGmailThreads(
  query?: string,
  maxThreads = 100
): Promise<GmailThread[]> {
  const auth = await getGmailClient();

  const collected: { id: string }[] = [];
  let pageToken: string | undefined;
  const pageSize = Math.min(Math.max(maxThreads, 1), 100);
  while (collected.length < maxThreads) {
    const params = new URLSearchParams({
      userId: "me",
      maxResults: String(Math.min(pageSize, maxThreads - collected.length)),
    });
    if (query) params.set("q", query);
    if (pageToken) params.set("pageToken", pageToken);

    const list = await googleFetch<GmailListResponse>(
      auth,
      `${GMAIL_API}/threads?${params.toString()}`
    );
    const page = list.threads ?? [];
    collected.push(...page);
    pageToken = list.nextPageToken;
    if (!pageToken || page.length === 0) break;
  }

  const results = await settleWithConcurrency(
    collected.slice(0, maxThreads),
    async ({ id }) => {
      const raw = await googleFetch<GmailThreadRaw>(
        auth,
        `${GMAIL_API}/threads/${id}?format=full`
      );
      const messages = (raw.messages ?? []).map(toGmailMessage);
      return {
        id: raw.id || id,
        messages: messages.sort(compareGmailMessages),
      };
    }
  );

  const threads = results
    .filter((r) => r.status === "fulfilled")
    .map((r) => (r as { status: "fulfilled"; value: GmailThread }).value)
    .filter((thread) => thread.messages.length > 0);

  const rejected = results.length - threads.length;
  if (rejected > 0) {
    console.warn(`[gmail] ${rejected} fil(s) illisible(s) ignore(s)`);
  }

  // Aucun fil lisible alors que Gmail a repondu : ne pas renvoyer une liste
  // vide, qui ferait dire au scan « aucun fil trouve » et masquerait un quota
  // ou une panne d'API.
  const failed = results.filter((r) => r.status === "rejected").length;
  if (threads.length === 0 && failed > 0) {
    const first = results.find(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );
    const reason =
      first?.reason instanceof Error ? first.reason.message : "raison inconnue";
    throw new Error(
      `Aucun fil Gmail lisible (${failed} echec(s) sur ${results.length}) : ${reason}`
    );
  }

  return threads.sort(compareGmailThreads);
}

/**
 * Fil complet par identifiant.
 *
 * Un module ne joint jamais l'API Gmail directement : il demande l'identifiant,
 * le noyau rend un fil deja trie, ou `null` s'il n'existe pas.
 */
export async function fetchGmailThread(
  threadId: string
): Promise<GmailThread | null> {
  const auth = await getGmailClient();
  const raw = await googleFetch<GmailThreadRaw | null>(
    auth,
    `${GMAIL_API}/threads/${encodeURIComponent(threadId)}?format=full`
  );
  const messages = (raw?.messages ?? []).map(toGmailMessage);
  if (!raw || messages.length === 0) return null;
  return { id: raw.id || threadId, messages: messages.sort(compareGmailMessages) };
}

/** Message complet par identifiant, ou `null` s'il n'existe pas. */
export async function fetchGmailMessage(
  messageId: string
): Promise<GmailMessage | null> {
  const auth = await getGmailClient();
  const raw = await googleFetch<GmailMessageRaw | null>(
    auth,
    `${GMAIL_API}/messages/${encodeURIComponent(messageId)}?format=full`
  );
  return raw ? toGmailMessage(raw) : null;
}

export interface GmailWatch {
  readonly historyId: string;
  readonly expiration: string;
}

/** Active Gmail watch vers un topic Pub/Sub et rend son expiration ISO. */
export async function watchGmail(topicName: string): Promise<GmailWatch> {
  const trimmed = topicName.trim();
  if (!trimmed) throw new Error("Topic Pub/Sub Gmail manquant");
  const auth = await getGmailClient();
  const raw = await googleFetch<{ historyId?: string; expiration?: string }>(
    auth,
    `${GMAIL_API}/watch`,
    {
      method: "POST",
      body: JSON.stringify({ topicName: trimmed }),
    }
  );
  const historyId = raw?.historyId?.trim();
  const expirationMs = Number(raw?.expiration);
  if (!historyId || !Number.isFinite(expirationMs)) {
    throw new Error("Reponse Gmail watch invalide");
  }
  return { historyId, expiration: new Date(expirationMs).toISOString() };
}
