import type { NormalizedJob, ScoredJob } from '../types.js';
import type { Policy } from '../config.js';
import { isEngineeringRole } from '../normalize/roleFamily.js';

/**
 * Hard rejects run first and short-circuit. Everything that survives gets a
 * score; `min_score_to_queue` decides what actually reaches your review queue.
 * Every decision is recorded in `reasons` so the UI can explain itself.
 */
export function scoreJob(job: NormalizedJob, policy: Policy): ScoredJob {
  const reasons: string[] = [];
  const reject = (why: string): ScoredJob =>
    ({ ...job, score: 0, reasons, rejected: true, rejectReason: why });

  // --- hard rejects --------------------------------------------------------
  if (!job.isFullTime) return reject('not full-time');

  if (!isEngineeringRole(job.title)) return reject('not an engineering role');

  if (!policy.roles.include.includes(job.roleFamily)) {
    return reject(`role family ${job.roleFamily} not in ${policy.roles.include.join('/')}`);
  }
  reasons.push(job.roleFamily);

  for (const pattern of policy.employment.reject_titles_matching) {
    if (new RegExp(pattern, 'i').test(job.title)) return reject(`title matches exclusion /${pattern}/`);
  }

  if (!policy.level.target.includes(job.level)) {
    if (job.level === 'UNKNOWN' && policy.experience.on_missing === 'infer_from_level') {
      reasons.push('level unknown; kept for review');
    } else {
      return reject(`level ${job.level} not in target ${policy.level.target.join('/')}`);
    }
  } else {
    reasons.push(`level ${job.level}`);
  }

  const maxYoe = policy.experience.max_years_required;
  if (job.minYearsRequired !== null) {
    if (job.minYearsRequired > maxYoe) {
      return reject(`demands ${job.minYearsRequired}+ years (cap ${maxYoe})`);
    }
    reasons.push(`asks ${job.minYearsRequired}+ years`);
  } else if (policy.experience.on_missing === 'reject') {
    return reject('no stated experience requirement');
  } else {
    reasons.push('no stated YoE; inferred from level');
  }

  const locPolicy = policy.locations.find(l => l.id === job.locationId);
  if (!locPolicy) {
    if (!(policy.include_global_remote && job.isRemote)) {
      return reject(`location "${job.locationRaw}" not in target cities`);
    }
    reasons.push('global remote');
  } else {
    reasons.push(`${locPolicy.id} (priority ${locPolicy.priority})`);
  }

  // Comp floor: the per-city floor wins when it is stricter than the global one.
  const floor = Math.max(policy.compensation.floor_lpa, locPolicy?.min_lpa ?? 0);
  if (job.compLpa === null) {
    if (policy.compensation.on_unknown === 'reject') return reject('no comp signal');
    reasons.push(`comp unknown -- queued for your judgement (floor ${floor} LPA)`);
  } else {
    // Compare against the MID of the band. Using `high` would let a wide band
    // sneak a low-paying role past a high floor.
    if (job.compLpa.mid < floor) {
      return reject(`est. ${job.compLpa.mid} LPA below ${floor} LPA floor for ${job.locationId ?? 'this location'}`);
    }
    reasons.push(`${job.compSource} comp ~${job.compLpa.mid} LPA (floor ${floor})`);
  }

  // --- scoring -------------------------------------------------------------
  const w = policy.scoring.weights;
  let score = 0;

  const locScore = locPolicy ? Math.max(0, 5 - locPolicy.priority) : 1;
  score += locScore * (w['location_priority'] ?? 0);

  if (job.compLpa) {
    const over = Math.max(0, (job.compLpa.mid - floor) / Math.max(floor, 1));
    score += Math.min(over, 1.5) * (w['comp_above_floor'] ?? 0);
    if (job.compSource === 'posted') score += 0.5;   // real numbers beat guesses
  }

  if (job.minYearsRequired !== null) {
    const headroom = (maxYoe - job.minYearsRequired) / Math.max(maxYoe, 1);
    score += headroom * (w['yoe_fit'] ?? 0);
  }

  if (policy.level.target.includes(job.level)) score += (w['level_exact_match'] ?? 0);
  score += (4 - Math.min(job.companyTier, 3)) / 3 * (w['company_tier'] ?? 0);

  if (job.postedAt) {
    const ageDays = (Date.now() - new Date(job.postedAt).getTime()) / 86_400_000;
    if (Number.isFinite(ageDays)) {
      score += Math.max(0, 1 - ageDays / 30) * (w['freshness'] ?? 0);
    }
  }

  score = Math.round(score * 100) / 100;
  const belowBar = score < policy.scoring.min_score_to_queue;

  return {
    ...job,
    score,
    reasons,
    rejected: belowBar,
    rejectReason: belowBar ? `score ${score} below ${policy.scoring.min_score_to_queue}` : null,
  };
}
