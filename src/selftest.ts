/**
 * Smoke tests for the filtering core. These are the decisions that determine
 * what you actually apply to, so they get exercised against fixtures rather
 * than trusted. Run: npm test
 */
import assert from 'node:assert/strict';
import { loadPolicy, loadCompBands } from './config.js';
import { extractYoe } from './normalize/yoe.js';
import { inferLevel } from './normalize/level.js';
import { normalizeJob } from './normalize/index.js';
import { scoreJob } from './filter/score.js';
import { parsePostedComp } from './normalize/comp.js';
import { classifyRole, isEngineeringRole } from './normalize/roleFamily.js';
import { searchHints, naukriRecruiter } from './outreach/contacts.js';
import { draftMessage, LIMITS } from './outreach/draft.js';
import type { JobRow } from './store/db.js';
import { loadResume, extractKeywords, allResumeTags, selectContent } from './tailor/index.js';
import { pickSummary } from './tailor/select.js';
import type { RawJob } from './types.js';

const policy = loadPolicy();
const bands = loadCompBands();
let pass = 0, fail = 0;

const pending: Array<Promise<void>> = [];
function check(name: string, fn: () => void | Promise<void>): void {
  try {
    const r = fn();
    if (r instanceof Promise) {
      pending.push(r.then(
        () => { pass++; console.log(`  ok   ${name}`); },
        (err: Error) => { fail++; console.log(`  FAIL ${name}\n       ${err.message}`); },
      ));
      return;
    }
    pass++; console.log(`  ok   ${name}`);
  } catch (err) { fail++; console.log(`  FAIL ${name}\n       ${(err as Error).message}`); }
}

const job = (over: Partial<RawJob>): RawJob => ({
  sourceId: 'req-1', company: 'Amazon', title: 'Software Development Engineer II',
  description: '', locationRaw: 'Hyderabad, Telangana, IND', url: 'https://x/1',
  adapter: 'amazon', applyTier: 'b', companyTier: 1, ...over,
});

const run = (o: Partial<RawJob>) => scoreJob(normalizeJob(job(o), policy, bands), policy);

console.log('\nYoE extraction');
check('reads "3+ years"', () => assert.equal(extractYoe('We need 3+ years of experience.').min, 3));
check('reads a 2-4 range', () => assert.deepEqual(
  [extractYoe('2-4 years of experience required').min, extractYoe('2-4 years of experience required').max], [2, 4]));
check('reads "minimum of 4 years"', () => assert.equal(extractYoe('A minimum of 4 years in backend.').min, 4));
check('null when unstated', () => assert.equal(extractYoe('Great team, great perks.').min, null));
check('prefers the minimum-qualifications block over preferred', () => {
  const d = 'Basic Qualifications\n3+ years of software development experience.\n' +
            'Preferred Qualifications\n8+ years building distributed systems.';
  assert.equal(extractYoe(d).min, 3);
});

console.log('\nLevel inference');
check('SDE II -> SWE2', () => assert.equal(inferLevel('Software Development Engineer II', 3, policy), 'SWE2'));
check('L5 -> SWE3', () => assert.equal(inferLevel('Software Engineer, L5', 5, policy), 'SWE3'));
check('Staff -> SENIOR_PLUS', () => assert.equal(inferLevel('Staff Software Engineer', 8, policy), 'SENIOR_PLUS'));
check('"software engineer iii" beats the "i" alias', () =>
  assert.equal(inferLevel('Software Engineer III', 4, policy), 'SWE3'));
check('bare title falls back to YoE', () => assert.equal(inferLevel('Software Engineer', 3, policy), 'SWE2'));

console.log('\nPosted-comp parsing (the rare Indian posting that states pay)');
check('"25-35 LPA"', () => assert.deepEqual(parsePostedComp('25-35 LPA')?.mid, 30));
check('rupee range', () => assert.equal(parsePostedComp('₹40,00,000 - ₹60,00,000')?.low, 40));
check('nothing usable -> null', () => assert.equal(parsePostedComp('Competitive salary'), null));

