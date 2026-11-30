import { beforeEach, describe, expect, it, vi } from "vitest";

const exec = vi.hoisted(() => ({ execFileSync: vi.fn() }));

vi.mock("node:child_process", () => exec);

const { cloneAtRef } = await import("@/lib/kernel/module-source");

beforeEach(() => {
  vi.clearAllMocks();
});

describe("cloneAtRef — messages git", () => {
  it("garde la derniere ligne de stderr", () => {
    exec.execFileSync.mockImplementation(() => {
      throw Object.assign(new Error("fatal"), {
        stderr: Buffer.from("ligne 1\nfatal: depot introuvable\n"),
      });
    });

    expect(() => cloneAtRef("git@example.com:x/y.git", "main", "/tmp/absent-clone")).toThrow(
      'Impossible de cloner git@example.com:x/y.git a la ref "main" : fatal: depot introuvable'
    );
  });

  it("utilise le message d'une Error sans stderr", () => {
    exec.execFileSync.mockImplementation(() => {
      throw new Error("panne brute");
    });

    expect(() => cloneAtRef("repo", "main", "/tmp/absent-clone")).toThrow(
      "Impossible de cloner repo a la ref \"main\" : panne brute"
    );
  });

  it("convertit une valeur non Error en texte", () => {
    exec.execFileSync.mockImplementation(() => {
      throw "refus";
    });

    expect(() => cloneAtRef("repo", "main", "/tmp/absent-clone")).toThrow(
      "Impossible de cloner repo a la ref \"main\" : refus"
    );
  });
});
