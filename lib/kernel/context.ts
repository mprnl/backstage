import type { ModuleContext } from "@backstage/module-kit";

import { chatCompletion } from "@/lib/ai-providers";
import { groqJson, groqJsonDelayMs, isGroqConfigured } from "@/lib/ai-providers/groq";
import { getModel } from "@/lib/app-config";
import {
  createGmailReplyDraft,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  fetchGmailMessage,
  fetchGmailMessages,
  fetchGmailThread,
  fetchGmailThreads,
  fetchGoogleCalendarEvents,
  sendGmailMessage,
  sendGmailReply,
  updateGoogleCalendarEvent,
  watchGmail,
  type GmailSendOptions,
} from "@/lib/google-actions";
import {
  createGithubIssue,
  getGithubRepo,
  isGithubConfigured,
  listGithubIssues,
} from "@/lib/github-actions";
import { sendPushToAll } from "@/lib/push-dispatch";
import { logActivity } from "@/lib/storage";
import { fetchPageMeta, isSafeFetchUrl, safeFetchText, webSearch } from "@/lib/web";
import { fetchWeatherForecast, fetchWeatherObservation } from "@/lib/weather";

import { emit } from "./events";
import { getModuleAgentRunner } from "./agent-runner";
import { getModuleToolRunner } from "./tool-runner";

function mailSendOptions(
  from?: string,
  signature?: boolean
): GmailSendOptions | undefined {
  if (from === undefined && signature === undefined) return undefined;
  return {
    ...(from !== undefined ? { from } : {}),
    ...(signature !== undefined ? { signature } : {}),
  };
}

/**
 * Contexte fourni par le noyau à tout ce qu'un module exécute.
 *
 * Le module reçoit des moyens d'agir (log, événement, journal d'activité) mais
 * aucun accès direct à la requête, à la session ou au disque : ces accès
 * restent dans le noyau, qui décide de ce qu'il expose.
 */
