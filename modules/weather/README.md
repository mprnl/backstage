# BS-weather

Meteo actuelle d'une ville : temperature, ressenti, humidite, vent.

Extrait du depot noyau BACKSTAGE (issue #284). Le module n'importe que
`@backstage/module-kit` et `zod`, fournis par l'hote.

## Contrat

| Champ | Valeur |
| --- | --- |
| `id` | `weather` |
| `apiVersion` | `1` |
| `version` | `1.0.0` |
| `capabilities` | aucune capacite directe ; la meteo arrive par `ctx.weather` |

Outils :
- `get` (lecture non fiable)

## Donnees

Aucune donnee locale.

L'hote doit fournir : `OPENWEATHERMAP_API_KEY`.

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
