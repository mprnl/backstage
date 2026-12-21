export type ParsedCommand =
  | { kind: "empty" }
  | { kind: "validate"; actionIds?: number[] }
  | { kind: "cancel" }
  | { kind: "confirm"; actionIds?: number[] }
  | { kind: "revise"; text: string };

function stripDiacritics(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function isQuoteStart(line: string): boolean {
  const normalized = stripDiacritics(line)
    .replace(/\u00a0/g, " ")
    .toLowerCase()
    .trim();
  if (!normalized) return false;
  if (/^le\s+.+\sa\s+ecrit\s*:\s*$/.test(normalized)) return true;
  if (/^on\s+.+\swrote\s*:\s*$/.test(normalized)) return true;
  if (/^-+\s*message\s+d['’]?origine\s*-+$/.test(normalized)) return true;
  if (/^-+\s*message\s+transfere\s*-+$/.test(normalized)) return true;
  if (/^-+\s*forwarded\s+message\s*-+$/.test(normalized)) return true;
  if (/^-+\s*original\s+message\s*-+$/.test(normalized)) return true;
  return false;
}

/**
 * Ne garde que le texte neuf d'une reponse : ignore les lignes citees (`>`)
 * et tout ce qui suit un marqueur d'historique ou de transfert.
 */
export function extractNewReplyText(body: string): string {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    if (isQuoteStart(line)) break;
    if (/^\s*>/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").trim();
}

function parseActionIds(fragment: string): number[] | null {
  const cleaned = stripDiacritics(fragment)
    .toLowerCase()
    .replace(/[\s.!?,;:…]+$/u, "")
    .trim();
  if (!cleaned) return null;
  const tokens = cleaned
    .replace(/\bet\b/g, " ")
    .replace(/,/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return null;
  const ids: number[] = [];
  for (const token of tokens) {
    if (!/^\d+$/.test(token)) return null;
    const value = Number.parseInt(token, 10);
    if (!Number.isSafeInteger(value) || value < 1) return null;
    if (!ids.includes(value)) ids.push(value);
  }
  return ids;
}

function revisionText(cleaned: string): string {
  const prefix = /^ok\b(?:\s*[,:-]\s*|\s+)(?:mais\b)?\s*/iu.exec(cleaned);
  if (!prefix) return cleaned;
  const rest = cleaned.slice(prefix[0].length).trim();
  if (!rest || /^\d/.test(rest)) return cleaned;
  return rest;
}

/**
 * Analyse la reponse de Mattia a un recap. Reconnait uniquement le texte neuf,
 * insensible a la casse, aux accents et a la ponctuation finale.
 */
export function parseCommand(body: string): ParsedCommand {
  const raw = extractNewReplyText(body);
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return { kind: "empty" };

  // Gmail ajoute la signature de Mattia sous la reponse : une commande courte
  // (ok, ok 1, annule, confirme) est sur la premiere ligne non vide, le reste
  // etant la signature. On analyse donc la commande sur cette premiere ligne.
  const firstLine =
    raw
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? cleaned;
  const key = stripDiacritics(firstLine)
    .toLowerCase()
    .replace(/[\s.!?,;:…]+$/u, "")
    .trim();
  if (!key) return { kind: "empty" };

  if (key === "non" || key === "annule" || key === "stop") {
    return { kind: "cancel" };
  }

  const validateMatch = /^ok(?:\s+(.+))?$/.exec(key);
  if (validateMatch) {
    const fragment = validateMatch[1];
    if (!fragment) return { kind: "validate" };
    const ids = parseActionIds(fragment);
    if (ids) return { kind: "validate", actionIds: ids };
    return { kind: "revise", text: revisionText(cleaned) };
  }

  const confirmMatch = /^confirme(?:\s+(.+))?$/.exec(key);
  if (confirmMatch) {
    const fragment = confirmMatch[1];
    if (!fragment) return { kind: "confirm" };
    const ids = parseActionIds(fragment);
    if (ids) return { kind: "confirm", actionIds: ids };
    return { kind: "revise", text: cleaned };
  }

  return { kind: "revise", text: revisionText(cleaned) };
}
