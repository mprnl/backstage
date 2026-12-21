import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../google-client", () => ({
  getCalendarClient: () => Promise.resolve({ credentials: { access_token: "tok" } }),
  getGmailClient: () => Promise.resolve({ credentials: { access_token: "tok" } }),
}));

import {
  extractBody,
  createGoogleCalendarEvent,
  fetchGmailMessages,
  fetchGmailThreads,
  fetchGmailThread,
  fetchGmailMessage,
  sendGmailReply,
  sendGmailMessage,
  updateGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  fetchGoogleCalendarEvents,
  invalidateGmailSignatureCache,
  createGmailReplyDraft,
} from "../google-actions";
import { jsonResponse, withHttpDouble, type HttpDoubleRoute } from "@/lib/http-double";

const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");
const CALENDAR_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

async function captureEventBody(start: string, end: string) {
  let captured:
    | {
        start: { dateTime?: string; date?: string; timeZone?: string };
        end: { dateTime?: string; date?: string; timeZone?: string };
      }
    | undefined;

  await withHttpDouble(
    [
      {
        match: CALENDAR_URL,
        response: (_url, init) => {
          captured = JSON.parse(String(init.body));
          return jsonResponse({ id: "evt-1" });
        },
      },
    ],
    async () => {
      await createGoogleCalendarEvent("Réunion", start, end);
    }
  );

  if (!captured) throw new Error("le port HTTP n'a pas été appelé");
  return captured;
}

describe("extractBody", () => {
  it("renvoie le corps direct pour un email text/plain mono-part", () => {
    expect(extractBody(undefined, "text/plain", { data: b64("Bonjour Noann") })).toBe("Bonjour Noann");
  });

  it("extrait le texte d'un email HTML-only mono-part (pas de version texte)", () => {
    const html = "<html><body><p>Salut,</p><p>Rendez-vous demain à 14h.</p></body></html>";
    expect(extractBody(undefined, "text/html", { data: b64(html) })).toBe("Salut,\nRendez-vous demain à 14h.");
  });

  it("priorise la version texte quand les deux existent", () => {
    const parts = [
      { mimeType: "text/plain", body: { data: b64("Version texte") } },
      { mimeType: "text/html", body: { data: b64("<p>Version HTML</p>") } },
    ];
    expect(extractBody(parts, "multipart/alternative", undefined)).toBe("Version texte");
  });

  it("trouve le HTML dans des parts imbriquées (multipart/related)", () => {
    const parts = [
      {
        mimeType: "multipart/related",
        parts: [
          { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64("<p>Nested</p>") } }] },
        ],
      },
    ];
    expect(extractBody(parts, "multipart/mixed", undefined)).toBe("Nested");
  });

  it("supprime style/script et normalise les sauts de ligne du HTML", () => {
    const html = "<style>.x{color:red}</style><script>alert(1)</script><div>A<br>B</div>";
    expect(extractBody(undefined, "text/html", { data: b64(html) })).toBe("A\nB");
  });

  it("décode les entités HTML courantes", () => {
    const html = "<p>a &amp; b &lt;c&gt; &nbsp; &quot;d&quot;</p>";
    expect(extractBody(undefined, "text/html", { data: b64(html) })).toBe('a & b <c> "d"');
  });

  it("retourne une chaîne vide quand il n'y a aucun contenu", () => {
    expect(extractBody(undefined, "text/html", undefined)).toBe("");
    expect(extractBody([{ mimeType: "image/png", body: { data: b64("img") } }], "multipart/mixed", undefined)).toBe("");
  });
});

