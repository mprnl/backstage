/**
 * Liste les fonctions jamais executees par les tests unitaires.
 *
 * Le seuil global de `vitest.config.ts` mesure une moyenne : un fichier neuf
 * entierement teste peut masquer un fichier critique jamais importe. Ce script
 * lit `coverage/coverage-final.json` (reporter `json`) et rend le manque
 * visible fichier par fichier, fonction par fonction.
 *
 * Perimetre : `lib/`, `modules/` et `app/actions/`. Le reste du depot est
 * mesure par d'autres lots de l'epic #215 (routes API, kit, composants).
 *
 * Usage :
 *   bun run test:coverage
 *   bun run coverage:functions              # code 1 si une fonction manque
 *   bun run coverage:functions -- --warn    # code 0, pour la CI en observation
 *   bun run coverage:functions -- --markdown > resume.md
 *
 * Le code de sortie 2 signale un rapport absent ou illisible : lancer d'abord
 * `bun run test:coverage`.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Dossiers dont chaque fonction doit finir couverte. */
export const TARGET_PREFIXES = [
  "lib/",
  "modules/",
  "packages/",
  "app/api/",
  "app/actions/",
] as const;

export interface Exclusion {
  /** Motif glob relatif a la racine du depot. */
  pattern: string;
  reason: string;
}

/**
 * Exclusions explicites. Toute exclusion doit dire pourquoi : un motif sans
 * justification est une facon silencieuse de baisser l'exigence.
 */
export const EXCLUSIONS: Exclusion[] = [
  {
    pattern: "lib/types.ts",
    reason: "barrel de types purs, aucun code executable a couvrir",
  },
  {
    pattern: "lib/types/**",
    reason: "types purs, aucun code executable a couvrir",
  },
  {
    pattern: "lib/landing/gsap.ts",
    reason: "animation navigateur, sans chemin Node testable",
  },
];

export interface FunctionEntry {
  name?: string;
  decl?: { start?: { line?: number } };
  loc?: { start?: { line?: number } };
}

export interface FileCoverage {
  fnMap?: Record<string, FunctionEntry>;
  f?: Record<string, number>;
}

export type CoverageReport = Record<string, FileCoverage>;

export interface UncoveredFunction {
  file: string;
  line: number;
  name: string;
}

export interface FileUncovered {
  file: string;
  total: number;
  uncovered: UncoveredFunction[];
}

export interface CoverageFunctionsResult {
  files: FileUncovered[];
  totalFunctions: number;
  uncoveredFunctions: number;
}

