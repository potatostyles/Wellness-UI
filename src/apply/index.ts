import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import type { Page } from 'playwright';
import { loadPolicy, loadProfile, loadAnswerBank, paths } from '../config.js';
import type { AnswerBank } from '../answers/bank.js';
import { contextFor, screenshotPath } from './browser.js';
import { planFill, applyPlan } from './formfill.js';
import { checkRateLimits } from '../filter/ratelimit.js';
import { getJob, getApplication, updateApplication, logEvent, type JobRow } from '../store/db.js';
import { notify } from '../notify/telegram.js';
import { tailorForJob } from '../tailor/index.js';

export interface ApplyOutcome {
  status: 'submitted' | 'handoff' | 'failed' | 'rate_limited' | 'needs_review';
  detail: string;
  needsReview: string[];
  screenshot?: string;
  handoffUrl?: string;
}

/** Find the submit control without clicking anything that merely navigates. */
async function findSubmit(page: Page) {
  const candidates = [
    page.getByRole('button', { name: /^submit application$/i }),
    page.getByRole('button', { name: /^submit$/i }),
    page.locator('button[type=submit]'),
    page.locator('input[type=submit]'),
  ];
  for (const c of candidates) {
    if (await c.first().isVisible().catch(() => false)) return c.first();
  }
  return null;
}

/**
 * Drive one application.
 *
 * `dryRun` fills the form, screenshots it, and stops without clicking submit.
 * That is what review_all mode uses -- you see exactly what would have gone
 * out, on the real page, before anything is sent.
 */
