import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { removeModule } from "@/lib/kernel/module-lifecycle";

const roots: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const COMPOSITION = [
  'import type { ModuleDefinition } from "@backstage/module-kit";',
  "",
  'import alpha from "./alpha/module";',
  'import beta from "./beta/module";',
  "",
  "export const modules: readonly ModuleDefinition[] = [alpha, beta];",
  "",
].join("\n");

function fixture(options: { lock?: Record<string, unknown> } = {}): string {
  const root = tempDir("backstage-remove-");
  mkdirSync(join(root, "modules", "alpha"), { recursive: true });
  writeFileSync(join(root, "modules", "alpha", "module.ts"), "export default {};\n", "utf8");
  writeFileSync(join(root, "modules", "index.ts"), COMPOSITION, "utf8");
  writeFileSync(
    join(root, "modules.config.json"),
    '{\n  "kernelApi": 1,\n  "modules": { "alpha": { "enabled": true } }\n}\n',
    "utf8"
  );
  writeFileSync(
    join(root, "modules.lock.json"),
    `${JSON.stringify({ modules: options.lock ?? {} }, null, 2)}\n`,
    "utf8"
  );
  return root;
}

function readConfig(root: string): { modules: Record<string, unknown> } {
  return JSON.parse(readFileSync(join(root, "modules.config.json"), "utf8")) as {
    modules: Record<string, unknown>;
  };
}

describe("removeModule", () => {
  it("retire un module local absent du lock", () => {
    const root = fixture();

    const result = removeModule(root, "alpha");

    expect(result).toEqual({ id: "alpha", removedDirectory: true });
    expect(existsSync(join(root, "modules", "alpha"))).toBe(false);
    expect(readConfig(root).modules).toEqual({});
    expect(readFileSync(join(root, "modules", "index.ts"), "utf8")).not.toContain(
      "./alpha/module"
    );
    expect(readFileSync(join(root, "modules", "index.ts"), "utf8")).toContain("[beta];");
    expect(existsSync(join(root, "modules.lock.json"))).toBe(true);
  });

  it("nettoie le lock d'un module externe", () => {
    const root = fixture({
      lock: {
        alpha: {
          repo: "https://example.test/alpha.git",
          ref: "v1.0.0",
          commit: "cafebabe",
          installedAt: new Date().toISOString(),
        },
      },
    });

    removeModule(root, "alpha");

    const lock = JSON.parse(readFileSync(join(root, "modules.lock.json"), "utf8")) as {
      modules: Record<string, unknown>;
    };
    expect(lock.modules).toEqual({});
  });

  it("se plaint seulement quand le module n'existe nulle part", () => {
    const root = fixture();

    expect(() => removeModule(root, "gamma")).toThrow(
      'Module "gamma" inconnu : rien a retirer.'
    );
  });

  it("nettoie la config et la composition sans dossier", () => {
    const root = fixture();
    writeFileSync(
      join(root, "modules.config.json"),
      '{\n  "kernelApi": 1,\n  "modules": { "alpha": { "enabled": true }, "beta": { "enabled": true } }\n}\n',
      "utf8"
    );
    rmSync(join(root, "modules", "alpha"), { recursive: true, force: true });

    const result = removeModule(root, "alpha");

    expect(result).toEqual({ id: "alpha", removedDirectory: false });
    expect(readConfig(root).modules).toEqual({ beta: { enabled: true } });
    expect(readFileSync(join(root, "modules", "index.ts"), "utf8")).toContain("[beta];");
  });
});
