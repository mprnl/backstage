import { OAuth2Client, type Credentials } from "google-auth-library";
import { promises as fs } from "fs";
import path from "path";
import { writeJsonAtomic } from "./storage";
import { invalidateServerCache } from "./server-cache";
import { serverLog } from "./logger";
import { getConfig } from "@/lib/config";
import { request as httpRequest } from "@/lib/http";
import {
  deriveGoogleHealth,
  type GoogleAccountHealth,
} from "./google-health";

export type GoogleAccountType = "gmail" | "calendar";
export type GoogleTokens = Credentials & { _obtainedAt?: number };

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;
const REFRESH_TIMEOUT_MS = 15_000;

// Mutex par type de compte : deux requêtes simultanées avec un token expiré
// ne doivent PAS déclencher deux rafraîchissements concurrents (le second
// échoue en invalid_grant et peut écraser le token rafraîchi par le premier).
const refreshInFlight = new Map<GoogleAccountType, Promise<Credentials>>();

const HEALTH_FILE = ".google-health.json";
type GoogleHealthFile = Partial<Record<GoogleAccountType, { brokenSinceMs?: number }>>;

function tokenPath(type: GoogleAccountType): string {
  return path.join(/* turbopackIgnore: true */ process.cwd(), "data", `${type}-token.json`);
}

export function createOAuth2Client() {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, GOOGLE_REDIRECT_URI: redirectUri } = getConfig();

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET et GOOGLE_REDIRECT_URI doivent etre configures");
  }

  return new OAuth2Client(clientId, clientSecret, redirectUri);
}

export async function loadTokens(type: GoogleAccountType): Promise<GoogleTokens | null> {
  try {
    const raw = await fs.readFile(tokenPath(type), "utf-8");
    return JSON.parse(raw) as GoogleTokens;
  } catch {
    return null;
  }
}

export async function saveTokens(
  type: GoogleAccountType,
  tokens: GoogleTokens,
  opts?: { resetObtainedAt?: boolean },
): Promise<void> {
  const existing = await loadTokens(type);
  const toWrite: GoogleTokens = { ...tokens };
  // Google ne renvoie pas de refresh_token lors d'un rafraîchissement :
  // ne jamais écraser celui stocké par une valeur vide, sinon le compte
  // bascule en « non lié » dès le premier refresh automatique.
  if (!toWrite.refresh_token && existing?.refresh_token) {
    toWrite.refresh_token = existing.refresh_token;
  }
  // Un re-link manuel (callback OAuth) redémarre l'horloge de liaison ;
  // un rafraîchissement automatique la préserve.
  if (!toWrite._obtainedAt) {
    toWrite._obtainedAt =
      opts?.resetObtainedAt || !existing?._obtainedAt ? Date.now() : existing._obtainedAt;
  }
  // Réutilise l'écriture atomique du projet (tmp + rename, backups 30 min).
  await writeJsonAtomic(`${type}-token.json`, toWrite);
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function doRefreshTokens(type: GoogleAccountType): Promise<Credentials> {
  const oauth2Client = createOAuth2Client();
  oauth2Client.setCredentials((await loadTokens(type)) ?? {});

  let lastError: Error | null = null;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      // Timeout de sécurité : le refresh Google ne doit pas pendre indéfiniment.
      const withTimeout = new Promise<{ credentials: Credentials }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Refresh token timeout")), REFRESH_TIMEOUT_MS);
        oauth2Client
          .refreshAccessToken()
          .then((result) => {
            clearTimeout(timer);
            resolve(result);
          })
          .catch((err: unknown) => {
            clearTimeout(timer);
            reject(err);
          });
      });
      const { credentials } = await withTimeout;
      await clearGoogleBroken(type);
      await saveTokens(type, credentials);
      return credentials;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      void serverLog("google-client", "warn", `Refresh token attempt ${attempt + 1}/${MAX_RETRIES} failed for ${type}`, lastError, true);
      if (attempt < MAX_RETRIES - 1) {
        await sleep(RETRY_DELAY_MS * Math.pow(2, attempt));
      }
    }
  }

  // L'échec répété (invalid_grant) signifie que le refresh token est mort :
  // on mémorise l'état « à reconnecter » pour la bannière. Une erreur
  // d'écriture du marqueur ne doit pas masquer l'erreur principale.
  await markGoogleBroken(type);
  void serverLog("google-client", "error", `All ${MAX_RETRIES} refresh attempts failed for ${type}. User must re-authenticate`, undefined, true);
  throw new Error(
    `La session ${type} a expire et le rafraichissement a echoue apres ${MAX_RETRIES} tentatives. ` +
    `Va sur /api/auth/google?type=${type} pour reconnecter.`
  );
}

async function refreshTokensWithLock(type: GoogleAccountType): Promise<Credentials> {
  const existing = refreshInFlight.get(type);
  if (existing) return existing;

  const promise = doRefreshTokens(type).finally(() => {
    refreshInFlight.delete(type);
  });
  refreshInFlight.set(type, promise);
  return promise;
}

