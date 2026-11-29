# BS-concerts

Concerts suivis et preparation terrain : meteo, infos salle, checklist photo.

Extrait du depot noyau BACKSTAGE (issue #284). Le module n'importe que
`@backstage/module-kit` et `zod`, fournis par l'hote.

## Contrat

| Champ | Valeur |
| --- | --- |
| `id` | `concerts` |
| `apiVersion` | `1` |
| `version` | `1.0.0` |
| `capabilities` | `filesystem: "module-data"` ; meteo et recherche via `ctx.weather` et `ctx.web` |

Outils :
- `list` (lecture non fiable)
- `prepare` (lecture non fiable)

## Donnees

`data/concerts.json`, chemin historique conserve via `legacyPath`.

L'hote doit fournir : `OPENWEATHERMAP_API_KEY`, `BRAVE_SEARCH_API_KEY`.

## Modele de confiance

Pas de sandbox : un module s'execute dans le processus du noyau avec les memes
droits. Les capacites declarees sont indicatives, elles ne sont pas appliquees.
N'installe que du code que tu peux lire.

## Tests

Le kit n'est pas publie sur npm. Les tests pointent vers un checkout du noyau :

```bash
BACKSTAGE_KIT=/chemin/vers/backstage/packages/module-kit/src bun run test
bun run typecheck
```
