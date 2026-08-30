import { createHash } from 'node:crypto';
import type { RawJob, NormalizedJob } from '../types.js';
import type { Policy, CompBands } from '../config.js';
import { toPlainText, norm } from './text.js';
import { extractYoe } from './yoe.js';
import { inferLevel } from './level.js';
import { matchLocation } from './location.js';
import { estimateComp } from './comp.js';
import { classifyRole } from './roleFamily.js';

const NON_FULL_TIME = /\b(part[- ]time|contract|contractor|temporary|internship|intern|freelance|c2h|corp[- ]to[- ]corp)\b/i;

/** Stable across re-crawls so we don't re-queue the same posting every day. */
function jobId(job: RawJob): string {
  const basis = `${norm(job.company)}|${job.sourceId || `${norm(job.title)}|${norm(job.locationRaw)}`}`;
  return createHash('sha1').update(basis).digest('hex').slice(0, 16);
}

export function normalizeJob(job: RawJob, policy: Policy, bands: CompBands): NormalizedJob {
  const description = toPlainText(job.description);
  const yoe = extractYoe(description);
  const level = inferLevel(job.title, yoe.min, policy);
  const loc = matchLocation(job.locationRaw, description, policy);
  const comp = estimateComp(job.company, job.companyTier, level, loc.locationId, job.compensationRaw, bands);

  const employmentHay = `${job.employmentTypeRaw ?? ''} ${job.title}`;
  const isFullTime = !NON_FULL_TIME.test(employmentHay);

  return {
    ...job,
    description,
    id: jobId(job),
    level,
    roleFamily: classifyRole(job.title, description),
    minYearsRequired: yoe.min,
    maxYearsRequired: yoe.max,
    isFullTime,
    isRemote: loc.isRemote,
    locationId: loc.locationId,
    locationPriority: loc.priority,
    compLpa: comp.band,
    compSource: comp.source,
    discoveredAt: new Date().toISOString(),
  };
}

export { toPlainText, extractYoe, inferLevel, matchLocation, estimateComp, classifyRole };
