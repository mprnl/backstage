import { defineModule } from "@backstage/module-kit";

import { getWeatherTool } from "./tools";

/**
 * Module Meteo.
 *
 * Le module ne parle plus au fournisseur : il consomme la capacite
 * optionnelle `ctx.weather` du kit, que le noyau implemente (cle, URL, repli).
 * Il ne declare donc ni `network` ni `env` : sans la capacite, l'outil degrade
 * proprement au lieu de lire un secret.
 */
export default defineModule({
  id: "weather",
  apiVersion: 1,
  version: "1.0.0",
  label: "Météo",
  selectionDescription: "Météo actuelle d'une ville.",
  description:
    "Température, ressenti, humidité et vent pour une ville, via la capacité météo de l'hôte.",
  dependencies: [],
  capabilities: {},
  tools: [getWeatherTool],
});
