/**
 * Runner des outils de modules injecte dans le contexte.
 *
 * Le contexte ne connait pas le pont d'outils : il demande ce runner a
 * l'execution. Le pont s'enregistre au chargement, ce qui evite tout cycle
 * entre `kernel/context`, `kernel/tool-bridge` et le registre.
 */
export type ModuleToolRunner = (
  name: string,
  input: unknown
) => Promise<{
  readonly status: "ok" | "error" | "empty";
  readonly text: string;
}>;

let runner: ModuleToolRunner | undefined;

/** Enregistre le runner appele par `ctx.tools.run` (`undefined` le retire). */
export function setModuleToolRunner(next: ModuleToolRunner | undefined): void {
  runner = next;
}

/** Runner courant, ou `undefined` tant que le pont n'est pas charge. */
export function getModuleToolRunner(): ModuleToolRunner | undefined {
  return runner;
}
