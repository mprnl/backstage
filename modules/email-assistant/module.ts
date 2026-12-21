import { randomUUID } from "node:crypto";

import { defineModule, type ModuleContext } from "@backstage/module-kit";

import { processConfirmations } from "./confirm";
import { processInbound } from "./ingest";
import { releaseLock, tryAcquireLock } from "./store";
import { ensureGmailWatch } from "./watch";

/**
 * Duree de vie du verrou d'un passage : 30 minutes pour couvrir un lot de
 * 20 messages avec appels IA et confirmations. Un verrou orphelin (processus
 * interrompu) n'est libere qu'a expiration, apres ce delai.
 */
const LOCK_TTL_MS = 30 * 60 * 1000;

async function runStep(
  ctx: ModuleContext,
  label: string,
  step: (ctx: ModuleContext) => Promise<void>
): Promise<void> {
  try {
    await step(ctx);
  } catch (error) {
    ctx.log("error", `Etape ${label} de l'assistant mail en echec`, error);
  }
}

/**
 * Module Assistant mail.
 *
 * Deux canaux : les mails transferes a backstage@mprnl.fr (fil tiers) et le
 * fil prive Backstage (recapitulatifs et reponses de Mattia). Le job cron
 * acquiert un verrou partage dans le store du module, traite d'abord les
 * confirmations puis les messages entrants, et libere toujours le verrou.
 * Aucune action n'est executee sans validation : les reponses sont des
 * brouillons Gmail, jamais des envois a un tiers.
 */
export default defineModule({
  id: "email-assistant",
  apiVersion: 1,
  version: "1.0.0",
  label: "Assistant mail",
  selectionDescription:
    "Assistant par mail : transfert vers backstage@mprnl.fr, recapitulatif prive, brouillon valide et actions tracees.",
  description:
    "Assistant mail personnel : lit les mails transferes vers backstage@mprnl.fr, prepare une proposition d'actions (repondre, rappel, calendrier, photo, accreditations), envoie un recapitulatif prive, puis execute uniquement les actions confirmees par Mattia. Les reponses sont deposees en brouillon Gmail.",
  dependencies: [],
  capabilities: {},
  jobs: [
    {
      id: "email-assistant",
      cron: "*/2 * * * *",
      handler: async (ctx) => {
        const owner = `email-assistant:${randomUUID()}`;
        const acquired = await tryAcquireLock(owner, LOCK_TTL_MS);
        if (!acquired) {
          ctx.log(
            "info",
            "Assistant mail deja en cours (verrou actif) : passage ignore"
          );
          return;
        }
        try {
          await runStep(ctx, "watch Gmail", ensureGmailWatch);
          await runStep(ctx, "confirmations", processConfirmations);
          await runStep(ctx, "messages entrants", processInbound);
        } finally {
          try {
            await releaseLock(owner);
          } catch (error) {
            ctx.log(
              "error",
              "Liberation du verrou de l'assistant mail impossible",
              error
            );
          }
        }
      },
    },
  ],
});
