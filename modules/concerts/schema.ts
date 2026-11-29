import { z } from "zod";

/**
 * Schémas de données des concerts.
 *
 * `looseObject` : les champs inconnus sont conservés. Le fichier
 * `data/concerts.json` a été écrit par le noyau avant la migration du domaine ;
 * une première écriture qui supprimerait ce qu'elle ne connaît pas serait une
 * perte de données silencieuse.
 */
export const concertStatusSchema = z.enum([
  "shooted",
  "selecting",
  "editing",
  "delivered",
]);

export const concertEventSchema = z.looseObject({
  id: z.string().min(1),
  artist: z.string(),
  venue: z.string(),
  date: z.string(),
  status: concertStatusSchema,
});

export const concertsDataSchema = z.looseObject({
  events: z.array(concertEventSchema),
});

/**
 * Préparation terrain d'un concert. Pur produit de calcul, jamais persistée :
 * le schéma sert de forme de sortie, pas de format de fichier.
 */
export const concertPrepSchema = z.looseObject({
  weather: z.string(),
  venueInfo: z.string(),
  checklist: z.array(z.string()),
  travelTips: z.array(z.string()),
});

export type ConcertStatus = z.infer<typeof concertStatusSchema>;
export type ConcertEvent = z.infer<typeof concertEventSchema>;
export type ConcertsData = z.infer<typeof concertsDataSchema>;
export type ConcertPrep = z.infer<typeof concertPrepSchema>;

/** Jeu de départ, identique à celui que le noyau créait avant la migration. */
export const defaultConcerts: ConcertsData = {
  events: [
    { id: "1", artist: "Muse", venue: "Accor Arena", date: "2026-07-15", status: "shooted" },
    { id: "2", artist: "Daft Punk", venue: "Stade de France", date: "2026-08-02", status: "shooted" },
    { id: "3", artist: "Phoenix", venue: "Zenith Paris", date: "2026-06-20", status: "selecting" },
    { id: "4", artist: "Justice", venue: "Olympia", date: "2026-05-10", status: "selecting" },
    { id: "5", artist: "Air", venue: "Philharmonie", date: "2026-04-18", status: "editing" },
    { id: "6", artist: "Gojira", venue: "Hellfest", date: "2026-06-29", status: "editing" },
    { id: "7", artist: "Christine & The Queens", venue: "Bercy", date: "2026-03-05", status: "delivered" },
    { id: "8", artist: "L'Imperatrice", venue: "Cigale", date: "2026-02-14", status: "delivered" },
  ],
};
