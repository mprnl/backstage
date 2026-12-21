import type { ModuleAgent } from "@backstage/module-kit";

/** Porteur injectable de l'agent Backstage, evite un cycle contexte/chat. */
export type ModuleAgentRunner = ModuleAgent["run"];

let runner: ModuleAgentRunner | undefined;

export function setModuleAgentRunner(next: ModuleAgentRunner): void {
  runner = next;
}

export function getModuleAgentRunner(): ModuleAgentRunner | undefined {
  return runner;
}
