import type { UnifiedTool } from "@/lib/ai-providers";
import { normalizeToolName } from "@/lib/chat-tool-aliases";

import { resolveCoreTool, runCoreTool } from "./core-tools";
import { toParameters } from "./tool-parameters";
import { createModuleContext } from "./context";
import { registry } from "./registry";
import type { RegisteredTool } from "./registry-core";
import { setModuleToolRunner } from "./tool-runner";

/**
 * Pont entre le noyau de chat et les outils des modules.
 *
 * Le noyau ne connaît plus la liste des outils métier : il demande au registre
 * quels outils sont actifs, il convertit leur schéma Zod en JSON Schema pour le
 * modèle, et il exécute celui que le modèle a choisi. Ajouter un outil à un
 * module n'édite donc aucun fichier du noyau.
 */
export { toParameters } from "./tool-parameters";

export interface ModuleToolRun {
  readonly status: "ok" | "error" | "empty";
  readonly text: string;
}

/**
 * Outil de module correspondant à un nom, ancien ou qualifié.
 * `undefined` si le nom appartient encore au noyau ou n'existe pas.
 */
export function resolveModuleTool(name: string): RegisteredTool | undefined {
  return registry.tool(normalizeToolName(name));
}

/** Outils des modules activés, au format attendu par les providers. */
export function moduleTools(): UnifiedTool[] {
  return registry.tools.map((tool) => ({
    name: tool.name,
    description: tool.definition.description,
    parameters: toParameters(tool.definition.params),
  }));
}

/** Le nom est-il porté par un module ? (`add_reminder` répond oui, par alias.) */
export function isModuleTool(name: string): boolean {
  return resolveModuleTool(name) !== undefined;
}


/**
 * Valide les arguments avec le schéma du module, puis exécute l'outil.
 *
 * Le statut vient du `ToolOutput` du module, jamais d'une lecture du texte :
 * c'est ce qui empêche d'annoncer une action qui n'a pas eu lieu.
 */
export async function runModuleTool(
  tool: RegisteredTool,
  args: unknown
): Promise<ModuleToolRun> {
  const parsed = tool.definition.params.safeParse(args);
  if (!parsed.success) {
    return {
      status: "error",
      text: `Erreur : ${parsed.error.issues[0]?.message ?? "arguments invalides"}`,
    };
  }

  try {
    const output = await tool.definition.run(
      parsed.data,
      createModuleContext(tool.moduleId)
    );
    return { status: output.status, text: output.text };
  } catch (error) {
    return {
      status: "error",
      text: `Erreur : ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Execute un outil de module par son nom, sans la confirmation du chat.
 *
 * Le nom est normalise (alias compris), les arguments valides par le schema de
 * l'outil, puis le module tourne avec son propre contexte. Nom inconnu,
 * arguments invalides et exception rendent `error` avec un texte francais,
 * jamais un throw : un flux appelant (validation par mail) porte sa propre
 * confirmation.
 */
export async function runToolDirect(
  name: string,
  input: unknown
): Promise<ModuleToolRun> {
  const tool = resolveModuleTool(name);
  if (tool) return runModuleTool(tool, input);
  const coreTool = resolveCoreTool(normalizeToolName(name));
  if (!coreTool) {
    return {
      status: "error",
      text: `Erreur : outil inconnu (${name}).`,
    };
  }
  const parsed = coreTool.params.safeParse(input);
  if (!parsed.success) {
    return {
      status: "error",
      text: `Erreur : ${parsed.error.issues[0]?.message ?? "arguments invalides"}`,
    };
  }
  try {
    const output = await runCoreTool(coreTool, parsed.data as Record<string, unknown>);
    return { status: output.status, text: output.text };
  } catch (error) {
    return {
      status: "error",
      text: `Erreur : ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Enregistre le pont comme runner du contexte. Idempotent : chaque point
 * d'entree qui cree un contexte ou execute un job l'appelle avant usage, sans
 * dependre de l'ordre des imports.
 */
export function initializeModuleTools(): void {
  setModuleToolRunner(runToolDirect);
}

// Le pont s'enregistre des son chargement pour les chemins de chat existants ;
// les points d'entree hors chat appellent explicitement `initializeModuleTools`.
initializeModuleTools();
