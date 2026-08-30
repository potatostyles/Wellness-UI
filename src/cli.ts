#!/usr/bin/env node
import { loadTargets, loadPolicy, loadProfile } from './config.js';
import { getAdapter } from './sources/index.js';
import { discover } from './pipeline/discover.js';
import { reviewQueue, stats, listApplications, updateApplication } from './store/db.js';
import { applyToJob, isAutoEligible } from './apply/index.js';
import { getJob } from './store/db.js';
import { startWeb } from './web/server.js';
import { notifyQueue, notify, notifyEnabled } from './notify/telegram.js';
import { closeBrowser, contextFor, statePathFor } from './apply/browser.js';
import { sleep } from './sources/http.js';
import { extractPdfText, draftProfile, resumePath } from './ingest/resume.js';
import { generateOutreach } from './outreach/index.js';
import { tailorForJob, tailorBase, loadResume } from './tailor/index.js';
import { getJob as getJobRow } from './store/db.js';
import { outreachQueue, markOutreach, funnel } from './store/db.js';
import { usingRealChrome } from './apply/browser.js';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';

const [, , cmd = 'help', ...args] = process.argv;

async function verifySources(): Promise<void> {
  const targets = loadTargets();
  console.log(`Probing ${targets.sources.length} sources…\n`);
  let ok = 0;
  for (const s of targets.sources) {
    process.stdout.write(`  ${s.company.padEnd(22)} ${s.adapter.padEnd(11)} `);
    try {
      const r = await getAdapter(s.adapter).verify(s);
      console.log(r.ok ? `OK    ${r.detail}` : `FAIL  ${r.detail}`);
      if (r.ok) ok++;
    } catch (err) {
      console.log(`FAIL  ${(err as Error).message}`);
    }
  }
  console.log(`\n${ok}/${targets.sources.length} sources reachable.`);
  console.log('Fix or delete the failures in config/targets.yaml before relying on a run.');
}

