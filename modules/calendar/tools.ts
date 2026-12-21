import { z } from "zod";
import { defineTool, toolEmpty, toolError, toolOk } from "@backstage/module-kit";

/**
 * Google Calendar : creation, modification, suppression et recherche.
 *
 * Les trois ecritures sont `external` mais sans confirmation permanente : le
 * comportement historique est conserve, et le module peut retirer cette
 * confirmation par defaut (ADR 0001, decision D). Une provenance contaminee
 * les met en attente.
 *
 * Le client Google (jetons OAuth, identifiant de calendrier) reste dans le
 * noyau, expose ici par `ctx.calendar`. Capacite absente chez un hote sans
 * agenda connecte : chaque outil le dit alors honnetement.
 */

const COLOR_HELP =
  "Couleur Google Calendar (optionnel). Valeurs : 1=Lavande, 2=Sauge, 3=Raisin, 4=Flamant, 5=Banane, 6=Mandarine, 7=Paon, 8=Graphite, 9=Myrtille, 10=Basilic, 11=Tomate.";

const NO_CALENDAR = "Calendrier indisponible : capacité ctx.calendar absente.";

export const createCalendarEventTool = defineTool({
  name: "create",
  description: "Cree un evenement dans le vrai Google Calendar.",
  params: z.object({
    title: z.string().trim().min(1, "Titre requis"),
    start_time: z.string().min(1, "Date de debut requise"),
    end_time: z.string().min(1, "Date de fin requise"),
    location: z.string().optional(),
    color_id: z.string().optional().describe(COLOR_HELP),
  }),
  sideEffect: "external",
  requiresConfirmation: false,
  describeAction: (args) =>
    `Créer l'événement « ${String(args.title ?? "")} » du ${String(
      args.start_time ?? "?"
    )} au ${String(args.end_time ?? "?")}`,
  run: async (args, ctx) => {
    if (!ctx.calendar) return toolError(NO_CALENDAR);

    const eventId = await ctx.calendar.create({
      title: args.title,
      start: args.start_time,
      end: args.end_time,
      location: args.location,
      description: undefined,
      colorId: args.color_id,
    });
    const color = args.color_id ? " Couleur appliquee." : "";
    return toolOk(
      `Evenement "${args.title}" cree dans Google Calendar (id: ${eventId}).${color}`
    );
  },
});

export const updateCalendarEventTool = defineTool({
  name: "update",
  description:
    "Modifie un evenement existant dans Google Calendar (titre, description, lieu, couleur). Utilise d'abord calendar.search pour trouver l'ID de l'evenement.",
  params: z.object({
    event_id: z.string().min(1, "Identifiant de l'evenement requis"),
    title: z.string().optional(),
    description: z.string().optional(),
    location: z.string().optional(),
    color_id: z.string().optional(),
  }),
  sideEffect: "external",
  requiresConfirmation: false,
  describeAction: (args) =>
    `Modifier l'événement ${String(args.event_id ?? "?")}${
      args.title ? ` → « ${String(args.title)} »` : ""
    }`,
  run: async (args, ctx) => {
    if (!ctx.calendar) return toolError(NO_CALENDAR);

    await ctx.calendar.update(args.event_id, {
      title: args.title,
      description: args.description,
      location: args.location,
      colorId: args.color_id,
    });
    return toolOk(`Evenement mis a jour (id: ${args.event_id}).`);
  },
});

export const deleteCalendarEventTool = defineTool({
  name: "delete",
  description:
    "Supprime un evenement existant dans Google Calendar. Utilise d'abord calendar.search pour trouver l'ID de l'evenement.",
  params: z.object({
    event_id: z.string().min(1, "Identifiant de l'evenement requis"),
  }),
  sideEffect: "external",
  requiresConfirmation: false,
  describeAction: (args) => `Supprimer l'événement ${String(args.event_id ?? "?")}`,
  run: async (args, ctx) => {
    if (!ctx.calendar) return toolError(NO_CALENDAR);

    await ctx.calendar.remove(args.event_id);
    return toolOk(`Evenement supprime du Google Calendar (id: ${args.event_id}).`);
  },
});

export const searchCalendarEventsTool = defineTool({
  name: "search",
  description: "Cherche des evenements dans le calendrier Google (concerts, cours, reunions).",
  params: z.object({
    days: z.number().int().min(1).max(365).optional(),
  }),
  sideEffect: "read",
  trust: "untrusted",
  run: async (args, ctx) => {
    if (!ctx.calendar) return toolError(NO_CALENDAR);

    const days = args.days ?? 30;
    const timeMin = new Date().toISOString();
    const timeMax = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const events = await ctx.calendar.list({ from: timeMin, to: timeMax });
    if (events.length === 0) return toolEmpty("Aucun evenement trouve dans le calendrier.");

    const timeFormat = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    return toolOk(
      events
        .map((event) => {
          const start = new Date(event.start);
          const end = new Date(event.end);
          const startValid = !Number.isNaN(start.getTime());
          const endValid = !Number.isNaN(end.getTime());
          const when =
            /^\d{4}-\d{2}-\d{2}$/.test(event.start)
              ? `le ${event.start} (journee entiere)`
              : startValid
                ? `le ${timeFormat.format(start)}${endValid ? ` -> ${timeFormat.format(end)}` : ""}`
                : `le ${event.start}`;
          return `- ${event.summary} ${when}${
            event.location ? ` (${event.location})` : ""
          }`;
        })
        .join("\n")
    );
  },
});
