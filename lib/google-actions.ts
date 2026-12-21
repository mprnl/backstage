import { getCalendarClient } from "./google-client";
import type { GoogleCalendarEvent as CalendarEventItem } from "@/lib/types";
import { googleFetch } from "./google-fetch";

export { extractBody } from "./gmail-mime";
export {
  fetchGmailMessages,
  fetchGmailThreads,
  fetchGmailThread,
  fetchGmailMessage,
  watchGmail,
} from "./gmail-read";
export {
  sendGmailReply,
  sendGmailMessage,
  createGmailReplyDraft,
  invalidateGmailSignatureCache,
} from "./gmail-send";
export type { GmailSendOptions } from "./gmail-send";

type CalendarEventRaw = {
  id?: string;
  summary?: string | null;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
  colorId?: string;
};

type CalendarEventsResponse = {
  items?: CalendarEventRaw[];
};

// Date/heure ISO que Google peut interpréter. Une dateHeure naïve (sans
// décalage ni Z) est rejetée par l'API Calendar (« Missing time zone
// definition ») : on lui attache alors le fuseau local du serveur. Une valeur
// déjà qualifiée (Z, ±hh:mm) ou une date seule (journée entière) est laissée
// intacte.
function calendarDateTime(value: string): { dateTime: string; timeZone?: string } {
  const hasOffset = /(Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const timeZone = hasOffset ? undefined : localTimezone();
  return { dateTime: value, ...(timeZone ? { timeZone } : {}) };
}

let cachedTimezone: string | undefined;
function localTimezone(): string {
  cachedTimezone ??= Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return cachedTimezone;
}

export async function createGoogleCalendarEvent(
  summary: string,
  start: string,
  end: string,
  location?: string,
  description?: string,
  colorId?: string
): Promise<string> {
  const auth = await getCalendarClient();

  const isAllDay = /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end);

  const event = await googleFetch<{ id?: string }>(
    auth,
    "https://www.googleapis.com/calendar/v3/calendars/primary/events",
    {
      method: "POST",
      body: JSON.stringify({
        summary,
        start: isAllDay ? { date: start } : calendarDateTime(start),
        end: isAllDay ? { date: end } : calendarDateTime(end),
        location,
        description,
        colorId,
      }),
    }
  );

  return event.id ?? "";
}

export async function updateGoogleCalendarEvent(
  eventId: string,
  updates: {
    summary?: string | undefined;
    description?: string | undefined;
    location?: string | undefined;
    colorId?: string | undefined;
  }
): Promise<void> {
  const auth = await getCalendarClient();

  await googleFetch<unknown>(
    auth,
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    {
      method: "PATCH",
      body: JSON.stringify(updates),
    }
  );
}

export async function deleteGoogleCalendarEvent(eventId: string): Promise<void> {
  const auth = await getCalendarClient();

  await googleFetch<unknown>(
    auth,
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${eventId}`,
    {
      method: "DELETE",
    }
  );
}

export async function fetchGoogleCalendarEvents(
  timeMin: string,
  timeMax: string
): Promise<CalendarEventItem[]> {
  const auth = await getCalendarClient();

  const params = new URLSearchParams({
    calendarId: "primary",
    timeMin,
    timeMax,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: "2500",
  });

  const events = await googleFetch<CalendarEventsResponse>(
    auth,
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`
  );

  return (events.items ?? []).map((evt) => ({
    id: evt.id ?? "",
    summary: evt.summary ?? "(Sans titre)",
    start: evt.start?.dateTime ?? evt.start?.date ?? timeMin,
    end: evt.end?.dateTime ?? evt.end?.date ?? timeMax,
    location: evt.location ?? undefined,
    description: evt.description ?? undefined,
    colorId: evt.colorId ?? undefined,
  }));
}
