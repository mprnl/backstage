import { jsonStore } from "@backstage/module-kit/json-store";

import { emptyPhotoShoots, photoShootsDataSchema } from "./schema";

/**
 * Store du module.
 *
 * `legacyPath` : les données vivent encore dans `data/photo-shoots.json`, le
 * fichier historique. Le module lit et écrit exactement le fichier que
 * l'application utilisait avant lui, sans le déplacer.
 */
export const photoShootsStore = jsonStore({
  moduleId: "photo",
  file: "photo-shoots.json",
  legacyPath: "photo-shoots.json",
  schema: photoShootsDataSchema,
  fallback: emptyPhotoShoots,
});