describe("fetchGmailMessages — tri deterministe et messages illisibles", () => {
  type Listed = { id: string; date: string };

  function gmailRoutes(list: Listed[], broken: string[] = []): HttpDoubleRoute[] {
    return [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages/,
        response: (input) => {
          if (input.includes("/messages?")) {
            return jsonResponse({ messages: list.map((m) => ({ id: m.id })) });
          }
          const id = /\/messages\/([^?]+)\?format=full/.exec(input)?.[1] ?? "";
          if (broken.includes(id)) {
            // Reponse MIME inexploitable : le message doit etre isole, pas le lot.
            return new Response("<html>erreur serveur</html>", { status: 500 });
          }
          const entry = list.find((m) => m.id === id);
          if (!entry) return new Response("not found", { status: 404 });
          return jsonResponse({
            id,
            threadId: `t-${id}`,
            labelIds: ["INBOX"],
            payload: {
              mimeType: "text/plain",
              headers: [
                { name: "From", value: "expediteur@exemple.fr" },
                { name: "Subject", value: `Sujet ${id}` },
                { name: "Date", value: entry.date },
              ],
              body: { data: b64(`corps ${id}`) },
            },
          });
        },
      },
    ];
  }

  it("trie par date decroissante, quel que soit l'ordre de l'API", async () => {
    const routes = gmailRoutes([
      { id: "vieux", date: "Mon, 09 Nov 2026 08:00:00 +0000" },
      { id: "recent", date: "Wed, 11 Nov 2026 18:00:00 +0000" },
      { id: "milieu", date: "Tue, 10 Nov 2026 12:00:00 +0000" },
    ]);

    const messages = await withHttpDouble(routes, () => fetchGmailMessages(undefined, 10));

    expect(messages.map((m) => m.id)).toEqual(["recent", "milieu", "vieux"]);
  });

  it("isole un message illisible sans faire echouer le lot", async () => {
    const list: Listed[] = [
      { id: "m1", date: "Tue, 10 Nov 2026 12:00:00 +0000" },
      { id: "casse", date: "Tue, 10 Nov 2026 11:00:00 +0000" },
      { id: "m2", date: "Tue, 10 Nov 2026 10:00:00 +0000" },
    ];
    const routes = gmailRoutes(list, ["casse"]);

    const messages = await withHttpDouble(routes, () => fetchGmailMessages(undefined, 10));

    expect(messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(messages.find((m) => m.id === "casse")).toBeUndefined();
    expect(messages.every((m) => m.subject.startsWith("Sujet"))).toBe(true);
  });

  it("renvoie la meme selection pour deux appels identiques", async () => {
    const list: Listed[] = [
      { id: "a", date: "Tue, 10 Nov 2026 12:00:00 +0000" },
      { id: "b", date: "Tue, 10 Nov 2026 12:00:00 +0000" },
      { id: "c", date: "Tue, 10 Nov 2026 09:00:00 +0000" },
    ];
    const routes = gmailRoutes(list);

    const { first, second } = await withHttpDouble(routes, async () => {
      const first = await fetchGmailMessages(undefined, 10);
      const second = await fetchGmailMessages(undefined, 10);
      return { first, second };
    });

    expect(first.map((m) => m.id)).toEqual(second.map((m) => m.id));
  });

  it("renvoie une liste vide quand Gmail ne trouve aucun message", async () => {
    const routes = gmailRoutes([]);

    await expect(
      withHttpDouble(routes, () => fetchGmailMessages("inexistant", 10))
    ).resolves.toEqual([]);
  });
});

