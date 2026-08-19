import type { Policy } from '../config.js';
import { submittedCountSince, lastSubmittedAt } from '../store/db.js';

export interface RateDecision { allowed: boolean; reason: string; retryAfterMs?: number }

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

/**
 * Volume is the thing most likely to hurt you here. Recruiters at Amazon and
 * Google see how many reqs you have open, and a burst of 20 reads as spray.
 * These caps are the guardrail; they are meant to bind.
 */
export function checkRateLimits(company: string, policy: Policy): RateDecision {
  const rl = policy.rate_limits;

  const today = submittedCountSince(daysAgo(1));
  if (today >= rl.global_per_day) {
    return { allowed: false, reason: `daily cap reached (${today}/${rl.global_per_day})` };
  }

  const thisWeek = submittedCountSince(daysAgo(7), company);
  if (thisWeek >= rl.per_company_per_week) {
    return { allowed: false, reason: `${company}: ${thisWeek}/${rl.per_company_per_week} this week` };
  }

  const last = lastSubmittedAt();
  if (last) {
    const elapsed = Date.now() - new Date(last).getTime();
    const min = rl.min_seconds_between_submits * 1000;
    if (elapsed < min) {
      return { allowed: false, reason: 'pacing between submits', retryAfterMs: min - elapsed };
    }
  }

  return { allowed: true, reason: 'within limits' };
}
