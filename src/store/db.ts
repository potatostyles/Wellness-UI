import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { paths } from '../config.js';
import type { ScoredJob, Application, ApplicationStatus } from '../types.js';

mkdirSync(paths.data, { recursive: true });
const db = new Database(resolve(paths.data, 'applybot.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  level TEXT,
  location_raw TEXT,
  location_id TEXT,
  is_remote INTEGER,
  min_years INTEGER,
  comp_low REAL, comp_mid REAL, comp_high REAL,
  comp_source TEXT,
  score REAL,
  rejected INTEGER,
  reject_reason TEXT,
  reasons TEXT,
  url TEXT, apply_url TEXT, apply_tier TEXT,
  description TEXT,
  posted_at TEXT,
  discovered_at TEXT,
  raw TEXT
);
CREATE INDEX IF NOT EXISTS idx_jobs_score ON jobs(rejected, score DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_company ON jobs(company);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  submitted_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  answers TEXT NOT NULL DEFAULT '{}',
  needs_review_for TEXT NOT NULL DEFAULT '[]',
  screenshot_path TEXT,
  handoff_url TEXT,
  UNIQUE(job_id)
);
CREATE INDEX IF NOT EXISTS idx_apps_status ON applications(status);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  job_id TEXT,
  detail TEXT
);

CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  name TEXT,
  role TEXT,                    -- recruiter | hiring_manager | unknown
  title TEXT,
  profile_url TEXT,
  source TEXT NOT NULL,         -- linkedin_posting | naukri_posting | search_hint
  confidence TEXT NOT NULL,     -- confirmed | likely | search_only
  found_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contacts_job ON contacts(job_id);