console.log('\nEnd-to-end filtering');
check('Hyderabad SDE2 asking 3+ years is queued', () => {
  const r = run({ description: 'Basic Qualifications\n3+ years of professional software development experience.' });
  assert.equal(r.rejected, false, r.rejectReason ?? '');
  assert.equal(r.locationId, 'hyderabad');
});
check('8+ years is rejected on the YoE cap', () => {
  const r = run({ description: '8+ years of experience required.' });
  assert.equal(r.rejected, true);
  assert.match(r.rejectReason!, /8\+ years/);
});
check('an internship is rejected', () => {
  const r = run({ title: 'Software Development Engineer Intern', description: '0-1 years' });
  assert.equal(r.rejected, true);
});
check('a city outside the target list is rejected', () => {
  const r = run({ locationRaw: 'Chennai, Tamil Nadu, India', description: '3+ years of experience.' });
  assert.equal(r.rejected, true);
  assert.match(r.rejectReason!, /not in target cities/);
});
check('Mumbai clears its 50 LPA gate only when the band supports it', () => {
  // Amazon SWE2 in Mumbai: band mid is ~62 LPA, so it should pass the gate.
  const rich = run({ locationRaw: 'Mumbai, Maharashtra, India', description: '3+ years of experience.' });
  assert.equal(rich.rejected, false, rich.rejectReason ?? '');
  // A tier-3 company's SWE2 band (mid 28) must not.
  const poor = run({
    company: 'SomeStartup', companyTier: 3,
    locationRaw: 'Mumbai, Maharashtra, India',
    description: '3+ years of experience.',
  });
  assert.equal(poor.rejected, true);
  assert.match(poor.rejectReason!, /below 50 LPA floor/);
});
check('Hyderabad is NOT subject to the 50 LPA gate', () => {
  const r = run({
    company: 'SomeStartup', companyTier: 3,
    locationRaw: 'Hyderabad, Telangana, India',
    description: '3+ years of experience.',
  });
  // Still subject to the global 35 floor, so this documents which rule bit.
  assert.match(r.rejectReason ?? '', /below 35 LPA floor/);
});
check('a manager req is rejected on title', () => {
  const r = run({ title: 'Engineering Manager, Platform', description: '3+ years of experience.' });
  assert.equal(r.rejected, true);
});
check('reasons explain every queued job', () => {
  const r = run({ description: 'Basic Qualifications\n2+ years of experience.' });
  assert.ok(r.reasons.length >= 3, `only ${r.reasons.length} reasons`);
});

console.log('\nRole classification');
check('AI Engineer -> ai_ml', () => assert.equal(classifyRole('AI Engineer', ''), 'ai_ml'));
check('Machine Learning Engineer II -> ai_ml', () =>
  assert.equal(classifyRole('Machine Learning Engineer II', ''), 'ai_ml'));
check('Full Stack Developer -> fullstack', () =>
  assert.equal(classifyRole('Full Stack Developer', ''), 'fullstack'));
check('generic title falls back to the description', () =>
  assert.equal(classifyRole('Software Engineer II', 'You will build React frontends and Node APIs end to end as a full stack engineer.'), 'fullstack'));
check('ML wins over backend when both appear in the title', () =>
  assert.equal(classifyRole('Machine Learning Engineer, Backend Systems', ''), 'ai_ml'));
check('recruiters are not engineers', () =>
  assert.equal(isEngineeringRole('Technical Recruiter'), false));
check('engineers are', () => assert.equal(isEngineeringRole('Software Engineer II'), true));

