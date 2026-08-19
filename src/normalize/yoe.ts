import { norm } from './text.js';

export interface YoeResult {
  min: number | null;
  max: number | null;
  /** Every span we found, for display in the review UI. */
  matches: string[];
  /** True when we read from an explicit requirements section, not the whole body. */
  fromRequirementsSection: boolean;
}

// "3+ years", "2-4 years", "minimum 3 years", "at least 4 yrs", "3 to 5 years"
const PATTERNS: Array<{ re: RegExp; pick: (m: RegExpMatchArray) => [number, number | null] }> = [
  { re: /(\d{1,2})\s*(?:\+|plus)\s*(?:years?|yrs?)/gi,               pick: m => [Number(m[1]), null] },
  { re: /(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})\s*(?:years?|yrs?)/gi,    pick: m => [Number(m[1]), Number(m[2])] },
  { re: /(?:minimum|min\.?|at least|a?t?\s*minimum of)\s*(\d{1,2})\s*(?:years?|yrs?)/gi, pick: m => [Number(m[1]), null] },
  { re: /(\d{1,2})\s*(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|professional\s+|industry\s+|software\s+)*experience/gi, pick: m => [Number(m[1]), null] },
];

const SECTION_HEADS = [
  'minimum qualifications', 'basic qualifications', 'required qualifications',
  'requirements', 'what you need', 'what we are looking for', "what you'll need",
  'qualifications', 'your experience', 'must have',
];
const SECTION_END = [
  'preferred qualifications', 'nice to have', 'bonus points', 'good to have',
  'about us', 'benefits', 'perks', 'equal opportunity', 'what you will do',
];

/**
 * Prefer the "minimum qualifications" block when the posting has one -- a
 * description that says "3+ years required" and later "8+ years preferred"
 * should read as 3, not 8.
 */
function requirementsSection(text: string): string | null {
  const lower = norm(text);
  let start = -1;
  for (const h of SECTION_HEADS) {
    const i = lower.indexOf(h);
    if (i >= 0 && (start < 0 || i < start)) start = i;
  }
  if (start < 0) return null;
  let end = lower.length;
  for (const e of SECTION_END) {
    const i = lower.indexOf(e, start + 1);
    if (i > start && i < end) end = i;
  }
  const slice = lower.slice(start, end);
  return slice.length > 40 ? slice : null;
}

export function extractYoe(description: string): YoeResult {
  const section = requirementsSection(description);
  const haystack = section ?? norm(description);
  const found: Array<[number, number | null]> = [];
  const matches: string[] = [];

  for (const { re, pick } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of haystack.matchAll(re)) {
      const [lo, hi] = pick(m);
      if (lo >= 0 && lo <= 30) {
        found.push([lo, hi]);
        matches.push(m[0].trim());
      }
    }
  }

  if (found.length === 0) {
    return { min: null, max: null, matches: [], fromRequirementsSection: section !== null };
  }

  // Lenient read: the smallest stated minimum is the real gate. A posting
  // asking "3+ years backend, 1+ years with Go" requires 3 overall, but the
  // low number never makes us reject something we should have kept.
  const min = Math.min(...found.map(f => f[0]));
  const maxes = found.map(f => f[1]).filter((n): n is number => n !== null);
  return {
    min,
    max: maxes.length ? Math.max(...maxes) : null,
    matches: [...new Set(matches)],
    fromRequirementsSection: section !== null,
  };
}