describe("fetchGmailThreads — fils complets", () => {
  type Thread = { id: string; messageIds: string[]; dates: string[] };

  function threadRoutes(threads: Thread[], broken: string[] = []): HttpDoubleRoute[] {
    return [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads/,
        response: (input) => {
          if (input.includes("/threads?")) {
            return jsonResponse({ threads: threads.map((t) => ({ id: t.id })) });
          }
          const id = /\/threads\/([^?]+)\?format=full/.exec(input)?.[1] ?? "";
          if (broken.includes(id)) return new Response("boom", { status: 500 });
          const thread = threads.find((t) => t.id === id);
          if (!thread) return new Response("not found", { status: 404 });
          return jsonResponse({
            id,
            messages: thread.messageIds.map((messageId, index) => ({
              id: messageId,
              threadId: id,
              labelIds: ["INBOX"],
              payload: {
                mimeType: "text/plain",
                headers: [
                  { name: "From", value: "presse@salle.fr" },
                  { name: "Subject", value: `Demande ${id}` },
                  { name: "Date", value: thread.dates[index] },
                ],
                body: { data: b64(`corps ${messageId}`) },
              },
            })),
          });
        },
      },
    ];
  }

  it("ramene tous les messages d'un fil, du plus recent au plus ancien", async () => {
    const routes = threadRoutes([
      {
        id: "t1",
        messageIds: ["demande", "reponse"],
        dates: ["Mon, 09 Nov 2026 08:00:00 +0000", "Tue, 10 Nov 2026 18:00:00 +0000"],
      },
    ]);

    const threads = await withHttpDouble(routes, () => fetchGmailThreads("accreditation", 10));

    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages.map((m) => m.id)).toEqual(["reponse", "demande"]);
    expect(threads[0]?.messages[0]?.body).toBe("corps reponse");
  });

  it("trie les fils par message le plus recent", async () => {
    const routes = threadRoutes([
      { id: "vieux", messageIds: ["v1"], dates: ["Mon, 02 Nov 2026 08:00:00 +0000"] },
      { id: "recent", messageIds: ["r1", "r2"], dates: ["Tue, 10 Nov 2026 09:00:00 +0000", "Wed, 11 Nov 2026 09:00:00 +0000"] },
    ]);

    const threads = await withHttpDouble(routes, () => fetchGmailThreads("photo", 10));

    expect(threads.map((t) => t.id)).toEqual(["recent", "vieux"]);
  });

  it("isole un fil illisible sans faire echouer le lot", async () => {
    const routes = threadRoutes(
      [
        { id: "ok", messageIds: ["a"], dates: ["Tue, 10 Nov 2026 09:00:00 +0000"] },
        { id: "casse", messageIds: ["b"], dates: ["Tue, 10 Nov 2026 10:00:00 +0000"] },
      ],
      ["casse"]
    );

    const threads = await withHttpDouble(routes, () => fetchGmailThreads("photo", 10));

    expect(threads.map((t) => t.id)).toEqual(["ok"]);
  });

  it("retente un 429 de quota au lieu d'abandonner le fil", async () => {
    let threadCalls = 0;
    const routes: HttpDoubleRoute[] = [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads/,
        response: (input) => {
          if (input.includes("/threads?")) {
            return jsonResponse({ threads: [{ id: "t1" }] });
          }
          threadCalls += 1;
          if (threadCalls === 1) {
            return new Response("rateLimitExceeded", {
              status: 429,
              headers: { "retry-after": "0" },
            });
          }
          return jsonResponse({
            id: "t1",
            messages: [
              {
                id: "m1",
                threadId: "t1",
                labelIds: ["INBOX"],
                payload: {
                  mimeType: "text/plain",
                  headers: [{ name: "Date", value: "Tue, 10 Nov 2026 09:00:00 +0000" }],
                  body: { data: b64("corps") },
                },
              },
            ],
          });
        },
      },
    ];

    const threads = await withHttpDouble(routes, () =>
      fetchGmailThreads("photo", 1)
    );

    expect(threadCalls).toBe(2);
    expect(threads.map((t) => t.id)).toEqual(["t1"]);
  });

  it("retente un 403 de quota Gmail (unites par minute)", async () => {
    let threadCalls = 0;
    const routes: HttpDoubleRoute[] = [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads/,
        response: (input) => {
          if (input.includes("/threads?")) {
            return jsonResponse({ threads: [{ id: "t1" }] });
          }
          threadCalls += 1;
          if (threadCalls === 1) {
            return jsonResponse(
              {
                error: {
                  code: 403,
                  message:
                    "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com'.",
                },
              },
              { status: 403, headers: { "retry-after": "0" } }
            );
          }
          return jsonResponse({
            id: "t1",
            messages: [
              {
                id: "m1",
                threadId: "t1",
                labelIds: ["INBOX"],
                payload: {
                  mimeType: "text/plain",
                  headers: [{ name: "Date", value: "Tue, 10 Nov 2026 09:00:00 +0000" }],
                  body: { data: b64("corps") },
                },
              },
            ],
          });
        },
      },
    ];

    const threads = await withHttpDouble(routes, () =>
      fetchGmailThreads("photo", 1)
    );

    expect(threadCalls).toBe(2);
    expect(threads.map((t) => t.id)).toEqual(["t1"]);
  });

  it("ne lit pas plus de quatre fils en parallele", async () => {
    const ids = Array.from({ length: 12 }, (_, index) => `t${index}`);
    let inFlight = 0;
    let maxInFlight = 0;

    const routes: HttpDoubleRoute[] = [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/threads/,
        response: async (input) => {
          if (input.includes("/threads?")) {
            return jsonResponse({ threads: ids.map((id) => ({ id })) });
          }
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 2));
          inFlight -= 1;
          const id = /\/threads\/([^?]+)\?format=full/.exec(input)?.[1] ?? "";
          return jsonResponse({
            id,
            messages: [
              {
                id: `${id}-m1`,
                threadId: id,
                labelIds: ["INBOX"],
                payload: {
                  mimeType: "text/plain",
                  headers: [{ name: "Date", value: "Tue, 10 Nov 2026 09:00:00 +0000" }],
                  body: { data: b64("corps") },
                },
              },
            ],
          });
        },
      },
    ];

    const threads = await withHttpDouble(routes, () =>
      fetchGmailThreads("photo", ids.length)
    );

    expect(threads).toHaveLength(ids.length);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(maxInFlight).toBeGreaterThan(1);
  });

  it("echoue clairement quand tous les fils sont illisibles", async () => {
    const routes = threadRoutes(
      [{ id: "casse", messageIds: ["b"], dates: ["Tue, 10 Nov 2026 10:00:00 +0000"] }],
      ["casse"]
    );

    await expect(
      withHttpDouble(routes, () => fetchGmailThreads("photo", 10))
    ).rejects.toThrow(/Aucun fil Gmail lisible/);
  });

  it("renvoie une liste vide quand Gmail ne trouve aucun fil", async () => {
    await expect(
      withHttpDouble(threadRoutes([]), () => fetchGmailThreads("inexistant", 10))
    ).resolves.toEqual([]);
  });
});

