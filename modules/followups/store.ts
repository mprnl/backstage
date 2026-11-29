import { jsonStore } from "@backstage/module-kit/json-store";

import { emptyIntentions, intentionsDataSchema } from "./schema";

/**
 * Store du module.
 *
 * `legacyPath` : les donnees vivent encore dans `data/intentions.json`, le
 * fichier historique que le noyau lit pour declencher la notification
 * d'echeance. Le module lit et ecrit exactement ce fichier : aucune migration,
 * aucune perte pour une installation existante.
 */
export const intentionsStore = jsonStore({
  moduleId: "followups",
  file: "intentions.json",
  legacyPath: "intentions.json",
  schema: intentionsDataSchema,
  fallback: emptyIntentions,
});
