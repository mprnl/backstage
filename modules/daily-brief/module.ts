import { defineModule } from "@backstage/module-kit";

/**
 * Module Brief du jour.
 *
 * Il ne porte qu'un job : la generation et l'envoi restent dans le noyau,
 * exposes par la capacite `ctx.brief`. Declarer ce job ici evite d'ajouter un cas
 * particulier dans la route `/api/cron/[job]`.
 */
export default defineModule({
  id: "daily-brief",
  apiVersion: 1,
  version: "1.0.0",
  label: "Brief du jour",
  selectionDescription: "Envoi du brief quotidien.",
  description:
    "Genere et pousse le brief du jour une fois par jour, avec anti-doublon " +
    "entre le scheduler interne et le cron.",
  dependencies: [],
  jobs: [
    {
      id: "daily-brief",
      // Fenetre d'une heure plutot que la seule minute 7:00 : un tick en
      // retard ou un redemarrage a 7:01 ne doit pas perdre le brief du jour.
      // L'anti-doublon de `ctx.brief.run` (dans le noyau) garantit un seul envoi.
      cron: "* 7 * * *",
      handler: async (ctx) => {
        if (!ctx.brief) {
          ctx.log(
            "warn",
            "capacite ctx.brief absente : brief non envoye"
          );
          return;
        }
        await ctx.brief.run("cron");
      },
    },
  ],
});
