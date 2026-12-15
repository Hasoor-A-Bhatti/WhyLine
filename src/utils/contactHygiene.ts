// Contact clean-up: a contact must be a named person with a real (or honestly unknown) title.

const ROLE_RE =
  /\b((?:group\s+|deputy\s+|acting\s+|regional\s+|senior\s+)?(?:chief\s+[a-z&]+(?:\s+[a-z&]+){0,3}\s+officer|ceo|cfo|cio|cto|ciso|cdo|coo|cmo|chro|managing\s+director|general\s+manager|president|vice\s+president[^,.;|]{0,40}|vp\s+[^,.;|]{2,40}|svp\s+[^,.;|]{2,40}|evp\s+[^,.;|]{2,40}|head\s+of\s+[^,.;|]{2,40}|director\s+of\s+[^,.;|]{2,40}|executive\s+director[^,.;|]{0,40}|chair(?:man|woman|person)?|board\s+member|partner))\b/i;

const GENERIC_TITLE_RE = /^(?:senior\s+leader|executive|leader|employee|staff)(?:\s*,\s*.+)?$/i;

const PLACEHOLDER_NAME_RE =
  /\b(?:not\s+public|unknown|n\/a|tbd|target\s+role|no\s+standalone|name\s+not|vacant|to\s+be\s+confirmed|placeholder)\b/i;

/** Removes markdown links and truncated link debris: "VP Cloud - [Emirates NBD](Https" -> "VP Cloud". */
function stripMarkup(value: string): string {
  return String(value || '')
    .replace(/\s*[-–|·]?\s*\[[^\]]*\]\([^)]*\)?\s*$/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s*[-–|·]\s*\[[^\]]*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "Mike Wolff (Executive Director Security & Resilience) — …" → name + title. */
function salvageNameAndRole(raw: string): { name: string; title: string } | null {
  const m = raw.match(/^([A-Z][\w'’.-]+(?:\s+(?:[A-Z][\w'’.-]+|al|bin|bint|el|van|de)){1,4})\s*\(([^)]{3,90})\)/);
  if (!m) return null;
  const title = m[2].trim();
  if (PLACEHOLDER_NAME_RE.test(title)) return null;
  return { name: m[1].trim(), title };
}

function looksLikePersonName(name: string): boolean {
  const n = name.trim();
  if (!n || n.length > 48 || /[;:()\d]|—/.test(n)) return false;
  if (PLACEHOLDER_NAME_RE.test(n)) return false;
  const words = n.split(/\s+/);
  return words.length >= 2 && words.length <= 6;
}

/** Extracts a role from free text (title fragments or a profile snippet). */
export function inferRoleFromText(text?: string | null): string {
  const m = String(text || '').match(ROLE_RE);
  if (!m) return '';
  const role = m[1].replace(/\s+/g, ' ').trim();
  return role.length <= 3 ? role.toUpperCase() : role.replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Of|And|For|The)\b/g, (w) => w.toLowerCase());
}

/**
 * Returns a cleaned { fullName, title } or null when the record is not a real named person.
 * Generic titles ("Senior Leader, X") are replaced by the role stated in the snippet, or
 * "Title not public" — never a guess.
 */
export function cleanContactIdentity(
  fullName: string,
  title: string,
  snippet?: string
): { fullName: string; title: string } | null {
  let name = stripMarkup(fullName);
  let role = stripMarkup(title);

  if (!looksLikePersonName(name)) {
    const salvaged = salvageNameAndRole(name);
    if (!salvaged) return null;
    name = salvaged.name;
    role = salvaged.title;
  }

  if (!role || GENERIC_TITLE_RE.test(role) || PLACEHOLDER_NAME_RE.test(role)) {
    role = inferRoleFromText(snippet) || 'Title not public';
  }
  return { fullName: name, title: role };
}