export function createModuleContext(
  moduleId: string,
  options: { userId?: string } = {}
): ModuleContext {
  return {
    moduleId,
    // `exactOptionalPropertyTypes` distingue « absent » de « undefined » : on
    // n'ajoute la cle que lorsqu'un utilisateur existe vraiment.
    ...(options.userId ? { userId: options.userId } : {}),
    log: (level, message, error) => {
      const line = `[${moduleId}] ${message}`;
      if (level === "error") console.error(line, error);
      else if (level === "warn") console.warn(line, error);
      else console.log(line, error ?? "");
    },
    emit,
    activity: async (type, message, detail?: string) => {
      // Le module nomme son activité librement ; le noyau la range dans le
      // journal d'activité existant, qui a sa propre liste de types.
      await logActivity(
        type as Parameters<typeof logActivity>[0],
        message,
        detail
      );
    },
    ai: {
      // Le modèle vient des reglages applicatifs, jamais du module : un module
      // ne choisit ni le fournisseur ni le cout d'un appel.
      jsonDelayMs: groqJsonDelayMs(),
      complete: async ({ system, prompt, maxChars = 2000 }) => {
        const { primary: model } = await getModel("general");
        const messages = system
          ? [
              { role: "system" as const, content: system },
              { role: "user" as const, content: prompt },
            ]
          : [{ role: "user" as const, content: prompt }];
        const result = await chatCompletion(model, messages, []);
        return result.content.slice(0, maxChars).trim();
      },
      // Tache courte et structuree : Groq quand il est configure, sinon le
      // modele de conversation. Le module ne voit que le resultat.
      json: async ({ system, prompt, maxChars = 2000 }) => {
        if (isGroqConfigured()) {
          const raw = await groqJson(system, prompt);
          return raw.slice(0, maxChars).trim();
        }
        const { primary: model } = await getModel("general");
        const result = await chatCompletion(
          model,
          [
            { role: "system" as const, content: system },
            { role: "user" as const, content: prompt },
          ],
          []
        );
        return result.content.slice(0, maxChars).trim();
      },
    },
    net: {
      isSafeUrl: (url) => isSafeFetchUrl(url),
      // `safeFetchText` leve sur URL refusee, echec HTTP ou corps trop gros :
      // le contrat du kit rend `null` plutot que de laisser fuir une exception.
      fetchText: async (url, timeoutMs = 8000) => {
        try {
          return await safeFetchText(url, timeoutMs);
        } catch {
          return null;
        }
      },
    },
    notify: async ({ title, body, url, tag, data }) => {
      const payload = JSON.stringify({
        title,
        body,
        icon: "/icons/icon-192.png",
        badge: "/icons/icon-192.png",
        requireInteraction: true,
        renotify: true,
        ...(tag ? { tag } : {}),
        data: { ...(data ?? {}), ...(url ? { url } : {}) },
      });
      const { sent } = await sendPushToAll(payload);
      return sent;
    },
    mail: {
      listThreads: (query, maxThreads) => fetchGmailThreads(query, maxThreads),
      getThread: (threadId) => fetchGmailThread(threadId),
      getMessage: (messageId) => fetchGmailMessage(messageId),
      listMessages: (query, maxMessages) => fetchGmailMessages(query, maxMessages ?? 10),
      sendReply: (messageId, body, options) => {
        const opts = mailSendOptions(options?.from, options?.signature);
        return opts
          ? sendGmailReply(messageId, body, opts)
          : sendGmailReply(messageId, body);
      },
      send: ({ to, subject, body, from, signature }) => {
        const opts = mailSendOptions(from, signature);
        return opts
          ? sendGmailMessage(to, subject, body, opts)
          : sendGmailMessage(to, subject, body);
      },
      createReplyDraft: ({ messageId, body, from }) => {
        const opts = mailSendOptions(from);
        return opts
          ? createGmailReplyDraft(messageId, body, opts)
          : createGmailReplyDraft(messageId, body);
      },
      watch: (topicName) => watchGmail(topicName),
    },
    tools: {
      // Aucun import du pont ici : il importerait le registre, qui remonte au
      // job-runner et donc a ce contexte. Le pont s'enregistre a son chargement.
      run: async (name, input) => {
        const runner = getModuleToolRunner();
        if (!runner) {
          return {
            status: "error",
            text: "Erreur : outils de modules indisponibles.",
          };
        }
        return runner(name, input);
      },
    },
    agent: {
      run: async (agentInput) => {
        const runner = getModuleAgentRunner();
        if (!runner) {
          throw new Error("Agent Backstage indisponible.");
        }
        return runner(agentInput);
      },
    },
    calendar: {
      list: (range) => fetchGoogleCalendarEvents(range.from, range.to),
      create: (draft) =>
        createGoogleCalendarEvent(
          draft.title,
          draft.start,
          draft.end,
          draft.location,
          draft.description,
          draft.colorId
        ),
      update: (eventId, changes) =>
        updateGoogleCalendarEvent(eventId, {
          summary: changes.title,
          description: changes.description,
          location: changes.location,
          colorId: changes.colorId,
        }),
      remove: (eventId) => deleteGoogleCalendarEvent(eventId),
    },
    web: {
      search: (query) => webSearch(query),
      pageMeta: (url) => fetchPageMeta(url),
    },
    weather: {
      current: (city) => fetchWeatherObservation(city),
      forecast: (venue, date) => fetchWeatherForecast(venue, date),
    },
    github: {
      isConfigured: () => isGithubConfigured(),
      repo: () => getGithubRepo(),
      createIssue: (draft) =>
        createGithubIssue({
          title: draft.title,
          body: draft.body,
          ...(draft.labels ? { labels: [...draft.labels] } : {}),
        }),
      listIssues: (options) =>
        listGithubIssues({
          ...(options?.state ? { state: options.state } : {}),
          ...(options?.limit ? { limit: options.limit } : {}),
        }),
    },
    brief: {
      // Import dynamique : la generation du brief agrege presque tous les
      // domaines du noyau, l'importer ici creerait un cycle au chargement.
      run: async (source = "interne") => {
        const { triggerDailyBrief } = await import("@/lib/notification-daily-brief");
        return triggerDailyBrief(source);
      },
    },
  };
}