CREATE TABLE IF NOT EXISTS outreach (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES jobs(id),
  contact_id TEXT REFERENCES contacts(id),
  channel TEXT NOT NULL,        -- connection_note | inmail | naukri | email
  body TEXT NOT NULL,
  status TEXT NOT NULL,         -- drafted | sent | replied | no_reply | skipped
  created_at TEXT NOT NULL,
  sent_at TEXT,
  replied_at TEXT,
  outcome TEXT,                 -- free text: what came back
  UNIQUE(job_id, contact_id, channel)
);
CREATE INDEX IF NOT EXISTS idx_outreach_status ON outreach(status);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  discovered INTEGER DEFAULT 0,
  queued INTEGER DEFAULT 0,
  errors TEXT
);
`);

export function upsertJob(job: ScoredJob): boolean {
  const existing = db.prepare('SELECT id FROM jobs WHERE id = ?').get(job.id);
  db.prepare(`
    INSERT INTO jobs (id, company, title, level, location_raw, location_id, is_remote, min_years,
                      comp_low, comp_mid, comp_high, comp_source, score, rejected, reject_reason,
                      reasons, url, apply_url, apply_tier, description, posted_at, discovered_at, raw)
    VALUES (@id, @company, @title, @level, @location_raw, @location_id, @is_remote, @min_years,
            @comp_low, @comp_mid, @comp_high, @comp_source, @score, @rejected, @reject_reason,
            @reasons, @url, @apply_url, @apply_tier, @description, @posted_at, @discovered_at, @raw)
    ON CONFLICT(id) DO UPDATE SET
      score=excluded.score, rejected=excluded.rejected, reject_reason=excluded.reject_reason,
      reasons=excluded.reasons, comp_mid=excluded.comp_mid, comp_source=excluded.comp_source
  `).run({
    id: job.id,
    company: job.company,
    title: job.title,
    level: job.level,
    location_raw: job.locationRaw,
    location_id: job.locationId,
    is_remote: job.isRemote ? 1 : 0,
    min_years: job.minYearsRequired,
    comp_low: job.compLpa?.low ?? null,
    comp_mid: job.compLpa?.mid ?? null,
    comp_high: job.compLpa?.high ?? null,
    comp_source: job.compSource,
    score: job.score,
    rejected: job.rejected ? 1 : 0,
    reject_reason: job.rejectReason,
    reasons: JSON.stringify(job.reasons),
    url: job.url,
    apply_url: job.applyUrl ?? job.url,
    apply_tier: job.applyTier,
    description: job.description.slice(0, 20_000),
    posted_at: job.postedAt ?? null,
    discovered_at: job.discoveredAt,
    raw: JSON.stringify({ adapter: job.adapter, sourceId: job.sourceId }),
  });
  return !existing;   // true when newly discovered
}

export interface JobRow {
  id: string; company: string; title: string; level: string; location_raw: string;
  location_id: string | null; is_remote: number; min_years: number | null;
  comp_mid: number | null; comp_source: string; score: number; reasons: string;
  url: string; apply_url: string; apply_tier: string; description: string;
  posted_at: string | null; discovered_at: string;
}

export const getJob = (id: string) =>
  db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;

/** Jobs that passed the filter and have no application record yet. */
export const newlyQueueable = (limit = 200) =>
  db.prepare(`
    SELECT j.* FROM jobs j
    LEFT JOIN applications a ON a.job_id = j.id
    WHERE j.rejected = 0 AND a.id IS NULL
    ORDER BY j.score DESC LIMIT ?
  `).all(limit) as JobRow[];

export function createApplication(jobId: string, status: ApplicationStatus = 'queued'): string {
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(`
    INSERT INTO applications (id, job_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(job_id) DO NOTHING
  `).run(id, jobId, status, now, now);
  const row = db.prepare('SELECT id FROM applications WHERE job_id = ?').get(jobId) as { id: string };
  return row.id;
}

export function updateApplication(id: string, patch: Partial<{
  status: ApplicationStatus; last_error: string | null; answers: string;
  needs_review_for: string; screenshot_path: string | null; handoff_url: string | null;
  submitted_at: string | null; attempts: number;
}>): void {
  const fields = Object.keys(patch);
  if (!fields.length) return;
  const set = fields.map(f => `${f} = @${f}`).join(', ');
  db.prepare(`UPDATE applications SET ${set}, updated_at = @updated_at WHERE id = @id`)
    .run({ ...patch, id, updated_at: new Date().toISOString() });
}

export interface AppRow {
  id: string; job_id: string; status: ApplicationStatus; created_at: string;
  updated_at: string; submitted_at: string | null; attempts: number;
  last_error: string | null; answers: string; needs_review_for: string;
  screenshot_path: string | null; handoff_url: string | null;
}

export const listApplications = (status?: ApplicationStatus) =>
  (status
    ? db.prepare('SELECT * FROM applications WHERE status = ? ORDER BY created_at DESC').all(status)
    : db.prepare('SELECT * FROM applications ORDER BY created_at DESC LIMIT 500').all()) as AppRow[];

export const getApplication = (id: string) =>
  db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as AppRow | undefined;

/** Review queue joined with job detail, highest score first. */
export const reviewQueue = () =>
  db.prepare(`
    SELECT a.id as app_id, a.status, a.needs_review_for, a.answers, a.handoff_url, j.*
    FROM applications a JOIN jobs j ON j.id = a.job_id
    WHERE a.status IN ('queued', 'handoff')
    ORDER BY j.score DESC
  `).all() as Array<JobRow & { app_id: string; status: ApplicationStatus; needs_review_for: string; answers: string; handoff_url: string | null }>;

// --- rate limiting ---------------------------------------------------------

export function submittedCountSince(iso: string, company?: string): number {
  const q = company
    ? db.prepare(`SELECT COUNT(*) n FROM applications a JOIN jobs j ON j.id=a.job_id
                  WHERE a.status='submitted' AND a.submitted_at >= ? AND j.company = ?`).get(iso, company)
    : db.prepare(`SELECT COUNT(*) n FROM applications WHERE status='submitted' AND submitted_at >= ?`).get(iso);
  return (q as { n: number }).n;
}

export function lastSubmittedAt(): string | null {
  const r = db.prepare(`SELECT submitted_at FROM applications WHERE status='submitted'
                        ORDER BY submitted_at DESC LIMIT 1`).get() as { submitted_at: string } | undefined;
  return r?.submitted_at ?? null;
}

export function logEvent(kind: string, jobId: string | null, detail: string): void {
  db.prepare('INSERT INTO events (at, kind, job_id, detail) VALUES (?,?,?,?)')
    .run(new Date().toISOString(), kind, jobId, detail);
}

export function startRun(): number {
  const r = db.prepare('INSERT INTO runs (started_at) VALUES (?)').run(new Date().toISOString());
  return Number(r.lastInsertRowid);
}
export function finishRun(id: number, discovered: number, queued: number, errors: string[]): void {
  db.prepare('UPDATE runs SET finished_at=?, discovered=?, queued=?, errors=? WHERE id=?')
    .run(new Date().toISOString(), discovered, queued, JSON.stringify(errors), id);
}

// --- contacts & outreach ---------------------------------------------------

export interface ContactRow {
  id: string; job_id: string; name: string | null; role: string | null;
  title: string | null; profile_url: string | null; source: string;
  confidence: string; found_at: string;
}

export function upsertContact(c: Omit<ContactRow, 'id' | 'found_at'>): string {
  const existing = db.prepare(
    'SELECT id FROM contacts WHERE job_id = ? AND IFNULL(profile_url, name) IS ?'
  ).get(c.job_id, c.profile_url ?? c.name) as { id: string } | undefined;
  if (existing) return existing.id;

  const id = randomUUID();
  db.prepare(`INSERT INTO contacts (id, job_id, name, role, title, profile_url, source, confidence, found_at)
              VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, c.job_id, c.name, c.role, c.title, c.profile_url, c.source, c.confidence, new Date().toISOString());
  return id;
}

