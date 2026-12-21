# Assistant mail

Assistant mail personnel de BACKSTAGE : il lit les mails transferes vers
`backstage@mprnl.fr`, prepare une proposition d'actions, l'envoie en prive a
Mattia, puis n'execute que ce que Mattia valide. Les reponses a un tiers sont
deposees en brouillon Gmail, jamais envoyees directement. Conformement a #337,
ce brouillon part du Gmail personnel de Mattia et porte sa signature, pas de
l'alias `backstage@mprnl.fr`.

## Deux canaux

- **Fil tiers** : un mail recu par Mattia est transfere a `backstage@mprnl.fr`.
  Le module retrouve le mail d'origine, demande a l'IA une proposition d'actions
  (reponse brouillon, rappel, calendrier, photo, accreditations) et cree une
  proposition en statut `pending`. L'action de reponse prepare un brouillon
  depuis le Gmail personnel de Mattia, avec sa signature.
- **Fil prive Backstage** : le recapitulatif est envoye a `ownerAddress` depuis
  `botAddress`. Mattia repond dans ce fil prive avec une commande ; le module
  lit le fil, applique la commande et repond dans le meme fil. L'alias
  `backstage@mprnl.fr` sert uniquement a ces mails prives de l'assistant.

Les transferts et les reponses ne sont traites que si l'expediteur figure dans
`allowedAddresses` (ou est `ownerAddress`). Les messages envoyes par le bot,
les expediteurs hors allowlist et les lignes citees sont ignores.

## Prerequis de deploiement

- Dans Gmail, ajouter et verifier l'alias **Envoyer des mails en tant que**
  `backstage@mprnl.fr` sur le compte de Mattia.
- Dans cPanel, creer une redirection de `backstage@mprnl.fr` vers le Gmail de
  Mattia, avec un libelle (filtre) pour distinguer les mails transferes.
- Reconnecter le compte Google dans BACKSTAGE apres avoir ajoute l'alias : le
  scope `gmail.settings.readonly` est requis pour l'alias d'envoi et les
  brouillons.
- Ajouter la ligne de crontab cPanel qui appelle le job toutes les deux minutes
  (voir `docs/deploy-cpanel.md`) :

```cron
*/2 * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/email-assistant >/dev/null
```

Le job acquiert un verrou dans le store du module (TTL de 30 minutes, libere en
`finally`) pour eviter deux passages simultanes, traite d'abord les
confirmations puis les messages entrants. Le TTL couvre largement un passage de
20 messages avec appels IA et confirmations ; si le processus est interrompu,
le verrou orphelin expire au bout de 30 minutes.

## Configuration

Fichier `data/email-assistant/config.json` (non committe). Une configuration
vide ou sans `allowedAddresses` / `ownerAddress` rend le module inactif : il
journalise un avertissement et ne traite rien.

```json
{
  "allowedAddresses": ["mattia@mprnl.fr"],
  "ownerAddress": "mattia@mprnl.fr",
  "botAddress": "backstage@mprnl.fr",
  "gmailQuery": "to:backstage@mprnl.fr"
}
```

- `allowedAddresses` : expediteurs autorises a declencher une proposition ou a
  valider.
- `ownerAddress` : destinataire des recapitulatifs et clarifications prives.
- `botAddress` : alias d'envoi Gmail verifie.
- `gmailQuery` : requete Gmail des messages entrants a examiner.

Etat local : `data/email-assistant/state.json` (propositions, identifiants de
messages traites, verrou). Ne jamais committer `data/`.

## Commandes de Mattia

Les commandes sont lues dans le texte neuf de la reponse (citations ignorees),
sans tenir compte de la casse, des accents ni de la ponctuation finale :

- `ok` : valider toutes les actions de la proposition.
- `ok 1,3` : valider uniquement les actions numerotees 1 et 3.
- `confirme` : validation explicite, obligatoire quand la proposition attend une
  confirmation (`awaiting_confirm`).
- `non`, `annule` ou `stop` : annuler la proposition, aucune action executee.
- modification : repondre librement, par exemple « ok mais change la date » ;
  l'IA revise la proposition et un nouveau recapitulatif est envoye.

Une proposition expire au bout de 7 jours : une reponse sur une proposition
expiree la passe en `expired` sans executer d'action.

## Securite

- **Allowlist** : seuls les expediteurs autorises sont traites ; le bot ignore
  ses propres messages.
- **Citations ignorees** : le texte cite d'un ancien mail ne declenche aucune
  commande.
- **Rien sans validation** : une proposition n'execute aucune action avant une
  commande de Mattia.
- **Brouillon Gmail seulement en v1** : l'action de reponse cree un brouillon
  via `ctx.mail.createReplyDraft` sans alias `from` ; il part donc du Gmail
  personnel de Mattia et porte sa signature. L'alias `backstage@mprnl.fr` ne
  sert qu'aux mails prives de l'assistant. Aucun envoi direct a un tiers n'est
  effectue.
- Les actions executees sont tracees dans le journal d'activite.

## Tests

Depuis la racine du depot :

```bash
bunx vitest run modules/email-assistant/__tests__
```

## Même IA que Backstage et webhook

Le module utilise l'agent Backstage complet (`ctx.agent`) : même modèle, même
prompt système, même mémoire et tous les outils que le chat. Les outils de
lecture (agenda, mails, mémoire, emploi du temps, web) sont exécutés pendant
l'analyse ; toute écriture ou action externe est proposée dans le récap et
exécutée après le `ok` de Mattia. Les réponses à un tiers restent des brouillons
Gmail.

Pour le temps réel, configurer `pubsubTopic` dans
`data/email-assistant/config.json` et une souscription push Pub/Sub vers
`/api/webhooks/gmail` avec OIDC. Le job active `users.watch`, le renouvelle
avant expiration, et le cron toutes les 2 minutes reste un filet de sécurité.
Variables optionnelles : `GMAIL_WEBHOOK_AUDIENCE`,
`GMAIL_WEBHOOK_SERVICE_ACCOUNT`, `GMAIL_WEBHOOK_TOKEN`.
