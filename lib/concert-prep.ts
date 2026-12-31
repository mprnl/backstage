/**
 * Preparation terrain d'un concert (issue #180).
 *
 * Compose le stockage des concerts avec les deux lectures externes : la meteo
 * (`lib/weather.ts`) et les infos salle via la recherche web (`lib/web.ts`).
 * Le CRUD reste seul dans `lib/storage/concerts.ts`, sans operation reseau.
 */
import type { ConcertPrep } from "./types";
import { getConcerts } from "./storage/concerts";
import { webSearch } from "./web";
import { getConcertWeather } from "./weather";

export async function prepareConcert(concertId: string): Promise<ConcertPrep> {
  const data = await getConcerts();
  const concert = data.events.find((c) => c.id === concertId);
  if (!concert) throw new Error(`Concert ${concertId} introuvable`);

  const weather = await getConcertWeather(concert.venue, concert.date);

  const venueInfo = await webSearch(
    `caractéristiques salle de concert ${concert.venue} capacité fosse photo`
  );

  const checklist = [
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

  return {
    weather,
    venueInfo,
    checklist,
    travelTips: [
      `Arriver 1h30 avant l'ouverture des portes`,
      `Vérifier les restrictions (sac, flash, monopode)`,
      `Repérer la fosse photo et les zones autorisées`,
      `Prévoir des bouchons d'oreilles`,
    ],
  };
}
