# BS-calendar

Google Calendar : creation, modification, suppression et recherche.

Extrait du depot noyau BACKSTAGE (issue #284). Le module n'importe que
`@backstage/module-kit` et `zod`, fournis par l'hote.

## Contrat

| Champ | Valeur |
| --- | --- |
| `id` | `calendar` |
| `apiVersion` | `1` |
| `version` | `1.0.0` |
| `capabilities` | aucune capacite directe ; les jetons OAuth restent dans le noyau, via `ctx.calendar` |

Outils :
- `create` (effet externe, sans confirmation)
- `update` (effet externe)
- `delete` (effet externe)
- `search` (lecture non fiable)

## Donnees

Aucune donnee locale.

L'hote doit fournir : `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.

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
