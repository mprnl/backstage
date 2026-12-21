# Déployer BACKSTAGE sur cPanel (hébergement mutualisé)

Ce document complète [deploy.sh](../deploy.sh). Docker reste plus simple si votre
hébergeur le permet — voir [self-hosting.md](./self-hosting.md).

> Le mot de passe CESAR et les tokens sont lus depuis `.deploy.env`.
> Ce fichier est gitignoré et doit rester hors du dépôt.

## 1. Préparer l'application Node dans cPanel

1. cPanel → **Setup Node.js App** → *Create application*.
2. Renseigner :
   - *Application root* : le dossier de l'app (ex. `/home/USER/backstage.mprnl.fr`)
   - *Application URL* : le domaine ou le sous-domaine
   - *Application startup file* : `server.js`
   - *Node version* : la plus récente disponible (20 ou 22)
3. Noter le chemin de l'environnement virtuel affiché
   (`/home/USER/nodevenv/APP/VERSION/bin/activate`) : il n'est plus requis par
   le déploiement (les dépendances serveur sont embarquées dans le bundle
   standalone), mais il reste utile pour un `npm install` manuel.

## 2. Configurer `.deploy.env`

```bash
cp .deploy.env.example .deploy.env
```

Variables minimales :

| Variable | Rôle |
| --- | --- |
| `SSH_HOST` / `SSH_USER` / `SSH_PORT` | accès SSH (cPanel → SSH Access) |
| `SSH_TARGET_DIR` | *Application root* noté à l'étape 1 |
| `DEPLOY_NODEENV` | chemin du `nodevenv` (facultatif, utile pour un `npm install` manuel) |
| `NEXT_PUBLIC_API_URL`, `IA_API_KEY` | provider IA |
| `GROQ_API_KEY` | scan des accréditations par IA (`GROQ_MODEL`, `GROQ_BASE_URL`, `GROQ_API_KEYS` optionnels) |
| `NEXT_PUBLIC_SITE_URL` | URL publique canonique (métadonnées, commande d'installation) |
| `AUTH_SECRET` | `openssl rand -hex 32` |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN` | le domaine public (`https://…`) |
| `SETUP_TOKEN` | token one-time du premier passkey |
| `CRON_SECRET`, `CRON_BASE_URL` | protection et URL des routes `/api/cron/*` |
| `GITHUB_TOKEN`, `GITHUB_REPO` | issues GitHub creees par l'agent (jeton fine-grained, `Issues: write`) |
| `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_APP_PRIVATE_KEY_PATH` | variante GitHub App, sans renouvellement annuel : la cle privee vit dans `data/github-app.pem` |

Les lignes OAuth (Google, Microsoft) doivent pointer vers le **domaine de
production** : `https://VOTRE-DOMAINE/api/auth/google/callback`.

## 3. Déployer

```bash
./deploy.sh
```

Le script bascule tout seul sur `main`, fait un `git pull --ff-only`, puis
démarre — la prod ne reçoit que du code mergé. Il refuse de démarrer si le pull
échoue ou si l'arbre de travail n'est pas propre. Le pull se désactive avec
`DEPLOY_AUTO_PULL=0`.

Lancé depuis un **worktree** (T3 Code, `~/Documents/dev/…` n'étant pas le dossier
courant), il se relance automatiquement dans le checkout principal — le seul à
contenir `.deploy.env` et `data/` — et s'y déplace (`cd`) : `bun run build` prend
le `package.json` du dossier courant, donc sans ce `cd` il compilait le worktree
puis empaquetait le `.next` périmé du checkout principal. Le script refuse
désormais de continuer si le `BUILD_ID` du `standalone` ne correspond pas au
build qui vient d'être produit.

Le script enchaîne : `bun run build` → préparation du dossier *standalone*
(`.next/standalone` + `.next/static` + `public/` + `assets/`) → sauvegarde de la
version en place dans `backstage-releases/` (5 dernières, hors `node_modules` et
`data/`) → `rsync --delete` (dépendances serveur incluses) → vérification du
bundle → durcissement des permissions (`data/` en 700, fichiers 600) →
redémarrage.

**`data/` n'est jamais écrasé** : `config.json` (réglages choisis sur le
serveur) reste la propriété de la production, seul
`firebase-service-account.json` est synchronisé, le reste des JSON est exclu du
rsync. Un `config.json` local ne doit donc jamais remplacer celui du serveur :
c'est ce qui réinitialisait les modèles à chaque déploiement.