console.log('\nBroadened targeting');
check('AI Engineer asking 3+ years in Hyderabad is queued', () => {
  const r = run({ company: 'Databricks', title: 'AI Engineer', companyTier: 1,
                  description: 'Requirements\n3+ years of experience building ML systems.' });
  assert.equal(r.rejected, false, r.rejectReason ?? '');
  assert.equal(r.roleFamily, 'ai_ml');
});
check('Full Stack Developer asking 2+ years is queued', () => {
  const r = run({ company: 'Meesho', title: 'Full Stack Developer', companyTier: 2,
                  description: 'Requirements\n2+ years of experience with React and Node.' });
  assert.equal(r.rejected, false, r.rejectReason ?? '');
});
check('Senior AI Engineer reads as SWE3, not UNKNOWN', () => {
  const r = run({ title: 'Senior AI Engineer', description: '4+ years of experience.' });
  assert.equal(r.level, 'SWE3');
});
check('the 35 LPA floor now admits a tier-2 Hyderabad role', () => {
  const r = run({ company: 'Swiggy', companyTier: 2, title: 'Software Engineer II',
                  locationRaw: 'Hyderabad, Telangana, India',
                  description: '3+ years of experience.' });
  assert.equal(r.rejected, false, r.rejectReason ?? '');
});
check('a posted Naukri salary beats the inferred band', () => {
  const r = run({ company: 'Some Employer', companyTier: 2, title: 'Software Engineer II',
                  compensationRaw: '40-55 Lacs PA',
                  description: '3+ years of experience.' });
  assert.equal(r.compSource, 'posted');
  assert.equal(r.compLpa?.low, 40);
});
check('a low posted salary is rejected even at a good company', () => {
  const r = run({ company: 'Amazon', companyTier: 1, title: 'Software Engineer II',
                  compensationRaw: '8-12 LPA', description: '3+ years of experience.' });
  assert.equal(r.rejected, true);
  assert.match(r.rejectReason!, /below 35 LPA floor/);
});

console.log('\nOutreach');

const jobRow = (over: Partial<JobRow> = {}): JobRow => ({
  id: 'j1', company: 'Atlassian', title: 'Software Engineer II', level: 'SWE2',
  location_raw: 'Hyderabad, India', location_id: 'hyderabad', is_remote: 0,
  min_years: 3, comp_mid: 74, comp_source: 'inferred', score: 12.5, reasons: '[]',
  url: 'https://x/1', apply_url: 'https://x/1', apply_tier: 'a',
  description: 'Build distributed services.', posted_at: null,
  discovered_at: new Date().toISOString(), ...over,
});

check('search hints target the manager before the recruiter', () => {
  const hints = searchHints(jobRow());
  assert.equal(hints[0]!.role, 'hiring_manager');
  assert.ok(hints.some(h => h.role === 'recruiter'));
});
check('search hints pick the stack from the title', () => {
  const hints = searchHints(jobRow({ title: 'AI Engineer II' }));
  assert.match(hints[0]!.profileUrl!, /machine\+?%?20?learning|machine%20learning/i);
});
check('search hints are marked search_only, never confirmed', () => {
  assert.ok(searchHints(jobRow()).every(h => h.confidence === 'search_only'));
});
check('a named Naukri recruiter is picked up', () => {
  const c = naukriRecruiter(jobRow({ description: 'Great role.\nRecruiter: Priya Sharma\nApply now.' }));
  assert.equal(c?.name, 'Priya Sharma');
});
check('no name means no fabricated contact', () => {
  assert.equal(naukriRecruiter(jobRow({ description: 'Great role. Apply now.' })), null);
});
check('template fallback respects the 300-char connection limit', async () => {
  const before = process.env['ANTHROPIC_API_KEY'];
  delete process.env['ANTHROPIC_API_KEY'];
  const d = await draftMessage(jobRow(), searchHints(jobRow())[0]!, 'connection_note',
    { experience: { current_title: 'Software Engineer', total_years: 3, primary_skills: ['Java', 'Kubernetes', 'AWS'] } });
  assert.ok(d.body.length <= LIMITS.connection_note, `${d.body.length} chars`);
  assert.equal(d.grounded, false);
  if (before) process.env['ANTHROPIC_API_KEY'] = before;
});
check('template never emits placeholder brackets', async () => {
  const d = await draftMessage(jobRow(), searchHints(jobRow())[0]!, 'inmail', { experience: {} });
  assert.doesNotMatch(d.body, /\[[A-Za-z ]+\]/);
});

console.log('\nResume tailoring');

const resume = loadResume();
const tags = allResumeTags(resume);

const JD_GENAI = `We are hiring an AI Engineer to build LLM-powered products.
  You will work on retrieval augmented generation, vector search and prompt engineering,
  with guardrails against prompt injection. Python required, AWS a plus. 3+ years experience.`;
const JD_STREAMING = `Backend engineer for distributed data pipelines. Kafka and Apache Spark
  on high-throughput real-time streaming at scale, plus ETL and batch processing on AWS Glue.
  Requirements: 4+ years, strong Java, PostgreSQL.`;
