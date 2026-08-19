import type { ScreeningQuestion, AnswerResult } from '../types.js';

interface BankEntry { match: string; value: string; grounded_in?: string }
interface FreeformEntry { match: string; max_words: number; grounded_in: string[] }

export interface AnswerBank {
  answers: BankEntry[];
  freeform: FreeformEntry[];
  always_review: string[];
}

/** Resolve {{a.b.c}} against the profile. */
function interpolate(template: string, profile: Record<string, any>): string | null {
  let missing = false;
  const out = template.replace(/\{\{([\w.]+)\}\}/g, (_, path: string) => {
    const v = path.split('.').reduce<any>((acc, k) => (acc == null ? acc : acc[k]), profile);
    if (v === undefined || v === null || v === '') { missing = true; return ''; }
    return String(v);
  });
  return missing ? null : out;
}

/**
 * The core rule: an answer is produced only when it is grounded in the
 * profile. Anything else comes back with needsReview, and the application
 * stops and waits for you rather than guessing.
 */
export function answerQuestion(
  q: ScreeningQuestion,
  bank: AnswerBank,
  profile: Record<string, any>,
): AnswerResult {
  const label = q.label.toLowerCase();

  for (const pattern of bank.always_review ?? []) {
    if (new RegExp(pattern, 'i').test(label)) {
      return { value: null, reason: `"${pattern}" is always routed to you`, needsReview: true };
    }
  }

  for (const entry of bank.answers ?? []) {
    if (!new RegExp(entry.match, 'i').test(label)) continue;

    // Expected-comp special case: honour prefer_negotiable.
    let template = entry.value;
    if (/expected/.test(entry.match) && profile['compensation']?.prefer_negotiable === false) {
      template = '{{compensation.expected_ctc_lpa}} LPA';
    }

    const value = interpolate(template, profile);
    if (value === null) {
      return {
        value: null,
        reason: `matched /${entry.match}/ but profile.yaml is missing the field it needs`,
        needsReview: true,
      };
    }

    // A select must resolve to one of its own options, or we're guessing.
    if (q.type === 'select' && q.options?.length) {
      const hit = q.options.find(o => o.toLowerCase().trim() === value.toLowerCase().trim())
        ?? q.options.find(o => o.toLowerCase().includes(value.toLowerCase()));
      if (!hit) {
        return {
          value: null,
          reason: `answer "${value}" is not among the options [${q.options.join(', ')}]`,
          needsReview: true,
        };
      }
      return { value: hit, reason: `answer bank /${entry.match}/`, needsReview: false };
    }

    return { value, reason: `answer bank /${entry.match}/`, needsReview: false };
  }

  if (!q.required) {
    return { value: null, reason: 'optional and unmatched; left blank', needsReview: false };
  }

  return { value: null, reason: `no grounded answer for "${q.label}"`, needsReview: true };
}

/** Does this question want prose we're allowed to draft? */
export function freeformRule(q: ScreeningQuestion, bank: AnswerBank): FreeformEntry | null {
  if (q.type !== 'textarea') return null;
  return (bank.freeform ?? []).find(f => new RegExp(f.match, 'i').test(q.label)) ?? null;
}
