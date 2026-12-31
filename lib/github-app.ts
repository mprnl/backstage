/**
 * Jeton d'installation d'une GitHub App.
 *
 * Pourquoi pas un jeton personnel fin-grained : GitHub le plafonne a 366 jours,
 * et une organisation peut refuser tout jeton plus long. Il faudrait donc le
 * recreer chaque annee. Une GitHub App n'a pas ce probleme : on signe un JWT
 * court avec sa cle privee, on l'echange contre un jeton d'installation valable
 * une heure, et on recommence a l'expiration. Rien a renouveler a la main.
 *
 * La cle privee vit dans `data/` (gitignore), comme
 * `firebase-service-account.json`. `GITHUB_TOKEN` reste accepte en repli pour
 * les installations qui n'ont pas d'App.
 */
import { createSign } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { getConfig } from "@/lib/config";
import { request as httpRequest } from "@/lib/http";

const API_BASE = "https://api.github.com";
const TIMEOUT_MS = 15_000;
/** GitHub accepte un JWT de 10 minutes au maximum ; on marge pour les horloges. */
const JWT_TTL_S = 540;
const JWT_CLOCK_SKEW_S = 60;
/** On renouvelle le jeton une minute avant son expiration. */
const REFRESH_MARGIN_MS = 60_000;

export interface GithubAppConfig {
  appId: string;
  installationId: string;
  privateKeyPath: string;
}

interface InstallationToken {
  token: string;
  expiresAtMs: number;
}

interface InstallationTokenResponse {
  token?: string;
  expires_at?: string;
  message?: string;
}

let cached: InstallationToken | null = null;

/** Configuration de l'App, ou `null` si elle n'est pas renseignee. */
export function readGithubAppConfig(): GithubAppConfig | null {
  const config = getConfig();
  if (!config.GITHUB_APP_ID || !config.GITHUB_APP_INSTALLATION_ID) return null;
  return {
    appId: config.GITHUB_APP_ID,
    installationId: config.GITHUB_APP_INSTALLATION_ID,
    privateKeyPath: config.GITHUB_APP_PRIVATE_KEY_PATH,
  };
}

export function isGithubAppConfigured(): boolean {
  return readGithubAppConfig() !== null;
}

function toBase64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}

/**
 * JWT d'application : `iss` porte l'App ID, la duree reste sous 10 minutes.
 * Signature RS256 avec la cle privee de l'App (PEM).
 */
async function createAppJwt(app: GithubAppConfig): Promise<string> {
  let key: string;
  try {
    key = await readFile(/* turbopackIgnore: true */ path.resolve(/* turbopackIgnore: true */ process.cwd(), app.privateKeyPath), "utf8");
  } catch {
    throw new Error(
      `Cle privee de la GitHub App illisible (${app.privateKeyPath}). Telecharge la cle .pem et place-la dans data/.`
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const header = toBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = toBase64Url(
    JSON.stringify({
      iat: now - JWT_CLOCK_SKEW_S,
      exp: now + JWT_TTL_S,
      iss: app.appId,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signature = createSign("RSA-SHA256").update(signingInput).sign(key).toString("base64url");
  return `${signingInput}.${signature}`;
}

/**
 * Jeton d'installation courant, mis en cache jusqu'a son expiration. Une seule
 * requete par heure environ, meme si un tour enchaine plusieurs appels GitHub.
 */
export async function getGithubInstallationToken(): Promise<string> {
  if (cached && cached.expiresAtMs - REFRESH_MARGIN_MS > Date.now()) return cached.token;

  const app = readGithubAppConfig();
  if (!app) {
    throw new Error(
      "GitHub App non configuree : definis GITHUB_APP_ID et GITHUB_APP_INSTALLATION_ID."
    );
  }

  const jwt = await createAppJwt(app);
  const response = await httpRequest(
    `${API_BASE}/app/installations/${app.installationId}/access_tokens`,
    {
      label: "github-app",
      method: "POST",
      timeoutMs: TIMEOUT_MS,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${jwt}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "backstage-agent",
      },
    }
  );

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as InstallationTokenResponse;
      if (body?.message) detail += ` - ${body.message}`;
    } catch {
      // Corps non JSON : le statut suffit.
    }
    throw new Error(`GitHub App a refuse la demande de jeton (${detail}).`);
  }

  const body = (await response.json().catch(() => null)) as InstallationTokenResponse | null;
  if (!body?.token) throw new Error("GitHub App : jeton d'installation absent de la reponse.");

  const expiresAtMs = body.expires_at ? Date.parse(body.expires_at) : Date.now() + 3_600_000;
  cached = { token: body.token, expiresAtMs };
  return body.token;
}

/** Vide le cache : reserve aux tests. */
export function resetGithubInstallationToken(): void {
  cached = null;
}
