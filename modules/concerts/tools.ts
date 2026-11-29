import { z } from "zod";
import {
  defineTool,
  toolEmpty,
  toolError,
  toolOk,
  type ModuleContext,
} from "@backstage/module-kit";

import { concertsStore } from "./store";
import type { ConcertEvent, ConcertPrep } from "./schema";

/**
 * Concerts : liste locale et preparation terrain.
 *
 * `prepare` combine deux lectures externes (meteo et infos salle via recherche
 * web) fournies par le contexte du noyau : les deux outils sont donc
 * `trust: "untrusted"`. Aucune ecriture.
 */

const WEATHER_UNAVAILABLE = "Météo non disponible";
const WEB_UNAVAILABLE = "Recherche web indisponible.";

/** Checklist photo fixe : le contenu ne depend d'aucune donnee du concert. */
const photoChecklist = [
  `📷 Boîtier principal (vérifier batterie + carte mémoire)`,
  `📷 Boîtier secondaire (si applicable)`,
  `🔭 Objectif 24-70mm f/2.8 (standard concert)`,
  `🔭 Objectif 70-200mm f/2.8 (zoom)`,
  `🔭 Objectif grand-angle 16-35mm (si fosse)`,
  `⚡ Batteries supplémentaires (×2 minimum)`,
  `💾 Cartes mémoire formatées (×3 minimum)`,
  `🎒 Sac photo adapté (vérifier poids)`,
  `🎟️ Accréditation / Pass imprimé`,
  `🆔 Pièce d'identité`,
  `💧 Bouteille d'eau`,
  `🔦 Lampe torche (si salle sombre)`,
];

const travelTips = [
  `Arriver 1h30 avant l'ouverture des portes`,
  `Vérifier les restrictions (sac, flash, monopode)`,
  `Repérer la fosse photo et les zones autorisées`,
  `Prévoir des bouchons d'oreilles`,
];

/**
 * Meteo du lieu a la date du concert.
 *
 * Absence de capacite, `null` et echec de l'hote se disent de la meme facon :
 * une preparation ne doit pas echouer parce que la meteo manque.
 */
async function describeWeather(
  ctx: ModuleContext,
  concert: ConcertEvent
): Promise<string> {
  if (!ctx.weather) return WEATHER_UNAVAILABLE;

  try {
    const forecast = await ctx.weather.forecast(concert.venue, concert.date);
    if (!forecast) return WEATHER_UNAVAILABLE;

    return `${forecast.temperatureC}°C (ressenti ${forecast.feelsLikeC}°C), ${forecast.description}`;
  } catch (error) {
    ctx.log("warn", "meteo indisponible pour la preparation", error);
    return WEATHER_UNAVAILABLE;
  }
}

/** Infos salle : capacite, fosse, contraintes photo. */
async function describeVenue(
  ctx: ModuleContext,
  concert: ConcertEvent
): Promise<string> {
  if (!ctx.web) return WEB_UNAVAILABLE;

  return ctx.web.search(
    `caractéristiques salle de concert ${concert.venue} capacité fosse photo`
  );
}

async function prepare(concertId: string, ctx: ModuleContext): Promise<ConcertPrep> {
  const data = await concertsStore.read();
  const concert = data.events.find((event) => event.id === concertId);
  if (!concert) throw new Error(`Concert ${concertId} introuvable`);

  return {
    weather: await describeWeather(ctx, concert),
    venueInfo: await describeVenue(ctx, concert),
    checklist: [...photoChecklist],
    travelTips: [...travelTips],
  };
}

export const listConcertsTool = defineTool({
  name: "list",
  description:
    "Consulte la liste des concerts en cours (shootes, en selection, en montage, livres).",
  params: z.object({}),
  sideEffect: "read",
  trust: "untrusted",
  run: async () => {
    const data = await concertsStore.read();
    if (data.events.length === 0) return toolEmpty("Aucun concert enregistre.");

    return toolOk(
      data.events
        .map(
          (event) =>
            `- ${event.artist} @ ${event.venue} le ${new Date(event.date).toLocaleDateString(
              "fr-FR"
            )} [${event.status}]`
        )
        .join("\n")
    );
  },
});

export const prepareConcertTool = defineTool({
  name: "prepare",
  description:
    "Prepare un concert : recupere la meteo, les infos de la salle, et genere une checklist photo personnalisee.",
  params: z.object({
    concertId: z.string().trim().min(1, "ID du concert requis"),
  }),
  sideEffect: "read",
  trust: "untrusted",
  run: async (args, ctx) => {
    try {
      const prep = await prepare(args.concertId, ctx);
      return toolOk(
        [
          `**Météo :** ${prep.weather}`,
          `**Infos salle :** ${prep.venueInfo}`,
          `**Checklist sac photo :**`,
          ...prep.checklist.map((item) => `- ${item}`),
          `**Conseils trajet :**`,
          ...prep.travelTips.map((tip) => `- ${tip}`),
        ].join("\n")
      );
    } catch (error) {
      return toolError(
        `Erreur : ${error instanceof Error ? error.message : String(error)}`
      );
    }
  },
});