/** Convertit un motif glob limite (`*`, `**`, `?`) en expression reguliere. */
export function globToRegExp(pattern: string): RegExp {
  let source = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        index += 1;
        if (pattern[index + 1] === "/") {
          index += 1;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

export function isExcluded(file: string, exclusions: Exclusion[] = EXCLUSIONS): boolean {
  return exclusions.some(({ pattern }) => globToRegExp(pattern).test(file));
}

function relativePath(file: string, root: string): string {
  const normalizedFile = file.split(path.sep).join("/");
  const normalizedRoot = root.split(path.sep).join("/").replace(/\/+$/, "");

  if (normalizedFile.startsWith(`${normalizedRoot}/`)) {
    return normalizedFile.slice(normalizedRoot.length + 1);
  }

  // Un rapport produit ailleurs (CI, autre poste) contient des chemins absolus
  // qui ne partagent pas la racine courante : on retombe sur le suffixe utile.
  const match = /(?:^|\/)((?:lib|modules|app)\/.*)$/.exec(normalizedFile);
  return match ? match[1] : normalizedFile;
}

function isTarget(file: string): boolean {
  return TARGET_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/** Extrait les fonctions non couvertes du rapport Istanbul/V8. */
export function findUncoveredFunctions(
  report: CoverageReport,
  options: { root?: string; exclusions?: Exclusion[] } = {}
): CoverageFunctionsResult {
  const root = options.root ?? process.cwd();
  const exclusions = options.exclusions ?? EXCLUSIONS;
  const files: FileUncovered[] = [];
  let totalFunctions = 0;
  let uncoveredFunctions = 0;

  for (const [absoluteFile, coverage] of Object.entries(report)) {
    const file = relativePath(absoluteFile, root);
    if (!isTarget(file) || isExcluded(file, exclusions)) continue;

    const entries = Object.entries(coverage.fnMap ?? {});
    if (entries.length === 0) continue;

    totalFunctions += entries.length;
    const uncovered: UncoveredFunction[] = [];

    for (const [id, entry] of entries) {
      if ((coverage.f?.[id] ?? 0) > 0) continue;
      const line = entry.decl?.start?.line ?? entry.loc?.start?.line ?? 0;
      const name =
        entry.name && !entry.name.startsWith("(anonymous")
          ? entry.name
          : "fonction anonyme";
      uncovered.push({ file, line, name });
    }

    if (uncovered.length === 0) continue;
    uncoveredFunctions += uncovered.length;
    files.push({ file, total: entries.length, uncovered });
  }

  files.sort(
    (a, b) => b.uncovered.length - a.uncovered.length || a.file.localeCompare(b.file)
  );

  return { files, totalFunctions, uncoveredFunctions };
}

function percentage(uncovered: number, total: number): string {
  if (total === 0) return "0";
  return ((uncovered / total) * 100).toFixed(1);
}

/** Rendu texte, lisible dans un terminal ou un log de CI. */
export function formatText(result: CoverageFunctionsResult): string {
  const lines: string[] = [];
  lines.push(
    `Fonctions non couvertes : ${result.uncoveredFunctions} / ${result.totalFunctions} ` +
      `(${percentage(result.uncoveredFunctions, result.totalFunctions)} %), ` +
      `${result.files.length} fichier(s).`
  );

  for (const file of result.files) {
    lines.push("");
    lines.push(`${file.file} (${file.uncovered.length}/${file.total})`);
    for (const fn of file.uncovered) {
      lines.push(`  L${fn.line} ${fn.name}`);
    }
  }

  return lines.join("\n");
}

/** Rendu Markdown pour `$GITHUB_STEP_SUMMARY`. */
export function formatMarkdown(result: CoverageFunctionsResult): string {
  const lines: string[] = [];
  lines.push("## Couverture des fonctions");
  lines.push("");
  lines.push(
    `**${result.uncoveredFunctions} fonctions non couvertes sur ${result.totalFunctions}** ` +
      `(${percentage(result.uncoveredFunctions, result.totalFunctions)} %), ` +
      `dans ${result.files.length} fichier(s).`
  );

  if (result.uncoveredFunctions === 0) {
    lines.push("");
    lines.push("Toutes les fonctions du perimetre sont couvertes.");
    return lines.join("\n");
  }

  lines.push("");
  lines.push("| Fichier | Non couvertes | Total |");
  lines.push("| --- | ---: | ---: |");
  for (const file of result.files) {
    lines.push(`| \`${file.file}\` | ${file.uncovered.length} | ${file.total} |`);
  }

  lines.push("");
  lines.push("### Detail des fonctions");
  for (const file of result.files) {
    lines.push("");
    lines.push(`<details><summary><code>${file.file}</code> (${file.uncovered.length})</summary>`);
    lines.push("");
    for (const fn of file.uncovered) {
      lines.push(`- L${fn.line} \`${fn.name}\``);
    }
    lines.push("");
    lines.push("</details>");
  }

  return lines.join("\n");
}

export interface RunOptions {
  argv?: string[];
  cwd?: string;
  readFile?: (file: string) => Promise<string>;
  log?: (message: string) => void;
  exclusions?: Exclusion[];
}

/**
 * Execute le script et retourne le code de sortie :
 * 0 tout est couvert (ou `--warn`), 1 des fonctions manquent, 2 rapport absent.
 */
export async function runCoverageFunctions(options: RunOptions = {}): Promise<number> {
  const argv = options.argv ?? process.argv.slice(2);
  const cwd = options.cwd ?? process.cwd();
  const read = options.readFile ?? ((file: string) => readFile(file, "utf8"));
  const log = options.log ?? ((message: string) => console.log(message));

  if (argv.includes("--help") || argv.includes("-h")) {
    log(
      "Usage : coverage-functions [--warn] [--markdown] [--report <chemin>]\n" +
        "  --warn      code 0 meme si des fonctions manquent (CI en observation)\n" +
        "  --markdown  rendu Markdown pour $GITHUB_STEP_SUMMARY\n" +
        "  --report    chemin du rapport JSON (defaut coverage/coverage-final.json)"
    );
    return 0;
  }

  const warn = argv.includes("--warn");
  const markdown = argv.includes("--markdown");
  const reportIndex = argv.indexOf("--report");
  const reportPath = reportIndex >= 0 ? argv[reportIndex + 1] : "coverage/coverage-final.json";
  if (!reportPath) {
    log("[coverage-functions] --report attend un chemin.");
    return 2;
  }

  let raw: string;
  try {
    raw = await read(path.resolve(cwd, reportPath));
  } catch {
    log(
      `[coverage-functions] rapport introuvable : ${reportPath}\n` +
        "Lance d'abord : bun run test:coverage"
    );
    return 2;
  }

  let report: CoverageReport;
  try {
    report = JSON.parse(raw) as CoverageReport;
  } catch {
    log(`[coverage-functions] rapport illisible : ${reportPath}`);
    return 2;
  }

  const result = findUncoveredFunctions(report, { root: cwd, exclusions: options.exclusions });
  log(markdown ? formatMarkdown(result) : formatText(result));

  if (result.uncoveredFunctions === 0) return 0;
  if (warn) return 0;
  return 1;
}

// Execute uniquement en CLI : les tests importent les fonctions sans lancer main.
const entryPoint = process.argv[1];
if (entryPoint && import.meta.url === pathToFileURL(entryPoint).href) {
  void runCoverageFunctions().then((code) => {
    process.exitCode = code;
  });
}