async function runDiscover(): Promise<void> {
  const t0 = Date.now();
  const r = await discover({ verbose: args.includes('--verbose') });
  console.log(`\nfetched ${r.fetched} · new ${r.newJobs} · passing ${r.passed} · queued ${r.queued}` +
              `  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  for (const s of r.perSource) {
    console.log(`  ${s.company.padEnd(22)} ${String(s.count).padStart(4)}${s.error ? `  ERROR ${s.error}` : ''}`);
  }
  if (r.errors.length) console.log(`\n${r.errors.length} source error(s).`);

  if (r.queued > 0) {
    await notifyQueue(reviewQueue().slice(0, r.queued) as never, process.env['WEB_PORT'] ?? 7777);
  }
}

function showQueue(): void {
  const q = reviewQueue();
  if (!q.length) { console.log('Queue is empty.'); return; }
  console.log(`${q.length} awaiting review:\n`);
  for (const j of q) {
    const review: string[] = JSON.parse(j.needs_review_for || '[]');
    console.log(`[${String(j.score).padStart(5)}] ${j.company} — ${j.title}`);
    console.log(`         ${j.location_raw} · ${j.comp_mid ? `~${j.comp_mid} LPA (${j.comp_source})` : 'comp unknown'} · tier ${j.apply_tier}`);
    if (review.length) console.log(`         needs you: ${review.join(' | ')}`);
    console.log(`         ${j.app_id}  ${j.url}`);
    console.log();
  }
}

/** Process the approved queue, honouring mode + rate limits. */
async function runApply(): Promise<void> {
  const policy = loadPolicy();
  const dryRun = policy.mode === 'review_all';
  const pending = listApplications('approved');
  const auto = policy.mode === 'review_all' ? [] : reviewQueue();

  const targets = [...pending.map(a => a.id)];
  if (!dryRun) {
    for (const j of auto) {
      const job = getJob(j.id);
      const review: string[] = JSON.parse(j.needs_review_for || '[]');
      if (job && isAutoEligible(job, review, policy.mode)) targets.push(j.app_id);
    }
  }

  if (!targets.length) {
    console.log(dryRun
      ? 'mode is review_all — nothing auto-submits. Approve from the web UI.'
      : 'nothing eligible to submit.');
    return;
  }

  for (const id of targets) {
    const out = await applyToJob(id, { dryRun });
    console.log(`${out.status.padEnd(13)} ${out.detail}`);
    if (out.needsReview.length) out.needsReview.forEach(r => console.log(`               · ${r}`));
    if (out.status === 'submitted') await sleep(policy.rate_limits.min_seconds_between_submits * 1000);
  }
  await closeBrowser();
}

/** Open a browser so you can log in once; the session is then reused. */
async function login(company: string): Promise<void> {
  if (!company) { console.log('usage: login "<Company>"'); return; }
  process.env['HEADFUL'] = '1';
  const { context: ctx } = await contextFor(company);
  const page = await ctx.newPage();
  await page.goto('about:blank');
  console.log(`Browser open. Navigate to ${company}'s careers portal, log in, then press Enter here.`);
  await new Promise<void>(r => process.stdin.once('data', () => r()));
  await ctx.storageState({ path: statePathFor(company) });
  console.log(`Session saved → ${statePathFor(company)}`);
  await ctx.close();
  await closeBrowser();
  process.exit(0);
}

/** The long-running loop. Sleep/wake safe: it just re-runs on a fixed interval. */
async function runLoop(): Promise<void> {
  const intervalMin = Number(args.find(a => a.startsWith('--every='))?.split('=')[1] ?? 60);
  const port = Number(process.env['WEB_PORT'] ?? 7777);
  startWeb(port);
  console.log(`loop: discovering every ${intervalMin}m · mode ${loadPolicy().mode}` +
              `${notifyEnabled() ? ' · telegram on' : ' · telegram off'}`);

  for (;;) {
    try {
      await runDiscover();
      await runApply();
    } catch (err) {
      console.error('cycle failed:', (err as Error).message);
      await notify(`⚠️ applybot cycle failed: ${(err as Error).message}`);
    }
    await sleep(intervalMin * 60_000);
  }
}

async function ingestResume(): Promise<void> {
  let profile: Record<string, any> | null = null;
  try { profile = loadProfile(); } catch { /* fine -- this command runs before profile.yaml exists */ }
  const path = resumePath(profile);
  if (!existsSync(path)) { console.log(`No resume at ${path}`); return; }

  const text = await extractPdfText(path);
  const { guesses } = draftProfile(text);
  console.log(`Read ${text.length} chars from ${path}\n`);
  console.log('Fields I can match unambiguously — copy into config/profile.yaml after checking each:\n');
  for (const [k, v] of Object.entries(guesses)) console.log(`  ${k.padEnd(28)} ${v}`);
  console.log(`
Not guessed, on purpose — fill these in yourself:
  experience.total_years        the number every YoE filter keys off
  experience.current_title      exact title, as it appears on the application
  experience.current_company
  experience.notice_period_days
  compensation.current_ctc_lpa
  compensation.expected_ctc_lpa

A wrong total_years here is a false claim on a real application, so it is the
one number this tool will never infer for you.`);
}

async function runOutreach(): Promise<void> {
  const limit = Number(args.find(a => a.startsWith('--limit='))?.split('=')[1] ?? 10);
  const r = await generateOutreach({ limit, verbose: args.includes('--verbose') });
  if (r.jobs === 0) {
    console.log('No candidates. Run `discover` first — outreach draws from jobs already in the queue.');
    return;
  }
  console.log(`\n${r.jobs} job(s) · ${r.contacts} contact lead(s) · ${r.drafts} draft(s)`);
  console.log(`Review and send: http://localhost:${process.env['WEB_PORT'] ?? 7777}/outreach`);
}

function showOutreach(): void {
  const q = outreachQueue(String(args[0] ?? 'drafted'));
  if (!q.length) { console.log('Nothing drafted. Run `outreach`.'); return; }
  for (const o of q) {
    const who = o['contact_name']
      ? `${o['contact_name']}${o['contact_title'] ? ` (${o['contact_title']})` : ''}`
      : `[search] ${o['contact_title'] ?? 'unknown'}`;
    console.log(`\n${'-'.repeat(70)}`);
    console.log(`${o['company']} — ${o['title']}   score ${o['score']}`);
    console.log(`to: ${who}  ·  ${o['confidence']}  ·  ${o['channel']}`);
    if (o['profile_url']) console.log(`    ${o['profile_url']}`);
    console.log(`\n${String(o['body']).split('\n').map(l => '  ' + l).join('\n')}`);
    console.log(`\n  mark sent:  npm run bot -- sent ${o['outreach_id']}`);
  }
}

function showFunnel(): void {
  const rows = funnel();
  if (!rows.length) { console.log('No applications yet — nothing to measure.'); return; }
  console.log('\nchannel              applied   sent  replied   reply rate');
  for (const r of rows) {
    const sent = Number(r['sent'] ?? 0), replied = Number(r['replied'] ?? 0);
    const rate = sent > 0 ? `${((replied / sent) * 100).toFixed(1)}%` : '—';
    console.log(`${String(r['channel']).padEnd(20)} ${String(r['n']).padStart(7)} ${String(sent).padStart(6)} ${String(replied).padStart(8)} ${rate.padStart(12)}`);
  }
  console.log('\nThis is the only number that tells you whether any of this is working.');
}

async function runTailor(): Promise<void> {
  const family = args.find(a => a.startsWith('--family='))?.split('=')[1];
  const jobId = args.find(a => !a.startsWith('--'));

  if (!jobId) {
    const r = await tailorBase(family ?? 'backend');
    console.log(`base resume (${r.family}) → ${r.pdfPath}`);
    return;
  }

  const job = getJobRow(jobId);
  if (!job) { console.log(`no job ${jobId}`); return; }

  const r = await tailorForJob(job);
  console.log(`\n${job.company} — ${job.title}`);
  console.log(`family: ${r.family}`);
  console.log(`JD keywords matched: ${r.keywords.tags.join(', ') || '(none)'}`);
  console.log(`covered by resume:   ${r.selection.covered.join(', ') || '(none)'}`);
  if (r.selection.uncovered.length) {
    console.log(`NOT covered:         ${r.selection.uncovered.join(', ')}`);
  }
  if (r.keywords.missing.length) {
    console.log(`\nThis JD asks for things nothing in resume.yaml backs:`);
    console.log(`  ${r.keywords.missing.join(', ')}`);
    console.log(`  Add them to resume.yaml only if they are genuinely true.`);
  }
  console.log(`\n→ ${r.pdfPath}`);
}

/** Print the command that starts a Chrome the bot can attach to. */
function chromeHelp(): void {
  const dir = `${homedir()}/.applybot-chrome`;
  const bins = [
    'google-chrome', 'google-chrome-stable', 'chromium',
    '"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"',
  ];
  console.log(`
Start Chrome with remote debugging, then leave it open:

  ${bins[3]} \\
    --remote-debugging-port=9222 \\
    --user-data-dir="${dir}"

(on Linux use ${bins[0]}; on Windows, chrome.exe with the same two flags)

Then point the bot at it:

  echo 'CHROME_CDP_URL=http://127.0.0.1:9222' >> .env

The FIRST time, sign in to Naukri and any company portals in that window. The
bot reuses those sessions from then on.

Use a separate --user-data-dir from your daily profile: Chrome refuses remote
debugging on a profile that is already open, and this keeps the bot away from
your personal tabs.

  current state: ${usingRealChrome() ? `attached mode ON (${process.env['CHROME_CDP_URL']})` : 'attached mode OFF — using managed headless Chromium'}
`);
}

function doctor(): void {
  const checks: Array<[string, () => string]> = [
    ['policy.yaml', () => `mode=${loadPolicy().mode}`],
    ['targets.yaml', () => `${loadTargets().sources.length} sources`],
    ['profile.yaml', () => {
      const p = loadProfile();
      const missing: string[] = [];
      if (!p['identity']?.email) missing.push('identity.email');
      if (!p['identity']?.phone) missing.push('identity.phone');
      if (!p['experience']?.total_years) missing.push('experience.total_years');
      return missing.length ? `INCOMPLETE — missing ${missing.join(', ')}` : 'complete';
    }],
    ['telegram', () => (notifyEnabled() ? 'configured' : 'not configured (optional)')],
    ['chrome', () => (usingRealChrome() ? `attached via ${process.env['CHROME_CDP_URL']}` : 'managed headless (run `chrome` for attached mode)')],
    ['resume', () => { const p = resumePath(null); return existsSync(p) ? p : `MISSING — put it at ${p}`; }],
    ['anthropic key', () => (process.env['ANTHROPIC_API_KEY'] ? 'set' : 'unset — free-form questions go to review')],
  ];
  for (const [name, fn] of checks) {
    try { console.log(`  ${name.padEnd(16)} ${fn()}`); }
    catch (err) { console.log(`  ${name.padEnd(16)} ERROR ${(err as Error).message}`); }
  }
  const s = stats();
  console.log(`\n  ${Object.entries(s).map(([k, v]) => `${k}=${v}`).join('  ')}`);
}

const help = `
applybot — continuous discovery + assisted applications

  verify-sources        probe every source in targets.yaml, report what actually works
  doctor                check config, profile completeness, integrations
  ingest-resume         read assets/resume.pdf and draft profile fields
  chrome                how to attach the bot to your own Chrome session

 Outreach — find who owns the req and draft the message:
  outreach [--limit=10]  find contacts + draft messages for your top jobs
  drafts [status]        print the drafted messages (default: drafted)
  sent <id>              mark one as sent
  replied <id> [note]    mark one as replied
  funnel                 reply rates by channel — whether this is working

 Resume:
  tailor [job-id]        build a resume aimed at one job (omit id for a base variant)
  tailor --family=data   base variant for a role family
  discover [--verbose]  one crawl: fetch, normalize, score, queue
  queue                 print the review queue
  apply                 process approved (and, in hybrid/full_auto, eligible) applications
  approve <app-id>      mark one application approved
  skip <app-id>         drop one from the queue
  login "<Company>"     open a browser to sign in once; session is reused after
  web                   start the review UI only
  run [--every=60]      the long-running loop: discover + apply + web UI

Start here:
  cp config/profile.example.yaml config/profile.yaml   # fill it in exactly
  cp config/answers.example.yaml config/answers.yaml
  npm run bot -- verify-sources
  npm run bot -- discover --verbose
  npm run bot -- run
`;

switch (cmd) {
  case 'verify-sources': await verifySources(); break;
  case 'doctor': doctor(); break;
  case 'ingest-resume': await ingestResume(); break;
  case 'outreach': await runOutreach(); break;
  case 'tailor': await runTailor(); break;
  case 'drafts': showOutreach(); break;
  case 'sent': markOutreach(String(args[0]), 'sent'); console.log('marked sent.'); break;
  case 'replied': markOutreach(String(args[0]), 'replied', args.slice(1).join(' ')); console.log('marked replied.'); break;
  case 'funnel': showFunnel(); break;
  case 'chrome': chromeHelp(); break;
  case 'discover': await runDiscover(); break;
  case 'queue': showQueue(); break;
  case 'apply': await runApply(); break;
  case 'approve':
    updateApplication(String(args[0]), { status: 'approved' });
    console.log('approved; run `apply` to submit.');
    break;
  case 'skip':
    updateApplication(String(args[0]), { status: 'skipped' });
    console.log('skipped.');
    break;
  case 'login': await login(String(args[0] ?? '')); break;
  case 'web': startWeb(Number(process.env['WEB_PORT'] ?? 7777)); break;
  case 'run': await runLoop(); break;
  default: console.log(help);
}
