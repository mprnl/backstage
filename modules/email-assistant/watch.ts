import type { ModuleContext } from "@backstage/module-kit";

import { loadConfig, loadState, mutateState } from "./store";

/** Marge avant expiration pour renouveler le watch Gmail (7 jours max). */
const WATCH_RENEW_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * Active ou renouvelle le watch Gmail Pub/Sub si un topic est configure.
 *
 * Le watch Gmail expire au bout de 7 jours ; on le renouvelle quand il reste
 * moins de 24 h. Un echec est journalise et ne bloque jamais le traitement
 * des mails (le cron continue de fonctionner).
 */
export async function ensureGmailWatch(ctx: ModuleContext): Promise<void> {
  const config = await loadConfig();
  const topicName = config.pubsubTopic.trim();
  if (!topicName) return;

  const mail = ctx.mail;
  if (!mail) {
    ctx.log("warn", "Boite mail indisponible : watch Gmail ignore");
    return;
  }

  const state = await loadState();
  const current = state.watch;
  const now = Date.now();
  const expirationMs = current ? Date.parse(current.expiration) : Number.NaN;
  const stillValid =
    current !== null &&
    current.topicName === topicName &&
    Number.isFinite(expirationMs) &&
    expirationMs - now > WATCH_RENEW_MARGIN_MS;
  if (stillValid) return;

  try {
    const result = await mail.watch(topicName);
    await mutateState((draft) => {
      draft.watch = {
        topicName,
        historyId: result.historyId,
        expiration: result.expiration,
      };
      return draft;
    });
    ctx.log("info", `Watch Gmail actif jusqu'au ${result.expiration}`);
  } catch (error) {
    ctx.log("error", "Activation du watch Gmail impossible", error);
  }
}
