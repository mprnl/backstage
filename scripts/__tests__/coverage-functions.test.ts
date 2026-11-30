import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  EXCLUSIONS,
  findUncoveredFunctions,
  formatMarkdown,
  formatText,
  globToRegExp,
  isExcluded,
  runCoverageFunctions,
  type CoverageReport,
} from "@/scripts/coverage-functions";

const root = path.resolve("/repo");

function fn(name: string, line: number) {
  return { name, decl: { start: { line } } };
}

function report(): CoverageReport {
  return {
    [path.join(root, "lib/a.ts")]: {
      fnMap: {
        "0": fn("used", 3),
        "1": fn("unused", 9),
        "2": fn("(anonymous_2)", 15),
      },
      f: { "0": 4, "1": 0, "2": 0 },
    },
    [path.join(root, "modules/reminders/tools.ts")]: {
      fnMap: { "0": fn("run", 20) },
      f: { "0": 1 },
    },
    [path.join(root, "app/actions/search.ts")]: {
      fnMap: { "0": fn("search", 5) },
      f: { "0": 0 },
    },
    [path.join(root, "app/api/chat/route.ts")]: {
      fnMap: { "0": fn("POST", 1) },
      f: { "0": 0 },
    },
    [path.join(root, "components/ui/Button.tsx")]: {
      fnMap: { "0": fn("Button", 1) },
      f: { "0": 0 },
    },
    [path.join(root, "scripts/coverage-functions.ts")]: {
      fnMap: { "0": fn("main", 1) },
      f: { "0": 0 },
    },
  };
}

describe("globToRegExp", () => {
  it("matche un motif simple sans traverser les dossiers", () => {
    expect(globToRegExp("lib/*.ts").test("lib/a.ts")).toBe(true);
    expect(globToRegExp("lib/*.ts").test("lib/sub/a.ts")).toBe(false);
  });

  it("matche un dossier entier avec **", () => {
    expect(globToRegExp("lib/types/**").test("lib/types/a.ts")).toBe(true);
    expect(globToRegExp("lib/types/**").test("lib/types.ts")).toBe(false);
  });

  it("accepte zero segment avec **/", () => {
    expect(globToRegExp("lib/**/a.ts").test("lib/a.ts")).toBe(true);
    expect(globToRegExp("lib/**/a.ts").test("lib/deep/a.ts")).toBe(true);
  });

  it("echappe les points du motif", () => {
    expect(globToRegExp("lib/a.ts").test("lib/aXts")).toBe(false);
  });
});

