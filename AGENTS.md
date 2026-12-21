<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# BACKSTAGE — instructions agent

Assistant personnel PWA : chat IA, rappels, calendrier, mails, mémoire, photo.
Mono-utilisateur, auth par passkey, données JSON locales.

Le **détail des mécanismes** (chat, mémoire, CESAR, notifications, OAuth, pièges
de déploiement) est dans [`docs/architecture.md`](docs/architecture.md).
Ce fichier ne garde que les règles qui font casser le build ou la prod.

---

## Règles d'or

1. **`proxy.ts` protège tout par défaut.** Une nouvelle route est privée sauf
   ajout explicite dans `PUBLIC_PATHS` / `PUBLIC_API_PREFIXES`. La vitrine
   (`/`, `/en`) reste publique, mais une session valide renvoie vers `/chat`.
2. **Server Actions : donnée brute + `throw`.** Pas de wrapper `{ ok, error }`.
3. **`requireSession()` en première ligne** de chaque Server Action.
4. **Bun uniquement** : `bun run <script>`, jamais `npm`/`yarn`/`bun build`.
5. **`data/` est gitignoré et contient des secrets réels** : ne jamais l'afficher,
   le committer ni le logger.
6. **Committer chaque unité de travail vérifiée**, message en français.
   Working tree propre en fin de tâche.
7. **Tout constat trouvé ouvre une issue**, immédiatement, avec sa preuve
   (fichier, ligne, commande). Défaut, dette, écart de comportement, observation
   utile : jamais seulement dans la réponse ou dans un commentaire de PR. Un
   constat corrigé dans la même session est cité dans le corps de la PR à la
   place.
8. **Aucun module n'importe le noyau.** Un fichier de `modules/*` ne peut pas
   importer `@/lib/*`, `@/app/*` ni `@/components/*` : il consomme une capacité
   du kit (`ctx.ai`, `ctx.agent`, `ctx.net`, `ctx.notify`, `ctx.mail`, `ctx.tools`,
   `ctx.weather`, `ctx.github`, `ctx.calendar`, `ctx.web`, `ctx.brief`,
   `ctx.activity`) ou
   demande une capacité au contrat. La règle `modules-sans-noyau` de
   `bun run boundaries` le refuse en `error` ; sa liste d'exceptions par module
   ne doit que décroître.

---

## Stack

|               |                                                                  |
| ------------- | ---------------------------------------------------------------- |
| Runtime       | Bun (`bun.lock`)                                                 |
| Framework     | Next.js 16.4.6 — App Router, `output: "standalone"`              |
| React         | 19.2.4                                                           |
| CSS           | Tailwind v4 via `@tailwindcss/postcss`                           |
| Validation    | Zod 4                                                            |
| Auth          | Passkey WebAuthn (`@simplewebauthn/*`) + JWT maison              |
| IA            | SDK OpenAI 6 + Anthropic, unifiés dans `lib/ai-providers/`       |
| Data          | JSON dans `data/`, écritures atomiques                           |
| Push          | `web-push` (VAPID) + FCM Android                                 |
| Tests         | Vitest 4 (node) + Playwright                                     |
| UI            | `lucide-react`, `react-markdown` + `remark-gfm`                  |

**Pas de Capacitor.** L'app native est un TWA (`android/`) + FCM : les passkeys
WebAuthn cassent sous Capacitor. Voir `docs/android-apk.md`.

---

## Commandes

| Usage             | Commande                                      |
| ----------------- | --------------------------------------------- |
| Dev               | `bun dev`                                     |
| Build             | `bun run build`                               |
| Prod              | `bun run start`                               |
| Lint              | `bun run lint`                                |
| Plafond warnings  | `bun run lint:budget`                         |
| Refs doc          | `bun run check:docs`                          |
| Frontières        | `bun run boundaries`                          |
| Vérif. locale CI  | `bun run verify`                              |
| Typecheck         | `bunx tsc --noEmit`                           |
| Typecheck strict  | `bun run typecheck:strict`                    |
| Tests unitaires   | `bun run test`                                |
| Couverture        | `bun run test:coverage`                       |
| Fonctions mortes  | `bun run coverage:functions`                  |
| Tests E2E         | `bun run test:e2e`                            |
| Setup local       | `bun run setup`                               |
| Setup sans cle IA | `bun run setup:dev`                           |
| Reset passkey     | `bun run reset:passkey`                       |
| Module externe    | `bun run module:add <url>#<ref>`              |
| Modules installés | `bun run module:list` / `module:doctor`       |
| Jobs planifiés    | `bun run cron:list` / `cron:<job>`            |
| APK Android       | `cd android && ./gradlew :app:assembleRelease`|