const JD_FRONTEND = `Full stack engineer to build our customer portal in React and TypeScript,
  backed by Spring Boot REST APIs. You will own CI/CD. 3+ years of experience.`;

check('extracts GenAI vocabulary from an AI job description', () => {
  const kw = extractKeywords(JD_GENAI, tags);
  for (const t of ['llm', 'rag', 'ai-safety', 'python']) {
    assert.ok(kw.tags.includes(t), `missing ${t} in [${kw.tags}]`);
  }
});
check('extracts streaming and cloud vocabulary', () => {
  const kw = extractKeywords(JD_STREAMING, tags);
  for (const t of ['kafka', 'spark', 'streaming', 'glue', 'etl', 'java']) {
    assert.ok(kw.tags.includes(t), `missing ${t} in [${kw.tags}]`);
  }
});
check('does not fire "ai" inside ordinary words', () => {
  const kw = extractKeywords('We need someone available and detail-oriented.', tags);
  assert.equal(kw.tags.includes('ai'), false);
});
check('AWS is no longer reported as a gap', () => {
  const kw = extractKeywords(JD_STREAMING, tags);
  assert.equal(kw.missing.includes('aws'), false, `gaps: ${kw.missing}`);
});
check('a GenAI JD leads with the LiveLens bullets', () => {
  const sel = selectContent(resume, extractKeywords(JD_GENAI, tags), 'ai_ml');
  const top2 = sel.roles[0]!.selected.slice(0, 2).map(x => x.item.id);
  assert.ok(top2.includes('livelens'), `got ${top2}`);
  assert.ok(top2.includes('llm-entitlements'), `got ${top2}`);
});
check('a streaming JD leads with Kafka and pipelines instead', () => {
  const sel = selectContent(resume, extractKeywords(JD_STREAMING, tags), 'data');
  const top2 = sel.roles[0]!.selected.slice(0, 2).map(x => x.item.id);
  assert.ok(top2.includes('kafka-reconciliation'), `got ${top2}`);
  assert.equal(sel.projects[0]!.item.id, 'twitter-streaming');
});
check('a frontend JD surfaces the React dashboard', () => {
  const sel = selectContent(resume, extractKeywords(JD_FRONTEND, tags), 'fullstack');
  assert.equal(sel.projects[0]!.item.id, 'governance-dashboard');
});
check('the three JDs really produce different bullet orders', () => {
  const ids = (jd: string, fam: string) =>
    selectContent(resume, extractKeywords(jd, tags), fam).roles[0]!.selected.map(x => x.item.id).join(',');
  const a = ids(JD_GENAI, 'ai_ml'), b = ids(JD_STREAMING, 'data'), c = ids(JD_FRONTEND, 'fullstack');
  assert.notEqual(a, b, `genai and streaming both produced ${a}`);
  assert.notEqual(b, c, `streaming and frontend both produced ${b}`);
});
check('every summary variant is non-empty', () => {
  for (const fam of ['default', 'ai_ml', 'backend', 'platform', 'data', 'fullstack']) {
    assert.ok(pickSummary(resume, fam).length > 40, `${fam} summary too short`);
  }
});
check('selection never invents a bullet outside resume.yaml', () => {
  const known = new Set((resume.experience as any[]).flatMap(r => r.bullets.map((b: any) => b.id)));
  for (const jd of [JD_GENAI, JD_STREAMING, JD_FRONTEND]) {
    const sel = selectContent(resume, extractKeywords(jd, tags), 'backend');
    for (const r of sel.roles) for (const x of r.selected) {
      assert.ok(known.has(x.item.id), `unknown bullet ${x.item.id}`);
    }
  }
});
check('every role stays within its bullet budget', () => {
  const sel = selectContent(resume, extractKeywords(JD_FRONTEND, tags), 'fullstack');
  const budget: number[] = resume.meta.bullets_per_role;
  sel.roles.forEach((r, i) => {
    assert.ok(r.selected.length <= budget[Math.min(i, budget.length - 1)]!,
      `role ${i} has ${r.selected.length}`);
  });
});

await Promise.all(pending);
console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