describe("isExcluded", () => {
  it("reconnait les exclusions documentees", () => {
    expect(isExcluded("lib/types.ts")).toBe(true);
    expect(isExcluded("lib/types/reminder.ts")).toBe(true);
    expect(isExcluded("lib/landing/gsap.ts")).toBe(true);
  });

  it("laisse le reste dans le perimetre", () => {
    expect(isExcluded("lib/session.ts")).toBe(false);
  });

  it("chaque exclusion porte une raison", () => {
    for (const exclusion of EXCLUSIONS) {
      expect(exclusion.reason.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("findUncoveredFunctions", () => {
  it("ne garde que le perimetre applicatif mesure", () => {
    const result = findUncoveredFunctions(report(), { root });
    const files = result.files.map((file) => file.file);
    expect(files).toContain("lib/a.ts");
    expect(files).toContain("app/actions/search.ts");
    expect(files).toContain("app/api/chat/route.ts");
    expect(files).not.toContain("components/ui/Button.tsx");
    expect(files).not.toContain("scripts/coverage-functions.ts");
  });

  it("compte les fonctions couvertes et non couvertes", () => {
    const result = findUncoveredFunctions(report(), { root });
    expect(result.totalFunctions).toBe(6);
    expect(result.uncoveredFunctions).toBe(4);
  });

  it("dedouble le chemin absolu de la racine", () => {
    const result = findUncoveredFunctions(report(), { root });
    expect(result.files.every((file) => !path.isAbsolute(file.file))).toBe(true);
  });

  it("nomme les fonctions anonymes par leur ligne", () => {
    const result = findUncoveredFunctions(report(), { root });
    const lib = result.files.find((file) => file.file === "lib/a.ts");
    expect(lib?.uncovered).toEqual([
      { file: "lib/a.ts", line: 9, name: "unused" },
      { file: "lib/a.ts", line: 15, name: "fonction anonyme" },
    ]);
  });

  it("trie les fichiers par nombre de fonctions manquantes", () => {
    const result = findUncoveredFunctions(report(), { root });
    expect(result.files.map((file) => file.file)).toEqual([
      "lib/a.ts",
      "app/actions/search.ts",
      "app/api/chat/route.ts",
    ]);
  });

  it("accepte une liste d'exclusions explicite", () => {
    const result = findUncoveredFunctions(report(), {
      root,
      exclusions: [{ pattern: "lib/**", reason: "test" }],
    });
    expect(result.files.map((file) => file.file)).toEqual([
      "app/actions/search.ts",
      "app/api/chat/route.ts",
    ]);
    expect(result.totalFunctions).toBe(3);
  });

  it("ignore les fichiers sans fonction", () => {
    const result = findUncoveredFunctions(
      { [path.join(root, "lib/constants.ts")]: { fnMap: {}, f: {} } },
      { root }
    );
    expect(result.files).toEqual([]);
    expect(result.totalFunctions).toBe(0);
  });
});

describe("formatText", () => {
  it("affiche le total et chaque fonction", () => {
    const text = formatText(findUncoveredFunctions(report(), { root }));
    expect(text).toContain("Fonctions non couvertes : 4 / 6");
    expect(text).toContain("lib/a.ts (2/3)");
    expect(text).toContain("L9 unused");
    expect(text).toContain("L15 fonction anonyme");
  });
});

describe("formatMarkdown", () => {
  it("produit un tableau et un detail depliable", () => {
    const markdown = formatMarkdown(findUncoveredFunctions(report(), { root }));
    expect(markdown).toContain("## Couverture des fonctions");
    expect(markdown).toContain("| Fichier | Non couvertes | Total |");
    expect(markdown).toContain("| `lib/a.ts` | 2 | 3 |");
    expect(markdown).toContain("<details>");
    expect(markdown).toContain("- L9 `unused`");
  });

  it("annonce l'absence de manque quand tout est couvert", () => {
    const markdown = formatMarkdown({
      files: [],
      totalFunctions: 3,
      uncoveredFunctions: 0,
    });
    expect(markdown).toContain("Toutes les fonctions du perimetre sont couvertes.");
  });
});

describe("runCoverageFunctions", () => {
  function run(argv: string[], options: { json?: string; cwd?: string } = {}) {
    const logs: string[] = [];
    return {
      logs,
      code: runCoverageFunctions({
        argv,
        cwd: options.cwd ?? root,
        readFile: async () =>
          options.json ?? JSON.stringify(report()),
        log: (message) => logs.push(message),
      }),
    };
  }

  it("sort en code 1 quand des fonctions manquent", async () => {
    const { code, logs } = run([]);
    expect(await code).toBe(1);
    expect(logs[0]).toContain("Fonctions non couvertes : 4 / 6");
  });

  it("sort en code 0 en mode warning", async () => {
    const { code } = run(["--warn"]);
    expect(await code).toBe(0);
  });

  it("sort en code 0 quand tout est couvert", async () => {
    const { code } = run([], {
      json: JSON.stringify({
        [path.join(root, "lib/a.ts")]: {
          fnMap: { "0": fn("used", 1) },
          f: { "0": 1 },
        },
      }),
    });
    expect(await code).toBe(0);
  });

  it("sort en code 2 quand le rapport manque", async () => {
    const logs: string[] = [];
    const code = await runCoverageFunctions({
      argv: [],
      cwd: root,
      readFile: async () => {
        throw new Error("absent");
      },
      log: (message) => logs.push(message),
    });
    expect(code).toBe(2);
    expect(logs[0]).toContain("bun run test:coverage");
  });

  it("sort en code 2 quand le rapport est illisible", async () => {
    const { code } = run([], { json: "{" });
    expect(await code).toBe(2);
  });

  it("lit le chemin donne par --report", async () => {
    const seen: string[] = [];
    const code = await runCoverageFunctions({
      argv: ["--report", "tmp/rapport.json"],
      cwd: root,
      readFile: async (file) => {
        seen.push(file);
        return JSON.stringify({});
      },
      log: () => undefined,
    });
    expect(code).toBe(0);
    expect(seen).toEqual([path.join(root, "tmp/rapport.json")]);
  });

  it("affiche l'aide sans lire de rapport", async () => {
    const logs: string[] = [];
    const code = await runCoverageFunctions({
      argv: ["--help"],
      cwd: root,
      readFile: async () => {
        throw new Error("ne doit pas etre lu");
      },
      log: (message) => logs.push(message),
    });
    expect(code).toBe(0);
    expect(logs[0]).toContain("--warn");
  });

  it("produit le rendu Markdown avec --markdown", async () => {
    const { code, logs } = run(["--warn", "--markdown"]);
    expect(await code).toBe(0);
    expect(logs[0]).toContain("## Couverture des fonctions");
  });
});
