import { jsonStore } from "@backstage/module-kit/json-store";

import { concertsDataSchema, defaultConcerts } from "./schema";

/**
 * Store du module.
 *
 * `legacyPath` : les données vivent encore dans `data/concerts.json`, le fichier
 * historique. La phase 3 de #84 ne déplace rien : le module lit et écrit
 * exactement le fichier que l'application utilisait avant lui.
 *
 * `fallback` : le noyau créait ce jeu de huit concerts à la première lecture ;
 * le store reprend le même défaut pour qu'une installation neuve voie la même
 * chose.
 */
export const concertsStore = jsonStore({
  moduleId: "concerts",
  file: "concerts.json",
  legacyPath: "concerts.json",
  schema: concertsDataSchema,
  fallback: defaultConcerts,
});