describe("createGoogleCalendarEvent — fuseau horaire", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("ajoute le fuseau local pour une dateHeure naïve (sans décalage)", async () => {
    const body = await captureEventBody("2026-08-22T17:00:00", "2026-08-22T18:00:00");
    expect(body.start).toEqual({
      dateTime: "2026-08-22T17:00:00",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    });
    expect(body.end.timeZone).toBeDefined();
  });

  it("laisse intacte une dateHeure avec décalage explicite (Z)", async () => {
    const body = await captureEventBody("2026-08-22T17:00:00Z", "2026-08-22T18:00:00Z");
    expect(body.start).toEqual({ dateTime: "2026-08-22T17:00:00Z" });
    expect(body.end).toEqual({ dateTime: "2026-08-22T18:00:00Z" });
  });

  it("laisse intacte une dateHeure avec décalage +02:00", async () => {
    const body = await captureEventBody("2026-08-22T17:00:00+02:00", "2026-08-22T18:00:00+02:00");
    expect(body.start).toEqual({ dateTime: "2026-08-22T17:00:00+02:00" });
  });

  it("conserve le format jour-entier (all-day) sans timeZone", async () => {
    const body = await captureEventBody("2026-08-22", "2026-08-23");
    expect(body.start).toEqual({ date: "2026-08-22" });
    expect(body.end).toEqual({ date: "2026-08-23" });
  });
});

function rawMessage(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    threadId: `t-${id}`,
    labelIds: ["INBOX"],
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "From", value: "presse@salle.fr" },
        { name: "Subject", value: `Sujet ${id}` },
        { name: "Date", value: "Tue, 10 Nov 2026 12:00:00 +0000" },
      ],
      body: { data: b64(`corps ${id}`) },
    },
    ...overrides,
  };
}

describe("lecture d'un fil et d'un message", () => {
  it("rend un fil trie par date", async () => {
    const routes: HttpDoubleRoute[] = [
      {
        match: /threads\/t1/,
        response: () =>
          jsonResponse({
            id: "t1",
            messages: [
              rawMessage("vieux", {
                payload: {
                  mimeType: "text/plain",
                  headers: [
                    { name: "Date", value: "Mon, 09 Nov 2026 08:00:00 +0000" },
                    { name: "Subject", value: "Ancien" },
                  ],
                  body: { data: b64("ancien") },
                },
              }),
              rawMessage("recent"),
            ],
          }),
      },
    ];

    const thread = await withHttpDouble(routes, () => fetchGmailThread("t1"));

    expect(thread?.id).toBe("t1");
    expect(thread?.messages.map((m) => m.id)).toEqual(["recent", "vieux"]);
  });

  it("rend null pour un fil vide ou inconnu", async () => {
    const routes: HttpDoubleRoute[] = [
      { match: /threads\/vide/, response: () => jsonResponse({ id: "vide", messages: [] }) },
      { match: /threads\/absent/, response: () => jsonResponse(null) },
    ];

    await expect(withHttpDouble(routes, () => fetchGmailThread("vide"))).resolves.toBeNull();
    await expect(withHttpDouble(routes, () => fetchGmailThread("absent"))).resolves.toBeNull();
  });

  it("rend un message complet, ou null s'il est absent", async () => {
    const routes: HttpDoubleRoute[] = [
      { match: /messages\/m1\?format=full/, response: () => jsonResponse(rawMessage("m1")) },
      { match: /messages\/absent\?format=full/, response: () => jsonResponse(null) },
    ];

    const message = await withHttpDouble(routes, () => fetchGmailMessage("m1"));
    expect(message).toMatchObject({ id: "m1", subject: "Sujet m1", body: "corps m1" });

    await expect(withHttpDouble(routes, () => fetchGmailMessage("absent"))).resolves.toBeNull();
  });
});