export async function getGoogleClient(type: GoogleAccountType) {
  const oauth2Client = createOAuth2Client();
  const tokens = await loadTokens(type);

  if (!tokens) {
    throw new Error(`Compte ${type} non lie. Va sur /api/auth/google?type=${type} pour t'authentifier.`);
  }

  oauth2Client.setCredentials(tokens);

  // Rafraichissement automatique (un seul refresh concurrent par compte)
  const expiry = tokens.expiry_date;
  if (tokens.refresh_token && expiry && Date.now() >= expiry - 60000) {
    const credentials = await refreshTokensWithLock(type);
    oauth2Client.setCredentials(credentials);
  }

  return oauth2Client;
}

export async function getGmailClient() {
  return getGoogleClient("gmail");
}

export async function getCalendarClient() {
  return getGoogleClient("calendar");
}

export async function isGoogleLinked(type: GoogleAccountType): Promise<boolean> {
  const tokens = await loadTokens(type);
  return !!tokens?.refresh_token;
}

/**
 * Un jeton existe-t-il, meme sans refresh_token ? Les routes de lecture s'en
 * servent pour repondre « compte non lie » sans lever d'erreur 500.
 */
export async function hasGoogleTokens(type: GoogleAccountType): Promise<boolean> {
  return (await loadTokens(type)) !== null;
}

// ---------------------------------------------------------------------------
// Échange du code OAuth — fetch direct avec timeout ferme.
// google-auth-library (getToken) ne pose AUCUN timeout : sur un hébergeur
// partagé, l'appel sortant vers oauth2.googleapis.com peut pendre et laisser
// le navigateur « sur la page Google qui charge » indéfiniment. En dev,
// le réseau local répond instantanément, d'où la différence de comportement.
// ---------------------------------------------------------------------------

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_CODE_TIMEOUT_MS = 25_000;

export async function exchangeAuthorizationCode(
  code: string,
  redirectUri: string
): Promise<GoogleTokens> {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = getConfig();
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET doivent etre configures");
  }
  if (!redirectUri) {
    throw new Error("GOOGLE_REDIRECT_URI doit etre configure");
  }

  const res = await httpRequest(GOOGLE_TOKEN_URL, {
    label: "google-oauth",
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
    timeoutMs: GOOGLE_CODE_TIMEOUT_MS,
    // Le code OAuth est à usage unique : rejouer la requete consommerait le
    // code deux fois.
    retries: 0,
  });

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  } | null;

  if (!res.ok || !data?.access_token) {
    const detail = data?.error_description ?? data?.error ?? `HTTP ${res.status}`;
    throw new Error(`Échange du code Google refusé : ${detail}`);
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expiry_date: Date.now() + (data.expires_in ?? 3600) * 1000,
  };
}

// ---------------------------------------------------------------------------
// Santé des comptes (bannière « à reconnecter ») — marqueur persistant.
// ---------------------------------------------------------------------------

async function readHealthFile(): Promise<GoogleHealthFile> {
  try {
    const raw = await fs.readFile(
      path.join(/* turbopackIgnore: true */ process.cwd(), "data", HEALTH_FILE),
      "utf-8",
    );
    return JSON.parse(raw) as GoogleHealthFile;
  } catch {
    return {};
  }
}

async function writeHealthFile(health: GoogleHealthFile): Promise<void> {
  try {
    await writeJsonAtomic(HEALTH_FILE, health);
  } catch (err) {
    void serverLog("google-client", "warn", `Impossible d'écrire ${HEALTH_FILE}`, err instanceof Error ? err : new Error(String(err)), true);
  }
}

// Le cache de la route /api/auth/google/health (5 min) doit refléter
// immédiatement une casse ou un re-link, sans attendre le TTL.
function invalidateHealthCache(): void {
  invalidateServerCache("google:health");
}

export async function getBrokenSince(type: GoogleAccountType): Promise<number | null> {
  const health = await readHealthFile();
  return health[type]?.brokenSinceMs ?? null;
}

/** Un refresh a échoué : le compte doit être re-lié. */
export async function markGoogleBroken(type: GoogleAccountType): Promise<void> {
  const health = await readHealthFile();
  if (!health[type]?.brokenSinceMs) {
    health[type] = { brokenSinceMs: Date.now() };
    await writeHealthFile(health);
  }
  // Invalidation toujours : le cache peut être périmé alors que le marqueur
  // existait déjà (ex. posé par un autre process, cache encore sain ici).
  invalidateHealthCache();
}

/** Un refresh a réussi (ou le compte vient d'être re-lié) : plus rien à signaler. */
export async function clearGoogleBroken(type: GoogleAccountType): Promise<void> {
  const health = await readHealthFile();
  if (health[type]) {
    delete health[type];
    await writeHealthFile(health);
  }
  invalidateHealthCache();
}

export async function getGoogleHealth(type: GoogleAccountType): Promise<GoogleAccountHealth> {
  const tokens = await loadTokens(type);
  const brokenSinceMs = await getBrokenSince(type);
  return deriveGoogleHealth({
    hasRefreshToken: !!tokens?.refresh_token,
    brokenSinceMs,
    obtainedAtMs: tokens?._obtainedAt ?? null,
    nowMs: Date.now(),
    // Avertissement d'âge actif uniquement en mode Testing Google (limite ~7 j).
    testingExpiry: getConfig().GOOGLE_TESTING_EXPIRY,
  });
}
