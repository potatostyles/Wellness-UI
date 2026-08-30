import type { CompBands } from '../config.js';
import type { CompSource, Level } from '../types.js';

export interface CompEstimate {
  band: { low: number; mid: number; high: number } | null;
  source: CompSource;
  note: string;
}

// Indian postings that DO state pay use several shapes:
//   "12,00,000 - 18,00,000"  "₹25 LPA"  "25-35 LPA"  "Rs. 40,00,000 per annum"
// Naukri writes ranges as "40-55 Lacs PA"; "Lac"/"Lakh" both occur.
const LPA_RANGE = /(\d{1,3}(?:\.\d+)?)\s*(?:-|–|to)\s*(\d{1,3}(?:\.\d+)?)\s*(?:lpa|la[ck]h?s?|lacs?)\s*(?:p\.?a\.?|per annum)?/i;
const LPA_SINGLE = /(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:\.\d+)?)\s*(?:lpa|la[ck]h?s?|lacs?)\s*(?:p\.?a\.?|per annum)?/i;
const RUPEES_RANGE = /(?:₹|rs\.?|inr)\s*([\d,]{6,})\s*(?:-|–|to)\s*(?:₹|rs\.?|inr)?\s*([\d,]{6,})/i;

const toLpa = (rupees: number) => Math.round((rupees / 100_000) * 10) / 10;
const stripCommas = (s: string) => Number(s.replace(/,/g, ''));

/** Parse a stated salary. Returns null when the posting says nothing usable. */
export function parsePostedComp(raw: string | undefined): { low: number; mid: number; high: number } | null {
  if (!raw) return null;

  const range = raw.match(LPA_RANGE);
  if (range?.[1] && range[2]) {
    const low = Number(range[1]), high = Number(range[2]);
    if (low > 0 && high >= low && high < 1000) return { low, mid: (low + high) / 2, high };
  }

  const rupees = raw.match(RUPEES_RANGE);
  if (rupees?.[1] && rupees[2]) {
    const low = toLpa(stripCommas(rupees[1])), high = toLpa(stripCommas(rupees[2]));
    if (low > 0 && high >= low) return { low, mid: (low + high) / 2, high };
  }

  const single = raw.match(LPA_SINGLE);
  if (single?.[1]) {
    const v = Number(single[1]);
    if (v > 0 && v < 1000) return { low: v * 0.9, mid: v, high: v * 1.15 };
  }

  return null;
}

/**
 * India has no pay-transparency law, so the common case is no stated salary at
 * all. We fall back to a company x level x city estimate from comp-bands.yaml.
 * The `source` field is surfaced in the review UI so you always know whether a
 * number is real or a guess.
 */
export function estimateComp(
  company: string,
  companyTier: number,
  level: Level,
  locationId: string | null,
  postedRaw: string | undefined,
  bands: CompBands,
): CompEstimate {
  const posted = parsePostedComp(postedRaw);
  if (posted) return { band: posted, source: 'posted', note: 'stated in the posting' };

  const levelKey = level === 'SWE2' || level === 'SWE3' ? level : null;
  if (!levelKey) return { band: null, source: 'unknown', note: `no band for level ${level}` };

  const byCompany = bands.companies[company]?.[levelKey];
  const byTier = bands.tier_defaults[String(companyTier)]?.[levelKey];
  const base = byCompany ?? byTier;
  if (!base) return { band: null, source: 'unknown', note: `no band for ${company}/${levelKey}` };

  const mult: number =
    (locationId ? bands.city_multipliers[locationId] : undefined)
    ?? bands.city_multipliers['default']
    ?? 1;
  const round = (n: number) => Math.round(n * mult * 10) / 10;

  return {
    band: { low: round(base.low), mid: round(base.mid), high: round(base.high) },
    source: 'inferred',
    note: byCompany
      ? `estimated from comp-bands.yaml (${company}/${levelKey}, x${mult})`
      : `estimated from tier-${companyTier} default (${levelKey}, x${mult})`,
  };
}
