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
import type { RawJob } from './types.js';

const policy = loadPolicy();
const bands = loadCompBands();
let pass = 0, fail = 0;

function check(name: string, fn: () => void): void {
  try { fn(); pass++; console.log(`  ok   ${name}`); }
  catch (err) { fail++; console.log(`  FAIL ${name}\n       ${(err as Error).message}`); }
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
  // Still subject to the global 45 floor, so this documents which rule bit.
  assert.match(r.rejectReason ?? '', /below 45 LPA floor/);
});
check('a manager req is rejected on title', () => {
  const r = run({ title: 'Engineering Manager, Platform', description: '3+ years of experience.' });
  assert.equal(r.rejected, true);
});
check('reasons explain every queued job', () => {
  const r = run({ description: 'Basic Qualifications\n2+ years of experience.' });
  assert.ok(r.reasons.length >= 3, `only ${r.reasons.length} reasons`);
});

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