describe("envoi Gmail", () => {
  it("repond aux destinataires d'un mail envoye, avec les en-tetes d'origine", async () => {
    let sentBody: { threadId?: string; raw?: string } | undefined;
    const routes: HttpDoubleRoute[] = [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages/,
        response: (input, init) => {
          if (input.endsWith("/messages/send")) {
            sentBody = JSON.parse(String(init.body));
            return jsonResponse({ id: "envoye-1" });
          }
          return jsonResponse({
            id: "orig",
            threadId: "t1",
            labelIds: ["SENT"],
            payload: {
              headers: [
                { name: "From", value: "moi@example.com" },
                { name: "To", value: "Salle <salle@example.com>, Presse <presse@example.com>" },
                { name: "Cc", value: "cc@example.com" },
                { name: "Subject", value: "Validation photos Dina" },
                { name: "Message-ID", value: "<msg@example.com>" },
                { name: "References", value: "<ref@example.com>" },
              ],
            },
          });
        },
      },
    ];

    const id = await withHttpDouble(routes, () => sendGmailReply("orig", "Merci"));

    expect(id).toBe("envoye-1");
    expect(sentBody?.threadId).toBe("t1");
    const raw = Buffer.from(sentBody?.raw ?? "", "base64").toString("utf-8");
    expect(raw).toContain("To: salle@example.com, presse@example.com");
    expect(raw).toContain("Cc: cc@example.com");
    expect(raw).toContain("In-Reply-To: <msg@example.com>");
    expect(raw).toContain("References: <ref@example.com> <msg@example.com>");
    expect(raw).toContain("Subject: Re: Validation photos Dina");
    expect(raw).toContain("Merci");
  });

  it("encode un sujet non ASCII et un destinataire sans chevrons", async () => {
    let sentBody: { raw?: string } | undefined;
    const routes: HttpDoubleRoute[] = [
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/messages/,
        response: (input, init) => {
          if (input.endsWith("/messages/send")) {
            sentBody = JSON.parse(String(init.body));
            return jsonResponse({});
          }
          return jsonResponse({
            id: "orig",
            threadId: "t1",
            payload: {
              headers: [
                { name: "From", value: "expediteur@example.com" },
                { name: "Subject", value: "Accréditation" },
              ],
            },
          });
        },
      },
    ];

    const id = await withHttpDouble(routes, () => sendGmailReply("orig", "Ok"));

    expect(id).toBe("");
    const raw = Buffer.from(sentBody?.raw ?? "", "base64").toString("utf-8");
    expect(raw).toContain("To: expediteur@example.com");
    expect(raw).toContain("Subject: =?UTF-8?B?");
  });

  it("envoie un message simple et rend son identifiant", async () => {
    let sentBody: { raw?: string } | undefined;
    const routes: HttpDoubleRoute[] = [
      {
        match: /messages\/send/,
        response: (_input, init) => {
          sentBody = JSON.parse(String(init.body));
          return jsonResponse({ id: "envoye-2" });
        },
      },
    ];

    const id = await withHttpDouble(routes, () =>
      sendGmailMessage("dest@example.com", "Hello", "Corps")
    );

    expect(id).toBe("envoye-2");
    const raw = Buffer.from(sentBody?.raw ?? "", "base64").toString("utf-8");
    expect(raw).toContain("To: dest@example.com");
    expect(raw).toContain("Subject: Hello");
    expect(raw).toContain("Corps");
  });
});

