// Banking regulators (SAMA, CBUAE, QCB, CBB, CBK, CBO) only govern banks and financial firms.
// For any other account they are removed from regulator LISTS in generated text
// ("NCA, SAMA, CST" -> "NCA, CST"; "NCA ECC-2 and SAMA CSF" -> "NCA ECC-2"). A sentence that
// names a banking regulator on its own (e.g. "do not mention CBUAE") is left untouched.

const FINANCIAL_INDUSTRY_RE =
  /\b(?:bank|banking|financial|fintech|insurance|insurer|takaful|payments?|capital\s+markets?|asset\s+management|wealth|brokerage|exchange|lending|credit)\b/i;

const BANK_REG = '(?:SAMA|CBUAE|QCB|CBB|CBK|CBO)(?:\\s+(?:CSF|Cyber\\s+Security\\s+Framework|rules?|requirements?|frameworks?))?';
const OTHER_REG = '(?:NCA(?:\\s+(?:ECC|ECC-\\d|CCC|OTCC|DCC)(?:-\\d)?)?|ECC-\\d|CST|CITC|CMA|NDMO|PDPL|SDAIA|ZATCA|DESC|TDRA|ADHICS|ISO\\s*27001|NIST|GDPR)';

const AFTER_OTHER = new RegExp(`(${OTHER_REG})\\s*(?:/|,|&|\\band\\b|\\bor\\b)\\s*${BANK_REG}\\b`, 'g');
const BEFORE_OTHER = new RegExp(`\\b${BANK_REG}\\s*(?:/|,|&|\\band\\b|\\bor\\b)\\s*(?=${OTHER_REG})`, 'g');

export function isFinancialIndustry(industry?: string | null): boolean {
  return FINANCIAL_INDUSTRY_RE.test(String(industry || ''));
}

/** Removes banking regulators from regulator lists in one string (no-op for financial accounts). */
export function stripInapplicableRegulators(text: string, industry?: string | null): string {
  if (!text || isFinancialIndustry(industry)) return text;
  if (!/\b(?:SAMA|CBUAE|QCB|CBB|CBK|CBO)\b/.test(text)) return text;
  let out = text;
  for (let i = 0; i < 3; i += 1) {
    const before = out;
    out = out.replace(AFTER_OTHER, '$1').replace(BEFORE_OTHER, '');
    if (out === before) break;
  }
  // "the NCA, and CMA" (a list that lost its middle item) -> "the NCA and CMA"
  const twoItemComma = new RegExp(`(^|[^,]\\s)(${OTHER_REG}), (and|or) (?=${OTHER_REG})`, 'g');
  out = out.replace(twoItemComma, '$1$2 $3 ');
  return out.replace(/\(\s*,\s*/g, '(').replace(/,\s*\)/g, ')').replace(/\s{2,}/g, ' ');
}

/** Applies stripInapplicableRegulators to every string inside a value (brief objects). */
export function deepStripInapplicableRegulators<T>(value: T, industry?: string | null): T {
  if (isFinancialIndustry(industry)) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return stripInapplicableRegulators(v, industry);
    if (Array.isArray(v)) {
      let changed = false;
      const next = v.map((item) => {
        const w = walk(item);
        if (w !== item) changed = true;
        return w;
      });
      return changed ? next : v;
    }
    if (v && typeof v === 'object') {
      let changed = false;
      const next: Record<string, unknown> = {};
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) {
        const w = walk(item);
        if (w !== item) changed = true;
        next[k] = w;
      }
      return changed ? next : v;
    }
    return v;
  };
  return walk(value) as T;
}