⚠️ `bun build` est le bundler Bun et **ne construit pas** l'app Next.

⚠️ `bun run setup` (`scripts/setup.ts`) génère `AUTH_SECRET`, `SETUP_TOKEN`, la
paire VAPID et `WEBAUTHN_*` dans `.env.local`. Idempotent. Sans lui, le premier
enregistrement passkey est refusé (503) en production.

---

## Arborescence

```
app/                pages, Server Actions (actions/), Route Handlers (api/)
app/m/[module]/     route unique du slot `page` des modules (coquille du noyau)
app/globals.css     tokens, primitives .ui-*, animations
components/
  ui/               primitives qui délèguent l'apparence aux classes .ui-*
  layout/           AppShell, Chrome, ContextPanel, FluxTimeline
  chat/ landing/ widgets/ brain/
lib/
  storage/          CRUD par domaine
  types/            types par domaine (barrel @/lib/types)
  ai-providers/     openai, anthropic, models, config
  app-config.ts     réglages applicatifs (data/config.json), lus par getConfig()
  config.ts         lecteur unique de process.env (schéma Zod, démarrage)
  chat-runs.ts      registre des générations de chat
  cesar-client.ts   CESAR, fetch HTTP pur
  kernel/           registre, actions, pont d'outils, outils noyau, politique, actions en attente
packages/
  module-kit/       contrat de module : defineModule, defineTool, defineAction (#84)
modules/
  index.ts          racine de composition : la seule liste de modules du dépôt
  accreditations/   scan des emails d'accréditation, fiches et relance J+7
  calendar/         Google Calendar (création externe, recherche non fiable)
  concerts/         concerts suivis et préparation terrain (non fiable)
  daily-brief/      job du brief du jour (aucune page, aucun outil)
  email-assistant/  assistant mail : mails entrants, recapitulatif prive, confirmations, brouillon Gmail
  emails/           Gmail (lecture non fiable, envoi confirmé)
  followups/        relances datées (écriture vérifiée par relecture)
  github/           issues GitHub (lecture non fiable, création externe)
  photo/            shootings photo (écritures vérifiées par relecture)
  reminders/        module pilote (#84), outils, actions, prompt, store, schéma
  schedule/         emploi du temps CESAR en lecture
  watch-later/      outil, actions, page, rail, panneau, carte d'accueil
  weather/          outil météo (lecture externe non fiable)
  web/              recherche web et métadonnées de page (non fiable)
modules.config.json quels modules sont activés (committé, lu à l'exécution)
modules.lock.json   repo, ref, commit et date des modules externes (committé)
e2e/  scripts/  android/  public/
docs/               architecture.md, self-hosting, deploy-cpanel, android-apk
```

| Composant utilisé par     | Emplacement                               |
| ------------------------- | ----------------------------------------- |
| Une seule page            | `app/<page>/MonComposant.tsx`             |
| Plusieurs pages           | `components/<catégorie>/MonComposant.tsx` |
| Primitive UI générique    | `components/ui/`                          |

⚠️ **Design system** : un bouton, une carte, une tuile, une plaque, une puce ou
un champ n'a **qu'une** définition — les classes `.ui-*` de `app/globals.css`
(`@layer components`). Les composants de `components/ui/` traduisent une API en
classes ; ils n'écrivent jamais une couleur ni un rayon. Pas de `!` : utiliser
une variante (`--sm`, `--xs`, `--icon`, `--block`, `--area`, `--tile`).
Tout est décrit dans `docs/design.md`.

---

## Server Actions — pattern canonique

```ts
"use server";

import { requireSession } from "@/lib/session";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { addReminder, logActivity } from "@/lib/storage";
import type { Reminder } from "@/lib/types";

const createReminderSchema = z.object({
  title: z.string().trim().min(1, "Titre requis"),
  dueAt: z.string().min(1, "Date d'echeance requise"),
});

export async function createReminder(input: {
  title: string;
  dueAt: string;
}): Promise<Reminder> {
  await requireSession(); // 1. auth systématique

  const parsed = createReminderSchema.safeParse(input); // 2. Zod
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Payload invalide");
  }

  const reminder = await addReminder(parsed.data); // 3. storage
  await logActivity("reminder_created", `Rappel créé : ${reminder.title}`);
  revalidatePath("/reminders"); // 4. revalidation

  return reminder; // 5. donnée BRUTE
}
```

