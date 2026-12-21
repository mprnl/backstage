import type { CalendarEvent, ModuleContext } from "@backstage/module-kit";

/** Fenetre chargee autour de maintenant pour repondre aux demandes de creneau. */
const CALENDAR_PAST_DAYS = 1;
const CALENDAR_FUTURE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface CalendarContext {
  readonly from: string;
  readonly to: string;
  readonly events: readonly CalendarEvent[];
}

/**
 * Lit l'agenda de Mattia autour de maintenant, pour que l'IA verifie une
 * disponibilite au lieu de l'inventer. Un agenda indisponible ou en erreur ne
 * bloque pas la proposition : on rend undefined et l'IA demandera une precision.
 */
export async function loadCalendarContext(
  ctx: ModuleContext,
  now: Date
): Promise<CalendarContext | undefined> {
  if (!ctx.calendar) return undefined;
  const from = new Date(now.getTime() - CALENDAR_PAST_DAYS * DAY_MS).toISOString();
  const to = new Date(now.getTime() + CALENDAR_FUTURE_DAYS * DAY_MS).toISOString();
  try {
    const events = await ctx.calendar.list({ from, to });
    return { from, to, events };
  } catch (error) {
    ctx.log("warn", "Lecture de l'agenda impossible pour la proposition", error);
    return undefined;
  }
}
