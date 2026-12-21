import { setModuleAgentRunner } from "./agent-runner";
import { runAgent } from "./agent-runtime";
import { initializeModuleTools } from "./tool-bridge";

/**
 * Initialise le noyau conversationnel pour un point d'entree hors chat :
 * execution des outils du registre et agent complet (meme IA que le chat).
 */
export function initializeKernelRuntime(): void {
  initializeModuleTools();
  setModuleAgentRunner(runAgent);
}