- **Retour** : la donnée brute. **Jamais** de wrapper.
- **Erreur** : `throw new Error("message en français")`, sans accent.
- **Validation** : Zod en tête de fichier, `.strict()` sur les updates,
  `safeParse` puis throw du premier `issue.message`.
- **IDs** : `if (!id || typeof id !== "string") throw new Error("Identifiant requis")`.
- **Revalidation** : `revalidatePath` uniquement (`revalidateTag` n'est pas utilisé).
- **Recouvrement assumé** Actions ↔ Route Handlers (`/api/reminders/[id]/done`,
  `/api/memory/remember`, `/api/gallery`…) pour les clients non-React. Toute
  modification d'un côté doit être répercutée de l'autre.

⚠️ **Module migré (#84)** : la logique vit dans `modules/<id>/actions.ts`, et
`app/actions/*.ts` ne garde qu'une coquille qui appelle `kernelAction`. Le noyau
porte la session, la validation Zod, le journal d'activité et la revalidation
déclarée par l'action (`revalidate: ["/m/watch-later"]`) ; un module ne doit plus
importer `requireSession` ni `revalidatePath`. `app/actions/reminders.ts` est le
modèle.

⚠️ **Page d'un module** : elle n'importe pas `kernelAction` (cycle registre →
module → page → registre). La route `/m/[module]` fournit
`ModuleActionsProvider` + `useModuleAction()` (kit) : `useModuleAction()("create",
input)` passe par la Server Action generique `app/m/actions.ts`, qui appelle
`kernelAction("<id>.<action>", input)`. La securite est identique (session,
registre actif, validation Zod).

⚠️ **Rail d'un module** : le chrome est client, il ne peut pas importer le
registre. Le module declare son icone avec `railIcon()` du kit (trace SVG
declaratif, pas un composant client) ; `/api/modules/rail` la sert en SVG
statique, `LeftNav` et `MobileBottomNav` l'ajoutent apres les destinations
coeur. Un module desactive n'y figure pas. Ajouter un module n'exige aucune
edition de `Chrome.tsx`.

⚠️ **Panneau d'un module** : `ui.panel` est monte une seule fois dans
`app/layout.tsx` (serveur, via le registre) et transmis au chrome client par
`ModulePanelProvider` / `useModulePanels` (kit). `ContextPanel` ajoute une vue
par panneau actif ; le libelle vient du rail, sinon du module. Un panneau est
donc un composant client ordinaire, contrairement a l'icone du rail.

⚠️ **Bloc de prompt** : un module declare `prompt: [{ id, priority, render }]`,
jamais du texte fige. `lib/kernel/prompt.ts` ordonne par priorite decroissante,
tronque a 400 caracteres par bloc et 1500 au total ; un `render` qui leve est
journalise et retire, le tour continue. `lib/chat-prompts.ts` ne code plus le
bloc des rappels : il appelle `renderModulePrompts(registry)`.

⚠️ **Carte d'accueil** : `ui.homeCard` est montee avec les panneaux dans
`app/layout.tsx` et transmise par `ModuleHomeCardProvider` / `useModuleHomeCards`
(kit) ; `HomeHero` l'affiche sous les raccourcis. Meme modele de confiance que
les panneaux (composant client, actions via `useModuleAction`).

⚠️ **Gestion des modules** : `modules.config.json` est lu **a l'execution** par
`lib/kernel/registry.ts` (`readRuntimeConfig`, cache invalide par l'action), donc
activer ou desactiver ne demande plus de rebuild ; un ajout ou un retrait touche
`modules/index.ts` et en exige toujours un. `/settings/modules`
(`app/settings/modules/page.tsx` + `ModulesList.tsx`) affiche l'etat du registre
en cours, jamais la seule intention de la config. `app/actions/modules.ts` expose
`listInstalledModules`, `setModuleEnabled`, `installModuleFromSource`,
`removeModuleById` (session, Zod strict, journal d'activite) ; la logique vit
dans `lib/kernel/module-admin.ts`, avec `modulesRoot()` remplacable par un depot
temporaire dans les tests.

---

## Data layer

`lib/storage-core.ts` fournit `writeJsonAtomic`, `mutateJson`, `readJsonSafe`,
`readOrCreate`, `maybeBackup`. Depuis #84, le moteur vit dans
`packages/module-kit/src/storage-core.ts` ; `lib/storage-core.ts` ne fait plus
que le ré-exporter, pour qu'un module distribué puisse persister sans importer
l'intérieur du noyau.

⚠️ `lib/storage.ts` est un barrel **partiel** : il ne ré-exporte de
`storage-core` que `readJsonSafe` et `writeJsonAtomic`. Pour `mutateJson`,
`readOrCreate`, `maybeBackup`, importer `@/lib/storage-core` directement.

Fichiers `data/` : accreditations, activity, chat-history, concerts, config,
consent, demo-calls, email-assistant, emails, fcm-devices, fcm-pair-codes, gallery, intentions,
leetcode, live-notifs, memory, notified-briefs, passkey-pair-codes, photo-shoots,
push-subscriptions, reminders, schedule, server-cache, users, watch-later.
Tokens OAuth : `calendar-token`, `gmail-token`, `microsoft-todo-token`,
`firebase-service-account`. Backups : `data/backups/`.

**Types** : `lib/types/<domaine>.ts`, barrel pur dans `lib/types.ts`.
Toujours importer depuis `@/lib/types`.

---

## Sécurité

- `proxy.ts` (runtime Node) utilise `lib/session-edge.ts`. Sans session :
  `401 JSON` pour `/api/*`, `redirect("/login")` sinon. Exception publique
  verifiee applicativement : `POST /api/webhooks/gmail` (OIDC Google ou jeton
  partage configure).
- Dans les Server Actions, importer `lib/session.ts` (jamais `session-core` ni
  `session-edge`).
- Routes sensibles (`/api/chat/confirm`, `/api/chat/stop`, `/install.sh`,
  appairage passkey/APK) : voir `docs/architecture.md`.
- `checkRateLimit` n'est branché que sur `/api/chat`. Pas de CSRF actif
  (`SameSite=lax` seul) : signale toute action coûteuse ajoutée.

---

## Tests

- **Vitest** (`environment: "node"`, alias `@` → racine) dans `lib/__tests__/`,
  `app/actions/__tests__/`, `app/calendar/__tests__/`, `app/api/chat/__tests__/`.
- Test dépendant du FS : mocker `process.cwd()` **puis** `await import()` le
  module storage. `lib/__tests__/__fs-mock-helper.ts` ne doit jamais importer de
  code projet (dépendances circulaires).
- **Playwright** : `workers: 1`, deux projets (`chromium` authentifié via
  `e2e/.auth/state.json`, `no-auth`). Les specs ne déclenchent **aucune
  mutation** et n'appellent pas le backend IA. `e2e/.auth/` ne se committe pas.
- **Couverture** : `bun run test:coverage` écrit `coverage/coverage-final.json`.
  `bun run coverage:functions` lit ce fichier et liste les fonctions jamais
  appelées dans `lib/`, `modules/`, `packages/`, `app/api/` et `app/actions/`
  (code 1 si une manque,
  `--warn` pour la CI en observation, exclusions justifiées dans
  `scripts/coverage-functions.ts`). Le workflow `coverage.yml` publie la liste
  dans le job summary sans bloquer ; le gate bloquant reste `ci.yml`.
  Interprétation et ajout d'un test :
  [`docs/contributing/tests.md`](docs/contributing/tests.md).

---

## Variables d'environnement

`.env.local` contient des credentials réels : ne jamais l'afficher ni le logger.
`process.env` ne se lit **que** dans `lib/config.ts` (schéma Zod, une seule
source de vérité). Ailleurs, importer `getConfig()` : `app-config.ts` porte les
réglages applicatifs JSON, `config.ts` porte l'environnement.
Modèle commenté : [`.env.example`](.env.example).

Obligatoires : `NEXT_PUBLIC_API_URL`, `IA_API_KEY`, `AUTH_SECRET`,
`WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGIN`, `SETUP_TOKEN`.
Options : Google, Microsoft, `OPENWEATHERMAP_API_KEY`, `BRAVE_SEARCH_API_KEY`,
`GITHUB_TOKEN` + `GITHUB_REPO` (issues creees par l'agent ; `GITHUB_REPO` doit
suivre le depot courant, `mprnl/backstage` en production ; `GITHUB_TOKEN` est
remplace par `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID` et
`GITHUB_APP_PRIVATE_KEY_PATH` quand on prefere une GitHub App, sans
renouvellement annuel),
VAPID, `CRON_SECRET`/`CRON_BASE_URL`, `CESAR_*`, `GOOGLE_TESTING_EXPIRY`,
`ANDROID_CERT_SHA256`, `GROQ_API_KEY` (extractions JSON, `GROQ_API_KEYS` pour
un pool de comptes, `GROQ_MODEL`, `GROQ_BASE_URL` et `GROQ_SCAN_DELAY_MS`
optionnels),
`AI_PROVIDER=mock` (fournisseur IA factice),
`DEV_AUTH_BYPASS=true` (session locale hors production).
Déploiement : `.deploy.env.example`.

Contrat du provider IA (session header, baseURL des deux SDK, modèles qui
périment) : `docs/architecture.md` § *Contrat du provider IA*.

---

## Conventions

- **Alias** `@/*` → racine, partout.
- **Nommage** : `kebab-case.ts` pour `lib/`, `PascalCase.tsx` pour les
  composants. ASCII uniquement.
- **Logging** : `console.error` / `console.warn` avec préfixe module
  (`[watch-later]`, `[storage]`).
- **Directives** : `"use server"` en tête des fichiers `app/actions/*`,
  `"use client"` sur les composants interactifs.
- **Langue** : messages utilisateur et commits en français ; code et identifiants
  en anglais.
- **Responsabilité unique** : avant de découper, lire `docs/architecture/srp.md`.
  Le critère est « quels changements extérieurs obligent à modifier cette
  unité ? », pas le nombre de lignes.
- Ne jamais committer `.env*`, `.deploy.env`, `data/`, `android/data/`,
  `coverage/`, `test-results/`, `*.tsbuildinfo`, `e2e/.auth/`.

---

## Documentation

| Fichier                | Contenu                                                  |
| ---------------------- | -------------------------------------------------------- |
| `docs/README.md`       | **point d'entrée unique** : ordre de lecture et trois parcours |
| `README.md`            | vitrine courte, pointe vers `docs/README.md`             |
| `AGENTS.md`            | règles agent (ce fichier)                                |
| `CONTRIBUTING.md`      | installation dev, commandes, conventions, périmètre      |
| `docs/installation.md` | installation, variables, commandes, structure du dépôt    |
| `docs/utilisation.md`  | fonctionnalités, écrans, décisions techniques            |
| `docs/contributing/`   | carte du code, tutoriel première PR, tests E2E           |
| `docs/architecture.md` | invariants détaillés (chat, mémoire, CESAR, push, OAuth) |
| `docs/architecture/srp.md` | charte de responsabilité unique + checklist de revue |
| `docs/design.md`       | tokens, typographie, composants `.ui-*`, motion          |
| `docs/product.md`      | objectif, utilisateurs, modules, ton                      |
| `docs/self-hosting.md` | Docker, variables, HTTPS, backups                        |
| `docs/deploy-cpanel.md`| déploiement mutualisé + crontab                          |
| `docs/android-apk.md`  | TWA + FCM (build, signature, appairage)                  |
| `.env.example`         | variables d'environnement commentées                     |

---

## Dette technique connue

À ne pas corriger spontanément :

1. Server Actions non rate-limitées (seul `/api/chat` l'est).
2. `components/reminders/` et `components/watch-later/` vides.
3. Route Handlers ↔ Server Actions : recouvrement à maintenir à la main.
4. `data/.setup-consumed` : marqueur du bootstrap consommé — purger via
   `bun run reset:passkey` uniquement.
5. Docker : `NEXT_PUBLIC_VAPID_PUBLIC_KEY` est inliné au build (ARG) ; un rebuild
   est requis si la clé change.

---

## Si tu bloques

1. API Next.js incertaine → `node_modules/next/dist/docs/`
2. Auth / routing → `proxy.ts`, puis `lib/session.ts`
3. Pattern d'action → `app/actions/reminders.ts`
4. Question produit → `docs/product.md` ; UI → `docs/design.md`
5. Déploiement → `docs/self-hosting.md`, `docs/deploy-cpanel.md`
6. Pattern inconnu → lire un fichier voisin et l'imiter
7. Ambiguïté d'architecture → demander, ne pas deviner

---

## Maintenance de ce fichier

Toute modification structurelle (nouveau dossier racine, changement de
`proxy.ts`, nouveau script `package.json`, nouveau provider OAuth, nouvelle
variable d'env, nouvel outil) doit être répercutée ici **dans le même commit**.
Un `AGENTS.md` périmé est plus dangereux qu'un `AGENTS.md` absent.