describe("signature Gmail des envois", () => {
  const SEND_AS_URL =
    "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs";

  type SendAsEntry = {
    sendAsEmail: string;
    signature?: string;
    isPrimary?: boolean;
    isDefault?: boolean;
  };

  function sendingRoutes(options: {
    sendAs?: SendAsEntry[];
    sendAsStatus?: number;
    sentId?: string;
  } = {}) {
    let sentBody: { raw?: string; threadId?: string } | undefined;
    let sendAsCalls = 0;
    const routes: HttpDoubleRoute[] = [
      {
        match: SEND_AS_URL,
        response: () => {
          sendAsCalls += 1;
          if (options.sendAsStatus) {
            return new Response("boom", { status: options.sendAsStatus });
          }
          return jsonResponse({ sendAs: options.sendAs ?? [] });
        },
      },
      {
        match: /^https:\/\/gmail\.googleapis\.com\/gmail\/v1\/users\/me\/(messages|drafts)/,
        response: (input, init) => {
          if (input.endsWith("/messages/send")) {
            sentBody = JSON.parse(String(init.body));
            return jsonResponse({ id: options.sentId ?? "envoye-sig" });
          }
          return jsonResponse({
            id: "orig",
            threadId: "t1",
            payload: {
              headers: [
                { name: "From", value: "presse@salle.fr" },
                { name: "Subject", value: "Sujet" },
              ],
            },
          });
        },
      },
    ];
    return { routes, sent: () => sentBody, sendAsCalls: () => sendAsCalls };
  }

  function decodeRaw(body?: { raw?: string }): string {
    return Buffer.from(body?.raw ?? "", "base64").toString("utf-8");
  }

  beforeEach(() => {
    invalidateGmailSignatureCache();
  });

  it("ajoute la signature du compte primaire, en ignorant les alias", async () => {
    const double = sendingRoutes({
      sendAs: [
        { sendAsEmail: "alias@mprnl.fr", signature: "Signature alias" },
        {
          sendAsEmail: "moi@mprnl.fr",
          signature: "Mattia\nRapstar",
          isPrimary: true,
        },
      ],
    });

    const id = await withHttpDouble(double.routes, () =>
      sendGmailReply("orig", "Merci")
    );

    expect(id).toBe("envoye-sig");
    const raw = decodeRaw(double.sent());
    expect(raw).toContain("Merci\n\nMattia\nRapstar");
    expect(raw).not.toContain("Signature alias");
  });

  it("n'ajoute pas une seconde fois une signature deja presente", async () => {
    const double = sendingRoutes({
      sendAs: [
        {
          sendAsEmail: "moi@mprnl.fr",
          signature: "Mattia Rapstar",
          isPrimary: true,
        },
      ],
    });

    const body = "Merci\n\nMattia\n   Rapstar";
    await withHttpDouble(double.routes, () => sendGmailReply("orig", body));

    const raw = decodeRaw(double.sent());
    expect(raw.endsWith(`\n\n${body}`)).toBe(true);
    expect(raw.match(/Rapstar/g)).toHaveLength(1);
  });

  it("n'ajoute rien avec signature:false et n'interroge pas les reglages", async () => {
    const double = sendingRoutes({
      sendAs: [{ sendAsEmail: "moi@mprnl.fr", signature: "Mattia", isPrimary: true }],
    });

    await withHttpDouble(double.routes, () =>
      sendGmailReply("orig", "Note interne", { signature: false })
    );

    const raw = decodeRaw(double.sent());
    expect(raw.endsWith("\n\nNote interne")).toBe(true);
    expect(double.sendAsCalls()).toBe(0);
  });

  it("convertit une signature HTML en texte lisible", async () => {
    const double = sendingRoutes({
      sendAs: [
        {
          sendAsEmail: "moi@mprnl.fr",
          signature: "<div>Mattia <b>Rapstar</b><br>presse</div>",
          isPrimary: true,
        },
      ],
    });

    await withHttpDouble(double.routes, () => sendGmailReply("orig", "Merci"));

    const raw = decodeRaw(double.sent());
    const body = raw.split("\n\n").slice(1).join("\n\n");
    expect(body.split("\n").map((line) => line.trim())).toEqual([
      "Merci",
      "",
      "Mattia Rapstar",
      "presse",
    ]);
    expect(raw).not.toContain("<b>");
  });

  it("envoie quand meme sans signature si la recuperation echoue", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const double = sendingRoutes({ sendAsStatus: 500 });

    const id = await withHttpDouble(double.routes, () =>
      sendGmailReply("orig", "Merci")
    );

    expect(id).toBe("envoye-sig");
    expect(decodeRaw(double.sent()).endsWith("\n\nMerci")).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("met en cache la liste sendAs pendant le TTL", async () => {
    const double = sendingRoutes({
      sendAs: [{ sendAsEmail: "moi@mprnl.fr", signature: "Mattia", isPrimary: true }],
    });

    await withHttpDouble(double.routes, async () => {
      await sendGmailReply("orig", "Un");
      await sendGmailReply("orig", "Deux");
    });

    expect(double.sendAsCalls()).toBe(1);
  });

  it("applique aussi la signature aux messages simples", async () => {
    const double = sendingRoutes({
      sendAs: [
        { sendAsEmail: "moi@mprnl.fr", signature: "Mattia", isPrimary: true },
      ],
    });

    await withHttpDouble(double.routes, () =>
      sendGmailMessage("dest@example.com", "Hello", "Corps")
    );

    expect(decodeRaw(double.sent())).toContain("Corps\n\nMattia");
  });

  it("ajoute l'en-tete From a une reponse avec un alias verifie", async () => {
    const double = sendingRoutes();

    await withHttpDouble(double.routes, () =>
      sendGmailReply("orig", "Merci", {
        from: "backstage@mprnl.fr",
        signature: false,
      })
    );

    const raw = decodeRaw(double.sent());
    expect(raw.startsWith("From: backstage@mprnl.fr\nTo: presse@salle.fr")).toBe(true);
  });

  it("ajoute l'en-tete From a un message simple", async () => {
    const double = sendingRoutes();

    await withHttpDouble(double.routes, () =>
      sendGmailMessage("dest@example.com", "Hello", "Corps", {
        from: "Backstage <backstage@mprnl.fr>",
        signature: false,
      })
    );

    const raw = decodeRaw(double.sent());
    expect(raw).toContain("From: Backstage <backstage@mprnl.fr>\nTo: dest@example.com");
  });

  it("choisit la signature de l'alias quand From correspond", async () => {
    const double = sendingRoutes({
      sendAs: [
        { sendAsEmail: "moi@mprnl.fr", signature: "Signature perso", isPrimary: true },
        { sendAsEmail: "backstage@mprnl.fr", signature: "Signature Backstage" },
      ],
    });

    await withHttpDouble(double.routes, () =>
      sendGmailMessage("dest@example.com", "Hello", "Corps", {
        from: "backstage@mprnl.fr",
      })
    );

    const raw = decodeRaw(double.sent());
    expect(raw).toContain("Corps\n\nSignature Backstage");
    expect(raw).not.toContain("Signature perso");
  });
});

describe("brouillon de reponse Gmail", () => {
  const SEND_AS_URL =
    "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs";

  it("cree un brouillon dans le fil avec les en-tetes et la signature, sans l'envoyer", async () => {
    invalidateGmailSignatureCache();
    let draftBody: { message?: { raw?: string; threadId?: string } } | undefined;
    let draftMethod = "";
    let sentCalled = false;

    const routes: HttpDoubleRoute[] = [
      {
        match: SEND_AS_URL,
        response: () =>
          jsonResponse({
            sendAs: [
              { sendAsEmail: "moi@mprnl.fr", signature: "Mattia", isPrimary: true },
            ],
          }),
      },
      {
        match: /messages\/orig\?format=metadata/,
        response: () =>
          jsonResponse({
            id: "orig",
            threadId: "fil-42",
            payload: {
              headers: [
                { name: "From", value: "Salle <salle@example.com>" },
                { name: "To", value: "moi@mprnl.fr" },
                { name: "Cc", value: "cc@example.com" },
                { name: "Reply-To", value: "Presse <presse@example.com>" },
                { name: "Subject", value: "Accreditation" },
                { name: "Message-ID", value: "<msg@example.com>" },
                { name: "References", value: "<ref@example.com>" },
              ],
            },
          }),
      },
      {
        match: "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
        response: (_input, init) => {
          draftMethod = String(init.method);
          draftBody = JSON.parse(String(init.body));
          return jsonResponse({
            id: "draft-1",
            message: { id: "msg-brouillon", threadId: "fil-42" },
          });
        },
      },
      {
        match: /messages\/send/,
        response: () => {
          sentCalled = true;
          return jsonResponse({ id: "ne-devrait-pas" });
        },
      },
    ];

    const draft = await withHttpDouble(routes, () =>
      createGmailReplyDraft("orig", "Bien recu", {
        from: "backstage@mprnl.fr",
      })
    );

    expect(sentCalled).toBe(false);
    expect(draftMethod).toBe("POST");
    expect(draft).toEqual({
      draftId: "draft-1",
      messageId: "msg-brouillon",
      threadId: "fil-42",
    });
    expect(draftBody?.message?.threadId).toBe("fil-42");
    const raw = Buffer.from(draftBody?.message?.raw ?? "", "base64").toString("utf-8");
    expect(raw).toContain("From: backstage@mprnl.fr");
    expect(raw).toContain("To: presse@example.com");
    expect(raw).toContain("Cc: cc@example.com");
    expect(raw).toContain("Subject: Re: Accreditation");
    expect(raw).toContain("In-Reply-To: <msg@example.com>");
    expect(raw).toContain("References: <ref@example.com> <msg@example.com>");
    expect(raw).toContain("Bien recu\n\nMattia");
  });

  it("retombe sur le thread source si la reponse brouillon n'en rend pas", async () => {
    invalidateGmailSignatureCache();
    const routes: HttpDoubleRoute[] = [
      {
        match: /messages\/orig\?format=metadata/,
        response: () =>
          jsonResponse({
            id: "orig",
            threadId: "fil-7",
            payload: {
              headers: [
                { name: "From", value: "salle@example.com" },
                { name: "Subject", value: "Sujet" },
              ],
            },
          }),
      },
      {
        match: "https://gmail.googleapis.com/gmail/v1/users/me/drafts",
        response: () => jsonResponse({ id: "draft-2", message: { id: "m-2" } }),
      },
    ];

    const draft = await withHttpDouble(routes, () =>
      createGmailReplyDraft("orig", "Ok", { signature: false })
    );

    expect(draft).toEqual({
      draftId: "draft-2",
      messageId: "m-2",
      threadId: "fil-7",
    });
  });
});

describe("calendrier — lecture et mutations", () => {
  it("met a jour puis supprime un evenement", async () => {
    const methods: string[] = [];
    let patchBody: unknown;
    const routes: HttpDoubleRoute[] = [
      {
        match: /events\/evt-1/,
        response: (_input, init) => {
          methods.push(String(init.method));
          if (init.method === "PATCH") patchBody = JSON.parse(String(init.body));
          return jsonResponse({});
        },
      },
    ];

    await withHttpDouble(routes, async () => {
      await updateGoogleCalendarEvent("evt-1", { summary: "Modifie" });
      await deleteGoogleCalendarEvent("evt-1");
    });

    expect(methods).toEqual(["PATCH", "DELETE"]);
    expect(patchBody).toEqual({ summary: "Modifie" });
  });

  it("normalise les evenements Google du jour", async () => {
    const routes: HttpDoubleRoute[] = [
      {
        match: /events\?/,
        response: () =>
          jsonResponse({
            items: [
              {
                id: "e1",
                summary: "Concert",
                start: { dateTime: "2026-12-01T20:00:00Z" },
                end: { dateTime: "2026-12-01T23:00:00Z" },
                location: "Trabendo",
                description: "Live",
                colorId: "1",
              },
              { start: { date: "2026-12-02" }, end: { date: "2026-12-03" } },
            ],
          }),
      },
    ];

    const events = await withHttpDouble(routes, () =>
      fetchGoogleCalendarEvents("2026-12-01", "2026-12-03")
    );

    expect(events).toEqual([
      {
        id: "e1",
        summary: "Concert",
        start: "2026-12-01T20:00:00Z",
        end: "2026-12-01T23:00:00Z",
        location: "Trabendo",
        description: "Live",
        colorId: "1",
      },
      {
        id: "",
        summary: "(Sans titre)",
        start: "2026-12-02",
        end: "2026-12-03",
        location: undefined,
        description: undefined,
        colorId: undefined,
      },
    ]);
  });

  it("rend une liste vide sans evenement", async () => {
    const routes: HttpDoubleRoute[] = [
      { match: /events\?/, response: () => jsonResponse({}) },
    ];

    await expect(
      withHttpDouble(routes, () => fetchGoogleCalendarEvents("2026-12-01", "2026-12-02"))
    ).resolves.toEqual([]);
  });
});
