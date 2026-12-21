/**
 * Helpers purs pour retrouver le mail d'origine d'un transfert.
 *
 * Aucune entree/sortie : on extrait les en-tetes visibles, on construit une
 * requete Gmail echappee et on classe les candidats par sujet, expediteur et
 * proximite de date.
 */

export interface ForwardedHeaders {
  from?: string;
  subject?: string;
  date?: string;
  to?: string;
}

export interface SourceCandidate {
  readonly subject?: string;
  readonly from?: string;
  readonly date?: string;
}

export interface RankedSourceCandidate<T extends SourceCandidate> {
  readonly candidate: T;
  readonly score: number;
}

export interface SourceMatchOptions {
  /** Fenetre en jours autour de la date d'origine (defaut : 7). */
  readonly windowDays?: number;
  /** Requete Gmail de base a conserver en prefixe. */
  readonly baseQuery?: string;
}

const DEFAULT_WINDOW_DAYS = 7;

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeForCompare(value: string): string {
  return stripDiacritics(value)
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function cleanHeaderValue(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Extrait De/From, Objet/Subject, Date et A/To du bloc d'en-tetes visible
 * d'un mail transfere. Le bloc s'arrete a la premiere ligne vide apres un
 * en-tete reconnu ; les lignes citees par `>` sont acceptees.
 */
export function parseForwardedHeaders(text: string): ForwardedHeaders {
  const headers: ForwardedHeaders = {};
  let foundAny = false;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  for (const line of lines) {
    if (foundAny && line.trim() === "") break;
    const match = /^\s*(?:>\s*)*([^:：]+?)\s*[:：]\s*(.*)$/u.exec(line);
    if (!match) continue;
    const label = normalizeForCompare(match[1] ?? "");
    const value = cleanHeaderValue(match[2] ?? "");
    if (!value) continue;
    const recognized =
      label === "de" ||
      label === "from" ||
      label === "objet" ||
      label === "subject" ||
      label === "date" ||
      label === "envoye" ||
      label === "sent" ||
      label === "a" ||
      label === "to";
    if (!recognized) continue;
    foundAny = true;
    switch (label) {
      case "de":
      case "from":
        headers.from ??= value;
        break;
      case "objet":
      case "subject":
        headers.subject ??= value;
        break;
      case "date":
      case "envoye":
      case "sent":
        headers.date ??= value;
        break;
      case "a":
      case "to":
        headers.to ??= value;
        break;
      default:
        break;
    }
  }
  return headers;
}

const FRENCH_MONTHS: Record<string, string> = {
  janv: "Jan",
  janvier: "Jan",
  jan: "Jan",
  fevr: "Feb",
  fevrier: "Feb",
  fev: "Feb",
  mars: "Mar",
  avr: "Apr",
  avril: "Apr",
  mai: "May",
  juin: "Jun",
  juil: "Jul",
  juillet: "Jul",
  aout: "Aug",
  sept: "Sep",
  septembre: "Sep",
  oct: "Oct",
  octobre: "Oct",
  nov: "Nov",
  novembre: "Nov",
  dec: "Dec",
  decembre: "Dec",
};

const FRENCH_WEEKDAY =
  /^(?:lun(?:di)?|mar(?:di)?|mer(?:credi)?|jeu(?:di)?|ven(?:dredi)?|sam(?:edi)?|dim(?:anche)?)\.?\s+/i;

function parseFrenchDate(value: string): Date | null {
  let cleaned = value
    .replace(/\u00a0/g, " ")
    .trim()
    .replace(FRENCH_WEEKDAY, "")
    .replace(/\s+à\s+/i, " ");
  const monthMatch = cleaned.match(
    /\b(janv\.?|janvier|jan|f[ée]vr\.?|f[ée]vrier|fev|mars|avr\.?|avril|mai|juin|juil\.?|juillet|ao[ûu]t|sept\.?|septembre|oct\.?|octobre|nov\.?|novembre|d[ée]c\.?|d[ée]cembre)\b/i
  );
  if (!monthMatch || !monthMatch[1]) return null;
  const key = stripDiacritics(monthMatch[1]).replace(/\./g, "").toLowerCase();
  const month = FRENCH_MONTHS[key];
  if (!month) return null;
  cleaned = cleaned.replace(monthMatch[0], month).replace(/\bà\b/gi, " ");
  const timestamp = Date.parse(cleaned);
  return Number.isFinite(timestamp) ? new Date(timestamp) : null;
}

/** Parse une date RFC, ISO ou francaise (Gmail/Outlook), ou rend null. */
export function parseMailDate(value: string | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.replace(/\u00a0/g, " ").trim();
  if (!trimmed) return null;
  const direct = Date.parse(trimmed);
  if (Number.isFinite(direct)) return new Date(direct);
  return parseFrenchDate(trimmed);
}

/** Echappe une valeur pour l'inserer entre guillemets dans une requete Gmail. */
export function escapeGmailQueryValue(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .trim();
}

export function extractEmailAddress(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const angle = /<([^>]+)>/.exec(value);
  if (angle?.[1]) return angle[1].trim().toLowerCase();
  const plain = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i.exec(value);
  return plain?.[1]?.toLowerCase();
}

function formatGmailDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}/${month}/${day}`;
}

/**
 * Construit une requete Gmail sure pour retrouver le message d'origine :
 * sujet et expediteur echappes, fenetre de date autour de la date d'origine.
 */
export function buildSourceSearchQuery(
  headers: ForwardedHeaders,
  options: SourceMatchOptions = {}
): string {
  const parts: string[] = [];
  const base = options.baseQuery?.trim();
  if (base) parts.push(base);

  const subject = headers.subject ? escapeGmailQueryValue(headers.subject) : "";
  if (subject) parts.push(`subject:"${subject}"`);

  const fromEmail = extractEmailAddress(headers.from ?? undefined);
  const from = headers.from
    ? escapeGmailQueryValue(fromEmail ?? headers.from)
    : "";
  if (from) parts.push(`from:"${from}"`);

  const sourceDate = parseMailDate(headers.date);
  if (sourceDate) {
    const windowDays = options.windowDays ?? DEFAULT_WINDOW_DAYS;
    const dayMs = 24 * 60 * 60 * 1000;
    const start = new Date(sourceDate.getTime() - windowDays * dayMs);
    const end = new Date(sourceDate.getTime() + windowDays * dayMs);
    parts.push(`after:${formatGmailDate(start)}`);
    parts.push(`before:${formatGmailDate(end)}`);
  }
  return parts.join(" ");
}

function normalizeSubject(value: string | undefined): string {
  if (!value) return "";
  let normalized = normalizeForCompare(value);
  normalized = normalized.replace(/^(?:(?:re|fw|fwd|tr|ref)\s*:\s*)+/i, "");
  return normalized.replace(/[^a-z0-9]+/g, " ").trim();
}

function subjectScore(
  candidateSubject: string | undefined,
  expectedSubject: string | undefined
): number {
  const left = normalizeSubject(candidateSubject);
  const right = normalizeSubject(expectedSubject);
  if (!left || !right) return 0;
  if (left === right) return 60;
  if (left.includes(right) || right.includes(left)) return 40;
  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = new Set(right.split(" ").filter(Boolean));
  let common = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) common++;
  }
  const union = new Set([...leftTokens, ...rightTokens]).size;
  return union === 0 ? 0 : Math.round((common / union) * 30);
}

function displayName(value: string | undefined): string {
  if (!value) return "";
  const normalized = normalizeForCompare(value.replace(/<[^>]*>/g, " "));
  return normalized.replace(/[^a-z0-9]+/g, " ").trim();
}

function senderScore(
  candidateFrom: string | undefined,
  expectedFrom: string | undefined
): number {
  if (!candidateFrom || !expectedFrom) return 0;
  const candidateEmail = extractEmailAddress(candidateFrom);
  const expectedEmail = extractEmailAddress(expectedFrom);
  if (candidateEmail && expectedEmail) {
    if (candidateEmail === expectedEmail) return 35;
    const candidateDomain = candidateEmail.split("@")[1];
    const expectedDomain = expectedEmail.split("@")[1];
    if (candidateDomain && candidateDomain === expectedDomain) return 15;
    return 0;
  }
  const left = displayName(candidateFrom);
  const right = displayName(expectedFrom);
  if (!left || !right) return 0;
  if (left === right) return 25;
  if (left.includes(right) || right.includes(left)) return 15;
  return 0;
}

function dateScore(
  candidateDate: string | undefined,
  expectedDate: string | undefined
): number {
  const left = parseMailDate(candidateDate);
  const right = parseMailDate(expectedDate);
  if (!left || !right) return 0;
  const days = Math.abs(left.getTime() - right.getTime()) / (24 * 60 * 60 * 1000);
  if (days <= 1) return 25;
  if (days <= 3) return 15;
  if (days <= 7) return 5;
  return -15;
}

export function scoreSourceCandidate(
  candidate: SourceCandidate,
  headers: ForwardedHeaders
): number {
  return (
    subjectScore(candidate.subject, headers.subject) +
    senderScore(candidate.from, headers.from) +
    dateScore(candidate.date, headers.date)
  );
}

/** Classe les candidats du plus probable au moins probable, ordre d'entree stable. */
export function rankSourceCandidates<T extends SourceCandidate>(
  candidates: readonly T[],
  headers: ForwardedHeaders
): RankedSourceCandidate<T>[] {
  return candidates
    .map((candidate, index) => ({
      candidate,
      score: scoreSourceCandidate(candidate, headers),
      index,
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map(({ candidate, score }) => ({ candidate, score }));
}
