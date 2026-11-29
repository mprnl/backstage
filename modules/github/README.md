# BS-github

Issues GitHub du depot du projet : lister et creer.

Extrait du depot noyau BACKSTAGE (issue #284). Le module n'importe que
`@backstage/module-kit` et `zod`, fournis par l'hote.

## Contrat

| Champ | Valeur |
| --- | --- |
| `id` | `github` |
| `apiVersion` | `1` |
| `version` | `1.0.0` |
| `capabilities` | aucune capacite directe ; le client arrive par `ctx.github` |

Outils :
- `create_issue` (effet externe, sans confirmation)
- `list_issues` (lecture non fiable)

## Donnees

Aucune donnee locale.

L'hote doit fournir : `GITHUB_TOKEN`, `GITHUB_REPO`.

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
