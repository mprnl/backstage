import { z } from "zod";

/** Schema Zod d'un outil converti en JSON Schema pour le modele. */
export function toParameters(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  // `$schema` n'est pas une contrainte d'arguments : certains providers le
  // rejettent ou l'exposent au modele comme un champ attendu.
  delete json.$schema;
  return json;
}
