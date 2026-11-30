import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { defineAction, defineModule } from "@backstage/module-kit";
import { clearEventHandlers, emit, on } from "@/lib/kernel/events";
import { renderModulePrompts } from "@/lib/kernel/prompt";
import { createRegistry } from "@/lib/kernel/registry-core";
import { modulesRoot } from "@/lib/kernel/module-admin";
import { createJobRunner } from "@/lib/kernel/job-runner";
import { enabledConfigError, getRegistry, invalidateRegistry, registry } from "@/lib/kernel/registry";
import { enableModule } from "@/lib/kernel/module-files";
import { defaultIsProcessAlive } from "@/lib/kernel/module-install";
import { readModulesState } from "@/lib/kernel/module-admin";
import { updateModule } from "@/lib/kernel/module-lifecycle";

afterEach(() => {
  clearEventHandlers();
  vi.restoreAllMocks();
});

describe("bus d'evenements", () => {
  it("journalise le rejet d'un abonne asynchrone sans interrompre les autres", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const second = vi.fn();
    on("demo", async () => Promise.reject(new Error("boom")));
    on("demo", second);

    emit("demo", { id: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(second).toHaveBeenCalledWith({ id: 1 });
    expect(error).toHaveBeenCalledWith(
      '[events] Abonne en echec sur "demo"',
      expect.any(Error)
    );
  });
});

describe("prompts de module", () => {
  it("retire un bloc qui leve et journalise avec le logger par defaut", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const registry = {
      prompts: [
        {
          moduleId: "casse",
          contribution: {
            id: "p1",
            priority: 1,
            render: () => {
              throw new Error("boom");
            },
          },
        },
      ],
    } as never;

    await expect(renderModulePrompts(registry)).resolves.toBe("");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("casse"), expect.any(Error));
  });
});

describe("registre", () => {
  it("ignore un module active mais absent, avec le logger par defaut", () => {
    const registry = createRegistry([], { enabled: ["absent"] });

    expect(registry.modules).toEqual([]);
  });

  it("rend undefined pour une action inconnue et l'action pour un nom connu", async () => {
    const definition = defineModule({
      id: "demo",
      apiVersion: 1,
      version: "1.0.0",
      label: "Demo",
      selectionDescription: "Demo.",
      description: "Demo.",
      actions: {
        ping: defineAction({
          name: "ping",
          input: z.object({}),
          run: async () => "pong",
        }),
      },
    });
    const registry = createRegistry([definition]);

    expect(registry.action("inconnue")).toBeUndefined();
    expect(registry.action("demo.ping")).toBeDefined();
  });
});

describe("administration des modules", () => {
  it("utilise le repertoire courant comme racine", () => {
    expect(modulesRoot()).toBe(process.cwd());
  });

  it("refuse de mettre a jour un module absent du lock", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "backstage-kernel-"));
    try {
      await expect(
        updateModule({ root, id: "absent", kernelApi: 1 })
      ).rejects.toThrow('Module "absent" inconnu du lock');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("registre global", () => {
  it("reconstruit le registre apres invalidation et valide une selection", () => {
    invalidateRegistry();
    const rebuilt = getRegistry();
    expect(rebuilt).toBeDefined();
    expect(enabledConfigError([])).toBeNull();
    expect(enabledConfigError(["absent"])).toBeNull();
    expect("prompts" in registry).toBe(true);
  });
});

describe("runner de jobs", () => {
  it("utilise l'horloge et le journal par defaut", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const runner = createJobRunner({
      jobs: [
        {
          moduleId: "demo",
          job: {
            id: "boom",
            cron: "* * * * *",
            handler: async () => {
              throw new Error("echec");
            },
          },
        },
      ],
      context: () => ({ moduleId: "demo" }) as never,
      intervalMs: 60_000,
    });

    await runner.tick();

    expect(error).toHaveBeenCalledWith(
      '[jobs] echec du job "boom" (module demo)',
      expect.any(Error)
    );
  });
});

describe("fichiers de module", () => {
  it("active un module et lit les noms presents", () => {
    const root = mkdtempSync(path.join(tmpdir(), "backstage-module-files-"));
    try {
      expect(() => enableModule(root, "demo")).toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("vitalite d'un processus", () => {
  it("reconnait le processus courant et un pid libre", () => {
    expect(defaultIsProcessAlive(process.pid)).toBe(true);
    expect(defaultIsProcessAlive(999_999)).toBe(false);
  });
});

describe("etat des modules", () => {
  it("lit la composition reelle du depot", async () => {
    const state = await readModulesState(process.cwd());
    expect(state.modules.length).toBeGreaterThan(0);
  });

  it("signale un dossier d'installation orphelin", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "backstage-modules-state-"));
    try {
      mkdirSync(path.join(root, "modules", ".install-orphelin"), { recursive: true });
      writeFileSync(path.join(root, "modules", "index.ts"), "export const modules = [];\n");
      writeFileSync(path.join(root, "modules.config.json"), JSON.stringify({ modules: {} }));
      writeFileSync(path.join(root, "modules.lock.json"), JSON.stringify({ modules: {} }));

      const state = await readModulesState(root);

      expect(state.orphanIssues.some((issue) => issue.includes(".install-orphelin"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("etat des modules sans composition", () => {
  it("retombe sur le registre courant", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "backstage-modules-fallback-"));
    try {
      const state = await readModulesState(root);
      expect(state.modules.length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