export async function applyToJob(appId: string, opts: { dryRun: boolean }): Promise<ApplyOutcome> {
  const app = getApplication(appId);
  if (!app) return { status: 'failed', detail: 'no such application', needsReview: [] };
  const job = getJob(app.job_id);
  if (!job) return { status: 'failed', detail: 'no such job', needsReview: [] };

  const policy = loadPolicy();
  const profile = loadProfile();
  const bank = loadAnswerBank() as unknown as AnswerBank;

  // Prefer a resume tailored to this job. Falls back to the static PDF when
  // resume.yaml is absent or rendering fails -- a generic resume beats none.
  let resumePath = resolve(paths.root, String(profile['documents']?.resume_pdf ?? 'assets/resume.pdf'));
  let resumeNote = 'static resume';
  if (job.description && job.description.length > 200) {
    try {
      const tailored = await tailorForJob(job);
      resumePath = tailored.pdfPath;
      resumeNote = `tailored (${tailored.family}; covers ${tailored.selection.covered.length} JD keywords)`;
    } catch (err) {
      resumeNote = `static resume — tailoring failed: ${(err as Error).message}`;
    }
  }
  if (!existsSync(resumePath)) {
    return { status: 'failed', detail: `resume not found at ${resumePath}`, needsReview: [] };
  }
  logEvent('resume', job.id, resumeNote);

  if (!opts.dryRun) {
    const rate = checkRateLimits(job.company, policy);
    if (!rate.allowed) {
      updateApplication(appId, { status: 'rate_limited', last_error: rate.reason });
      return { status: 'rate_limited', detail: rate.reason, needsReview: [] };
    }
  }

  // Tier C: we don't drive these. Pre-fill nothing, hand you the link.
  if (job.apply_tier === 'c') {
    const url = job.apply_url || job.url;
    updateApplication(appId, { status: 'handoff', handoff_url: url });
    logEvent('handoff', job.id, `${job.company} — ${job.title}`);
    return {
      status: 'handoff',
      detail: `${job.company} uses a portal this bot does not drive (CAPTCHA / account gate). Opening it pre-filled is not possible; apply manually.`,
      needsReview: [],
      handoffUrl: url,
    };
  }

  const { context, ephemeral } = await contextFor(job.company);
  const page = await context.newPage();

  try {
    await page.goto(job.apply_url || job.url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(1500);

    // Some boards keep the form behind an "Apply" button.
    const applyBtn = page.getByRole('button', { name: /^apply( now| for this job)?$/i }).first();
    if (await applyBtn.isVisible().catch(() => false)) {
      await applyBtn.click().catch(() => {});
      await page.waitForTimeout(1500);
    }

    const { plan, controls } = await planFill(page, profile, bank, {
      jobTitle: job.title,
      company: job.company,
      jobDescription: job.description,
    });

    if (plan.fields.length === 0) {
      const shot = screenshotPath(job.id, 'noform');
      await page.screenshot({ path: shot, fullPage: true });
      updateApplication(appId, { status: 'failed', last_error: 'no form fields found on page' });
      return { status: 'failed', detail: 'no form fields found — layout may have changed', needsReview: [], screenshot: shot };
    }

    await applyPlan(plan, controls, resumePath);

    const shot = screenshotPath(job.id, opts.dryRun ? 'preview' : 'filled');
    await page.screenshot({ path: shot, fullPage: true });

    const answers: Record<string, string> = {};
    for (const f of plan.fields) {
      if (f.answer.value && f.answer.value !== '__RESUME__') answers[f.question.label] = f.answer.value;
    }
    updateApplication(appId, {
      answers: JSON.stringify(answers),
      needs_review_for: JSON.stringify(plan.needsReview),
      screenshot_path: shot,
    });

    // A required field we couldn't ground truthfully stops the submission.
    if (plan.needsReview.length > 0) {
      updateApplication(appId, { status: 'queued', last_error: null });
      return {
        status: 'needs_review',
        detail: `${plan.needsReview.length} question(s) need you`,
        needsReview: plan.needsReview,
        screenshot: shot,
      };
    }

    if (opts.dryRun) {
      return {
        status: 'needs_review',
        detail: `dry run — ${plan.filled} fields filled, nothing submitted`,
        needsReview: [],
        screenshot: shot,
      };
    }

    const submit = await findSubmit(page);
    if (!submit) {
      updateApplication(appId, { status: 'failed', last_error: 'submit button not found' });
      return { status: 'failed', detail: 'submit button not found', needsReview: [], screenshot: shot };
    }

    updateApplication(appId, { status: 'submitting', attempts: app.attempts + 1 });
    await submit.click();
    await page.waitForTimeout(5000);

    const confirmed = await page.locator('text=/thank you|application (received|submitted)|we.{0,3}ve received/i')
      .first().isVisible().catch(() => false);

    const after = screenshotPath(job.id, 'after');
    await page.screenshot({ path: after, fullPage: true });

    if (confirmed) {
      updateApplication(appId, {
        status: 'submitted',
        submitted_at: new Date().toISOString(),
        screenshot_path: after,
        last_error: null,
      });
      logEvent('submitted', job.id, `${job.company} — ${job.title}`);
      await notify(`✅ Applied: <b>${job.company}</b> — ${job.title}\n${job.location_raw} · ~${job.comp_mid ?? '?'} LPA`);
      return { status: 'submitted', detail: 'confirmation detected', needsReview: [], screenshot: after };
    }

    // No confirmation text: don't claim success. Flag it and keep the shot.
    updateApplication(appId, { status: 'failed', last_error: 'submitted but no confirmation detected', screenshot_path: after });
    return {
      status: 'failed',
      detail: 'clicked submit but saw no confirmation — check the screenshot before re-trying',
      needsReview: [],
      screenshot: after,
    };
  } catch (err) {
    const msg = (err as Error).message;
    updateApplication(appId, { status: 'failed', last_error: msg });
    return { status: 'failed', detail: msg, needsReview: [] };
  } finally {
    await page.close().catch(() => {});
    // Under CDP the context is the user's own Chrome -- close pages, not it.
    if (ephemeral) await context.close().catch(() => {});
  }
}

/** Only tier A with zero open questions is ever eligible for hands-off submit. */
export function isAutoEligible(job: JobRow, needsReview: string[], mode: string): boolean {
  if (mode === 'full_auto') return needsReview.length === 0 && job.apply_tier !== 'c';
  if (mode === 'hybrid') return job.apply_tier === 'a' && needsReview.length === 0;
  return false;
}
