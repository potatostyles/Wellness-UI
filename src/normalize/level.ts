import type { Level } from '../types.js';
import type { Policy } from '../config.js';
import { norm } from './text.js';

const SENIOR_PLUS = /\b(staff|principal|architect|distinguished|fellow|lead engineer|engineering manager|director|vp)\b/i;
const JUNIOR = /\b(intern|graduate|new grad|campus|trainee|associate engineer|sde\s*-?\s*1\b|software engineer i\b|swe i\b|l3\b)\b/i;

/**
 * Titles lie and every company ladders differently, so we take the title's
 * word when it maps cleanly to an alias, and otherwise fall back to the YoE
 * the posting actually demands.
 */
export function inferLevel(title: string, yoeMin: number | null, policy: Policy): Level {
  const t = norm(title);

  if (SENIOR_PLUS.test(t)) return 'SENIOR_PLUS';

  // Longest alias first, so "software engineer iii" wins over "software engineer i".
  const entries = Object.entries(policy.level.aliases)
    .flatMap(([lvl, aliases]) => aliases.map(a => ({ lvl, alias: norm(a) })))
    .sort((a, b) => b.alias.length - a.alias.length);

  for (const { lvl, alias } of entries) {
    if (t.includes(alias)) return lvl as Level;
  }

  if (JUNIOR.test(t)) return 'SWE1';

  // "Senior AI Engineer", "Senior Full Stack Developer" -- no ladder alias, but
  // the seniority word is unambiguous.
  if (/^senior\b|\bsenior\b/.test(t)) return 'SWE3';

  // Bare "Software Engineer" with no ladder marker: let the demanded YoE decide.
  if (yoeMin !== null) {
    if (yoeMin <= 1) return 'SWE1';
    if (yoeMin <= 4) return 'SWE2';
    if (yoeMin <= 7) return 'SWE3';
    return 'SENIOR_PLUS';
  }

  return 'UNKNOWN';
}
