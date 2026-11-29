import { z } from "zod";

/**
 * Schémas de données des shootings photo.
 *
 * `looseObject` : les champs inconnus sont conservés. Le fichier historique
 * `data/photo-shoots.json` a pu être écrit par une version antérieure ou par un
 * autre outil ; les supprimer à la première écriture serait une perte de
 * données silencieuse.
 */
export const photoShootStatusSchema = z.enum([
  "upcoming",
  "done",
  "on_pc",
  "sorted",
  "edited",
  "exported",
  "sent",
]);

export const photoShootSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string(),
  date: z.string(),
  client: z.string(),
  status: photoShootStatusSchema,
  galleryLink: z.string().optional(),
  photosSent: z.number().optional(),
  notes: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const photoShootsDataSchema = z.looseObject({
  shoots: z.array(photoShootSchema),
});

export type PhotoShootStatus = z.infer<typeof photoShootStatusSchema>;
export type PhotoShoot = z.infer<typeof photoShootSchema>;
export type PhotoShootsData = z.infer<typeof photoShootsDataSchema>;

export const emptyPhotoShoots: PhotoShootsData = { shoots: [] };
