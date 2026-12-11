// Client GitHub minimal pour les issues. Volontairement limité à un seul dépôt,
// fixé par `GITHUB_REPO` : le modèle ne choisit jamais la cible d'une écriture
// externe, sinon un contenu injecté (email, page web) pourrait la détourner.
const API_BASE = "https://api.github.com";
import { getConfig } from "@/lib/config";
import { getGithubInstallationToken, isGithubAppConfigured } from "@/lib/github-app";
import { request as httpRequest } from "@/lib/http";
const TIMEOUT_MS = 15_000;

// Libellés acceptés. Le modèle devine parfois des libellés inexistants sur le
// dépôt, ce qui fait échouer la création : on restreint à ceux qui existent.
export const GITHUB_ISSUE_LABELS = ["bug", "enhancement", "documentation"] as const;
export type GithubIssueLabel = (typeof GITHUB_ISSUE_LABELS)[number];

export interface GithubIssue {
  number: number;
  url: string;
  title: string;
  state: string;
  labels: string[];
}

/**
 * Depot cible, valide. Le jeton n'est pas lu ici : il peut venir de
 * `GITHUB_TOKEN` ou etre fabrique par la GitHub App (voir `resolveToken`).
 */
function readRepo(): string {
  const repo = getConfig().GITHUB_REPO;
  if (!repo) {
    throw new Error(
      "GitHub non configure : definis GITHUB_REPO (owner/nom) dans .env.local."
    );
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error("GITHUB_REPO invalide : format attendu owner/nom.");
  }
  return repo;
}

/**
 * Jeton a envoyer : un jeton personnel explicite (`GITHUB_TOKEN`) prime, sinon
 * un jeton d'installation de la GitHub App. Un jeton personnel fin-grained
 * expire au bout de 366 jours, l'App non : c'est la voie recommandee.
 */
async function resolveToken(): Promise<string> {
  const config = getConfig();
  if (config.GITHUB_TOKEN) return config.GITHUB_TOKEN;
  if (!isGithubAppConfigured()) {
    throw new Error(
      "GitHub non configure : definis GITHUB_TOKEN, ou GITHUB_APP_ID et GITHUB_APP_INSTALLATION_ID dans .env.local."
    );
  }
  return getGithubInstallationToken();
}

export function isGithubConfigured(): boolean {
  const config = getConfig();
  const repo = config.GITHUB_REPO;
  return Boolean(
    repo &&
      /^[\w.-]+\/[\w.-]+$/.test(repo) &&
      (config.GITHUB_TOKEN || isGithubAppConfigured())
  );
}

export function getGithubRepo(): string | null {
  const repo = getConfig().GITHUB_REPO;
  return repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : null;
}

interface ApiIssue {
  number?: number;
  html_url?: string;
  title?: string;
  state?: string;
  message?: string;
  labels?: { name?: string }[];
}

function toIssue(raw: ApiIssue): GithubIssue {
  return {
    number: raw.number ?? 0,
    url: raw.html_url ?? "",
    title: raw.title ?? "",
    state: raw.state ?? "open",
    labels: (raw.labels ?? []).map((l) => l.name ?? "").filter(Boolean),
  };
}

async function githubRequest(path: string, init: RequestInit = {}): Promise<unknown> {
  const repo = readRepo();
  const token = await resolveToken();
  let response: Response;
  try {
    response = await httpRequest(`${API_BASE}/repos/${repo}${path}`, {
      label: "github",
      timeoutMs: TIMEOUT_MS,
      ...init,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "backstage-agent",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch (err) {
    throw new Error(
      `GitHub injoignable (${err instanceof Error ? err.message : String(err)}).`
    );
  }

  if (!response.ok) {
    // Le message de l'API est utile (scope manquant, libellé inconnu) mais ne
    // doit jamais contenir le token : il vient du corps de la réponse.
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as ApiIssue;
      if (body?.message) detail += ` - ${body.message}`;
    } catch {
      // Corps non JSON : le statut suffit.
    }
    throw new Error(`GitHub a refuse la requete (${detail}).`);
  }

  return response.json().catch(() => null);
}

function normalizeLabels(labels: unknown): GithubIssueLabel[] {
  if (!Array.isArray(labels)) return [];
  const wanted = labels.map((l) => String(l).toLowerCase().trim());
  return GITHUB_ISSUE_LABELS.filter((l) => wanted.includes(l));
}

export async function createGithubIssue(input: {
  title: string;
  body?: string;
  labels?: unknown;
}): Promise<GithubIssue> {
  const title = input.title?.trim();
  if (!title) throw new Error("Titre de l'issue requis.");
  const body = input.body?.trim();
  if (!body) throw new Error("Corps de l'issue requis.");
  readRepo();

  const labels = normalizeLabels(input.labels);
  const payload: Record<string, unknown> = { title, body };
  if (labels.length > 0) payload.labels = labels;

  const raw = (await githubRequest("/issues", {
    method: "POST",
    body: JSON.stringify(payload),
  })) as ApiIssue | null;

  if (!raw?.number) throw new Error("GitHub n'a pas renvoye d'issue exploitable.");
  return toIssue(raw);
}

export async function listGithubIssues(
  options: { state?: "open" | "closed" | "all" | undefined; limit?: number | undefined } = {}
): Promise<GithubIssue[]> {
  readRepo();
  const state = options.state ?? "open";
  const limit = Math.min(Math.max(options.limit ?? 10, 1), 30);
  const query = new URLSearchParams({
    state,
    per_page: String(limit),
    sort: "created",
    direction: "desc",
  });
  const raw = await githubRequest(`/issues?${query.toString()}`, { method: "GET" });
  if (!Array.isArray(raw)) return [];
  // L'API renvoie aussi les pull requests dans /issues : on les écarte.
  return raw
    .filter((item) => !("pull_request" in (item as Record<string, unknown>)))
    .map((item) => toIssue(item as ApiIssue))
    .filter((issue) => issue.number > 0);
}