export const contactsForJob = (jobId: string) =>
  db.prepare('SELECT * FROM contacts WHERE job_id = ?').all(jobId) as ContactRow[];

export interface OutreachRow {
  id: string; job_id: string; contact_id: string | null; channel: string;
  body: string; status: string; created_at: string; sent_at: string | null;
  replied_at: string | null; outcome: string | null;
}

export function createOutreach(o: {
  job_id: string; contact_id: string | null; channel: string; body: string;
}): string {
  const id = randomUUID();
  db.prepare(`INSERT INTO outreach (id, job_id, contact_id, channel, body, status, created_at)
              VALUES (?,?,?,?,?,'drafted',?)
              ON CONFLICT(job_id, contact_id, channel) DO UPDATE SET body=excluded.body`)
    .run(id, o.job_id, o.contact_id, o.channel, o.body, new Date().toISOString());
  const row = db.prepare(
    'SELECT id FROM outreach WHERE job_id=? AND IFNULL(contact_id,\'\')=IFNULL(?,\'\') AND channel=?'
  ).get(o.job_id, o.contact_id, o.channel) as { id: string };
  return row.id;
}

export function markOutreach(id: string, status: string, outcome?: string): void {
  const now = new Date().toISOString();
  db.prepare(`UPDATE outreach SET status=?,
              sent_at = CASE WHEN ?='sent' THEN ? ELSE sent_at END,
              replied_at = CASE WHEN ?='replied' THEN ? ELSE replied_at END,
              outcome = COALESCE(?, outcome)
              WHERE id=?`)
    .run(status, status, now, status, now, outcome ?? null, id);
}

/** The outreach queue, joined to its job and contact. */
export const outreachQueue = (status = 'drafted') =>
  db.prepare(`
    SELECT o.id as outreach_id, o.channel, o.body, o.status, o.created_at,
           c.name as contact_name, c.title as contact_title, c.role as contact_role,
           c.profile_url, c.confidence,
           j.company, j.title, j.location_raw, j.comp_mid, j.score, j.url
    FROM outreach o
    JOIN jobs j ON j.id = o.job_id
    LEFT JOIN contacts c ON c.id = o.contact_id
    WHERE o.status = ?
    ORDER BY j.score DESC
  `).all(status) as Array<Record<string, any>>;

export const getOutreach = (id: string) =>
  db.prepare('SELECT * FROM outreach WHERE id = ?').get(id) as OutreachRow | undefined;

/** Jobs worth reaching out about: queued or already applied, no outreach yet. */
export const outreachCandidates = (limit = 20) =>
  db.prepare(`
    SELECT j.* FROM jobs j
    JOIN applications a ON a.job_id = j.id
    LEFT JOIN outreach o ON o.job_id = j.id
    WHERE j.rejected = 0 AND o.id IS NULL
      AND a.status IN ('queued','handoff','submitted','approved')
    ORDER BY j.score DESC LIMIT ?
  `).all(limit) as JobRow[];

/**
 * The feedback loop. Without this you cannot tell whether any of this works --
 * which channel, which company tier, which comp band actually replies.
 */
export function funnel(): Array<Record<string, unknown>> {
  return db.prepare(`
    SELECT
      CASE WHEN o.id IS NULL THEN 'applied only' ELSE o.channel END as channel,
      COUNT(*) as n,
      SUM(CASE WHEN o.status='sent' OR o.status='replied' THEN 1 ELSE 0 END) as sent,
      SUM(CASE WHEN o.status='replied' THEN 1 ELSE 0 END) as replied
    FROM applications a
    LEFT JOIN outreach o ON o.job_id = a.job_id
    WHERE a.status IN ('submitted','handoff','approved')
    GROUP BY 1 ORDER BY n DESC
  `).all() as Array<Record<string, unknown>>;
}

export function stats(): Record<string, number> {
  const row = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM jobs) as jobs_seen,
      (SELECT COUNT(*) FROM jobs WHERE rejected=0) as jobs_passing,
      (SELECT COUNT(*) FROM applications WHERE status='queued') as queued,
      (SELECT COUNT(*) FROM applications WHERE status='submitted') as submitted,
      (SELECT COUNT(*) FROM applications WHERE status='handoff') as handoff,
      (SELECT COUNT(*) FROM applications WHERE status='failed') as failed,
      (SELECT COUNT(*) FROM outreach WHERE status='drafted') as outreach_drafted,
      (SELECT COUNT(*) FROM outreach WHERE status='sent') as outreach_sent,
      (SELECT COUNT(*) FROM outreach WHERE status='replied') as outreach_replied
  `).get() as Record<string, number>;
  return row;
}

export default db;
