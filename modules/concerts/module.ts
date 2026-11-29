import { defineModule } from "@backstage/module-kit";

import { listConcertsTool, prepareConcertTool } from "./tools";

/**
 * Module Concerts.
 *
 * Huitieme module migre. Donnees et preparation vivent dans le module ; la
 * meteo et la recherche web viennent de `ctx.weather` et `ctx.web`, fournies par
 * le noyau. Le noyau garde `lib/storage/concerts.ts` pour ses propres lectures.
 */
export default defineModule({
  id: "concerts",
  apiVersion: 1,
  version: "1.0.0",
  label: "Concerts",
  selectionDescription: "Lister les concerts suivis et préparer un terrain.",
  description:
    "Concerts suivis (shootés, sélection, montage, livrés) et préparation terrain : météo, infos salle, checklist photo.",
  dependencies: [],
  capabilities: { filesystem: "module-data" },
  tools: [listConcertsTool, prepareConcertTool],
});
