# BS-followups

Relances datees : programme une relance et notifie a l'echeance.

Extrait du depot noyau BACKSTAGE (issue #284). Le module n'importe que
`@backstage/module-kit` et `zod`, fournis par l'hote.

## Contrat

| Champ | Valeur |
| --- | --- |
| `id` | `followups` |
| `apiVersion` | `1` |
| `version` | `1.0.0` |
| `capabilities` | `filesystem: "module-data"` |

Outils :
- `schedule` (ecriture locale verifiee par relecture)

## Donnees

`data/intentions.json`, chemin historique conserve via `legacyPath`.

Aucune variable d'environnement propre.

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
