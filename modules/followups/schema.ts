import { z } from "zod";

/**
 * Schemas de donnees des relances.
 *
 * `looseObject` : les champs inconnus sont conserves. Le noyau lit encore ce
 * fichier pour envoyer la notification d'echeance ; une version anterieure a pu
 * laisser des champs que ce module ne connait pas encore. Les supprimer a la
 * premiere ecriture serait une perte de donnees silencieuse.
 */
export const intentionStatusSchema = z.enum(["pending", "done", "cancelled"]);

export const intentionSchema = z.looseObject({
  id: z.string().min(1),
  subject: z.string(),
  message: z.string().optional(),
  dueAt: z.string().min(1),
  status: intentionStatusSchema,
  createdAt: z.string(),
  resolvedAt: z.string().optional(),
});

export const intentionsDataSchema = z.looseObject({
  intentions: z.array(intentionSchema),
});

export type Intention = z.infer<typeof intentionSchema>;
export type IntentionsData = z.infer<typeof intentionsDataSchema>;

export const emptyIntentions: IntentionsData = { intentions: [] };