## 4. Premier login

```
https://VOTRE-DOMAINE/login?setupToken=VOTRE_SETUP_TOKEN
```

Le token ne sert qu'une fois. Ensuite, retirez `SETUP_TOKEN` de l'environnement
cPanel (ou du `.deploy.env`) : sans lui, un nouvel enregistrement passkey est
refusé (503) en production.

## 5. Tâches planifiées

Les jobs sont declares par les modules. `bun run cron:list` interroge
l'application (`GET /api/cron`), qui doit donc tourner et repondre avec le secret
`CRON_SECRET` defini. La commande imprime les lignes a coller dans cPanel, avec
l'URL `CRON_BASE_URL` et le secret `$CRON_SECRET` :

```bash
CRON_BASE_URL=https://VOTRE-DOMAINE bun run cron:list
```

Exemple pour les jobs livres (les identifiants viennent des manifestes, et
`cron:list` imprime la liste complete) :

```cron
# Rappels et relances - toutes les minutes
* * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/reminders >/dev/null

# Emploi du temps : notifications de cours et synchronisation CESAR
* * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/schedule-notifications >/dev/null

# Brief du jour - fenetre de 7h a 7h59, l'anti-doublon n'en envoie qu'un
* 7 * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/daily-brief >/dev/null

# Relance des accreditations envoyees depuis 7 jours - toutes les heures
0 * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/accreditations-follow-up >/dev/null

# Assistant mail - messages entrants et confirmations, toutes les 2 minutes
*/2 * * * * curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://VOTRE-DOMAINE/api/cron/email-assistant >/dev/null
```

L'assistant mail (`email-assistant`) depend en plus de quatre elements hors
depot : l'alias Gmail « Envoyer des mails en tant que » `backstage@mprnl.fr`
verifie, une redirection cPanel de `backstage@mprnl.fr` vers le Gmail de Mattia
avec un libelle, et une reconnexion OAuth Google pour le scope
`gmail.settings.readonly`. Sans configuration dans
`data/email-assistant/config.json`, le job ne fait rien.

### Webhook Gmail Pub/Sub (temps reel)

Le cron reste actif comme filet de securite. Pour recevoir les mails en
quelques secondes :

1. Creer un topic Pub/Sub `projects/<projet>/topics/gmail-backstage`.
2. Donner au compte de service Gmail `gmail-api-push@system.gserviceaccount.com`
   le role `Pub/Sub Publisher` sur ce topic.
3. Creer une souscription push vers
   `https://VOTRE-DOMAINE/api/webhooks/gmail` avec authentification OIDC et un
   compte de service dedie, audience egale a l'URL du webhook.
4. Renseigner dans `data/email-assistant/config.json` :
   `"pubsubTopic": "projects/<projet>/topics/gmail-backstage"`.
5. Optionnel dans `.env` : `GMAIL_WEBHOOK_AUDIENCE`, `GMAIL_WEBHOOK_SERVICE_ACCOUNT`
   pour verifier le compte de service, ou `GMAIL_WEBHOOK_TOKEN` pour un test
   manuel. Sans audience configuree, l'URL du webhook est utilisee.

Au premier passage du cron (ou immediatement apres avoir renseigne le topic),
le job appelle `users.watch` et le renouvelle tous les jours des qu'il reste
moins de 24 h. Un webhook peut etre envoye plusieurs fois : le verrou et
l'idempotence du job evite tout doublon.

Les routes sont en `POST` uniquement : sans `-X POST`, cPanel recoit un `405`.
`-fsS` fait echouer le cron sur une reponse HTTP en erreur au lieu de la masquer.

Le cron cPanel doit definir `CRON_SECRET`, ou remplacer `$CRON_SECRET` par sa
valeur. Sans secret en production, `POST /api/cron/[job]` et `GET /api/cron`
repondent `401`. Un job inconnu ou appartenant a un module desactive repond
`404`.

## 6. Rollback

```bash
tar -xzf ~/backstage.mprnl.fr/../backstage-releases/backstage-AAAAMMJJ-HHMMSS.tar.gz -C ~/backstage.mprnl.fr
```

puis redémarrer l'app. `data/` n'est pas concerné par la restauration.
