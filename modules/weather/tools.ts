import { z } from "zod";
import {
  defineTool,
  toolError,
  toolOk,
  type WeatherObservation,
} from "@backstage/module-kit";

/** Texte multi-lignes rendu au modele depuis une observation du noyau. */
function formatObservation(observation: WeatherObservation): string {
  return [
    `${observation.city} : ${observation.temperatureC}°C (ressenti ${observation.feelsLikeC}°C)`,
    observation.description,
    `Humidité : ${observation.humidity}%`,
    `Vent : ${observation.windMs} m/s`,
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Meteo actuelle d'une ville.
 *
 * Le noyau fournit `ctx.weather` : il garde la cle du fournisseur, construit
 * l'URL et absorbe les erreurs. Le resultat vient d'OpenWeatherMap, il reste
 * declare `untrusted`, donc un tour qui le lit contamine les ecritures
 * suivantes. Capacite absente ou observation nulle : le module le dit, il
 * n'invente pas de meteo.
 */
export const getWeatherTool = defineTool({
  name: "get",
  description:
    "Recupere la meteo actuelle d'une ville (temperature, ressenti, humidite, vent). Exemple : 'get_weather Paris'.",
  params: z.object({
    city: z.string().trim().min(1, "Ville requise"),
  }),
  sideEffect: "read",
  trust: "untrusted",
  run: async (args, ctx) => {
    if (!ctx.weather) {
      return toolError("Meteo indisponible : capacité ctx.weather absente.");
    }

    const observation = await ctx.weather.current(args.city);
    if (!observation) {
      return toolError(`Meteo indisponible pour "${args.city}".`);
    }

    return toolOk(formatObservation(observation));
  },
});
