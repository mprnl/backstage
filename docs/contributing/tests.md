# Tests unitaires et couverture

Les tests E2E ont leur propre guide : [`tests-e2e.md`](./tests-e2e.md). Ce
document couvre Vitest, les planchers de couverture et le suivi des fonctions.

## Commandes

| Commande | Effet |
| --- | --- |
| `bun run test` | suite Vitest complete, sans mesure |
| `bun run test:coverage` | suite Vitest + planchers bloquants + rapport |
| `bun run coverage:functions` | liste les fonctions jamais appelees |
| `bun run coverage:functions -- --warn` | meme liste, mais sort toujours en 0 |
| `bunx vitest run lib/__tests__/utils.test.ts` | un seul fichier |
| `bunx vitest run -t "nom du test"` | un seul cas |

`test:coverage` ecrit son rapport dans `coverage/` : le fichier JSON detaille
alimente le script de fonctions, le fichier LCOV s'ouvre dans un outil LCOV ou
dans l'onglet Coverage de VS Code.

## Lire le rapport

Vitest affiche quatre colonnes par fichier :

| Colonne | Sens |
| --- | --- |
| Statements | instructions executees |
| Branches | `if`, ternaires, `??`, `catch` traverses |
| Functions | fonctions declarees et appelees au moins une fois |
| Lines | lignes couvertes |

Une ligne `90 | 50 | 0 | 90` signifie : les instructions passent, mais la
moitie des branches et aucune fonction ne sont exercees. Une fonction a 0 est
un chemin mort pour les tests, pas une fatalite de moyenne.

Les planchers de `vitest.config.ts` sont des minima globaux. Ils ne peuvent que
monter : les baisser pour faire passer une PR est une regression.

## Fonctions non couvertes

Le seuil global est une moyenne : un gros fichier bien teste peut masquer un
fichier critique jamais importe. Apres `bun run test:coverage` :

```bash
bun run coverage:functions
```

Sortie type :

```
Fonctions non couvertes : 417 / 1438 (29.0 %), 78 fichier(s).

lib/daily-brief.ts (25/27)
  L12 isBriefAlreadySent
  L31 markBriefSent
```

Perimetre : `lib/`, `modules/`, `packages/`, `app/api/` et `app/actions/`.
Le code de sortie vaut :

- `0` : toutes les fonctions du perimetre sont couvertes, ou mode `--warn` ;
- `1` : au moins une fonction n'est appelee par aucun test ;
- `2` : rapport absent ou illisible, lancer `bun run test:coverage` d'abord.

Le script accepte aussi `--markdown` pour un resume lisible dans
`$GITHUB_STEP_SUMMARY`, et `--report <chemin>` pour un autre fichier JSON.

### Exclusions

La liste vit dans `scripts/coverage-functions.ts` (`EXCLUSIONS`), avec une
raison par entree. Elle ne contient que des fichiers sans code executable ou
sans chemin Node testable :

- `lib/types.ts` et `lib/types/**` : types purs ;
- `lib/landing/gsap.ts` : animation navigateur.

Ajouter une exclusion demande une justification dans le meme commit. Un fichier
testable ne s'exclut pas pour faire passer le script.

### CI

`.github/workflows/coverage.yml` mesure la couverture sur les PR vers `main` et
les push sur `main`. Il ne bloque pas encore : `test:coverage` est en
`continue-on-error`, le script tourne en `--warn`, et le detail part dans le job
summary. Le gate bloquant reste le job `tests` de `ci.yml`.

## Ajouter un test

Un fichier de test vit a cote du code : `lib/__tests__/<sujet>.test.ts`,
`modules/<id>/__tests__/<sujet>.test.ts`, `app/<zone>/__tests__/<route>.test.ts`.
Pas de reseau, pas de `data/` reel, pas de `process.env` reel. Pour un module de
stockage, mocker `process.cwd()` puis `await import()` le module, comme decrit
dans `AGENTS.md`.

Viser d'abord les fonctions listees par `coverage:functions`, en commencant par
les branches d'erreur et les cas limites. Une fonction couverte par un test qui
n'assortit rien ne vaut pas mieux qu'une fonction morte.
