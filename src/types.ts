export type ApplyTier = 'a' | 'b' | 'c';
export type Level = 'SWE1' | 'SWE2' | 'SWE3' | 'SENIOR_PLUS' | 'UNKNOWN';
export type CompSource = 'posted' | 'inferred' | 'unknown';
export type { RoleFamily } from './normalize/roleFamily.js';

export type Mode = 'review_all' | 'hybrid' | 'full_auto';

/** A posting exactly as an adapter found it, before any interpretation. */
export interface RawJob {
  sourceId: string;          // stable id from the ATS (req id / posting id)
  company: string;
  title: string;
  description: string;       // plain text or HTML; normalizer strips tags
  locationRaw: string;
  url: string;               // canonical posting URL
  applyUrl?: string;         // direct application URL when it differs
  postedAt?: string;         // ISO
  employmentTypeRaw?: string;
  compensationRaw?: string;  // rare in India, but Naukri/some MNCs state it
  adapter: string;
  applyTier: ApplyTier;
  companyTier: number;
}

/** Everything we inferred about a posting. */
export interface NormalizedJob extends RawJob {
  id: string;                // content-addressed dedupe key
  level: Level;
  roleFamily: string;        // backend | fullstack | ai_ml | ...
  minYearsRequired: number | null;
  maxYearsRequired: number | null;
  isFullTime: boolean;
  isRemote: boolean;
  locationId: string | null; // matched entry from policy.locations
  locationPriority: number;  // lower is better; Infinity when unmatched
  compLpa: { low: number; mid: number; high: number } | null;
  compSource: CompSource;
  discoveredAt: string;
}

export interface ScoredJob extends NormalizedJob {
  score: number;
  reasons: string[];         // human-readable, shown in the review UI
  rejected: boolean;
  rejectReason: string | null;
}

export type ApplicationStatus =
  | 'queued'          // passed the filter, awaiting your decision
  | 'approved'        // you said go
  | 'submitting'
  | 'submitted'
  | 'handoff'         // tier C: pre-filled, needs your click
  | 'failed'
  | 'skipped'         // you said no
  | 'rate_limited';

export interface Application {
  id: string;
  jobId: string;
  status: ApplicationStatus;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  attempts: number;
  lastError: string | null;
  answers: Record<string, string>;
  needsReviewFor: string[];  // questions the bot refused to answer on its own
  screenshotPath: string | null;
  handoffUrl: string | null;
}

export interface ScreeningQuestion {
  id: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'boolean' | 'file' | 'multiselect';
  required: boolean;
  options?: string[];
}

export interface AnswerResult {
  value: string | null;
  /** Why we're confident. null value + reason means: ask the human. */
  reason: string;
  needsReview: boolean;
}

export interface SourceAdapter {
  name: string;
  /** Probe reachability + shape without ingesting everything. */
  verify(cfg: SourceConfig): Promise<{ ok: boolean; detail: string; sampleCount?: number }>;
  fetch(cfg: SourceConfig): Promise<RawJob[]>;
}

export interface SourceConfig {
  company: string;
  tier: number;
  adapter: string;
  apply_tier: ApplyTier;
  verified: boolean;
  notes?: string;
  config: Record<string, unknown>;
}
