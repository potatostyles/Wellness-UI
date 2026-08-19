import type { Page, Locator } from 'playwright';
import type { ScreeningQuestion, AnswerResult } from '../types.js';
import type { AnswerBank } from '../answers/bank.js';
import { answerQuestion, freeformRule } from '../answers/bank.js';
import { draftFreeform } from '../answers/freeform.js';

export interface FieldPlan {
  question: ScreeningQuestion;
  locatorIndex: number;
  answer: AnswerResult;
}

export interface FillPlan {
  fields: FieldPlan[];
  needsReview: string[];
  filled: number;
}

/**
 * Identity fields are matched structurally rather than through the answer
 * bank -- autocomplete attributes and field names are far more reliable than
 * the visible label for these.
 */
const IDENTITY_MAP: Array<{ test: RegExp; path: string }> = [
  { test: /first[\s_-]?name|given[\s_-]?name|fname/i, path: 'identity.first_name' },
  { test: /last[\s_-]?name|family[\s_-]?name|surname|lname/i, path: 'identity.last_name' },
  { test: /full[\s_-]?name|^name$|your name/i, path: '__full_name' },
  { test: /e-?mail/i, path: 'identity.email' },
  { test: /phone|mobile|contact number/i, path: 'identity.phone' },
  { test: /linkedin/i, path: 'identity.linkedin' },
  { test: /github/i, path: 'identity.github' },
  { test: /portfolio|website|personal site/i, path: 'identity.portfolio' },
  { test: /^city|current city|location city/i, path: 'identity.city' },
  { test: /^state|province/i, path: 'identity.state' },
  { test: /country/i, path: 'identity.country' },
  { test: /current (employer|company)/i, path: 'experience.current_company' },
  { test: /current (title|designation|role)/i, path: 'experience.current_title' },
];

const dig = (obj: Record<string, any>, path: string): string | null => {
  if (path === '__full_name') {
    const f = obj['identity']?.first_name, l = obj['identity']?.last_name;
    return f && l ? `${f} ${l}` : null;
  }
  const v = path.split('.').reduce<any>((a, k) => (a == null ? a : a[k]), obj);
  return v === undefined || v === null || v === '' ? null : String(v);
};

/** Read every visible form control on the page into a normalized question list. */
export async function introspect(page: Page): Promise<Array<{ q: ScreeningQuestion; loc: Locator }>> {
  const controls = page.locator(
    'form input:not([type=hidden]):not([type=submit]):not([type=button]), form textarea, form select'
  );
  const count = await controls.count();
  const out: Array<{ q: ScreeningQuestion; loc: Locator }> = [];

  for (let i = 0; i < count; i++) {
    const loc = controls.nth(i);
    if (!(await loc.isVisible().catch(() => false))) continue;

    const tag = (await loc.evaluate(el => el.tagName.toLowerCase()).catch(() => '')) as string;
    const inputType = (await loc.getAttribute('type')) ?? 'text';
    const name = (await loc.getAttribute('name')) ?? '';
    const id = (await loc.getAttribute('id')) ?? '';
    const aria = (await loc.getAttribute('aria-label')) ?? '';
    const placeholder = (await loc.getAttribute('placeholder')) ?? '';
    const required = (await loc.getAttribute('required')) !== null
      || (await loc.getAttribute('aria-required')) === 'true';

    // Prefer the real <label>, fall back to aria/placeholder/name.
    let label = aria || placeholder;
    if (id) {
      const lab = page.locator(`label[for="${id.replace(/"/g, '\\"')}"]`).first();
      const text = await lab.textContent().catch(() => null);
      if (text?.trim()) label = text.trim();
    }
    if (!label) {
      const text = await loc.evaluate(el => el.closest('label')?.textContent ?? '').catch(() => '');
      if (text.trim()) label = text.trim();
    }
    if (!label) label = name || id;
    label = label.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    if (!label) continue;

    let type: ScreeningQuestion['type'] = 'text';
    if (tag === 'textarea') type = 'textarea';
    else if (tag === 'select') type = 'select';
    else if (inputType === 'file') type = 'file';
    else if (inputType === 'checkbox' || inputType === 'radio') type = 'boolean';

    let options: string[] | undefined;
    if (type === 'select') {
      options = (await loc.locator('option').allTextContents())
        .map(o => o.trim())
        .filter(o => o && !/^(select|choose|--)/i.test(o));
    }

    out.push({ q: { id: id || name || `field-${i}`, label, type, required, options }, loc });
  }
  return out;
}

/**
 * Decide an answer for every field. Nothing is typed yet -- this produces a
 * plan you can inspect in the review UI before anything is committed.
 */
export async function planFill(
  page: Page,
  profile: Record<string, any>,
  bank: AnswerBank,
  ctx: { jobTitle: string; company: string; jobDescription: string },
): Promise<{ plan: FillPlan; controls: Array<{ q: ScreeningQuestion; loc: Locator }> }> {
  const controls = await introspect(page);
  const fields: FieldPlan[] = [];
  const needsReview: string[] = [];

  for (let i = 0; i < controls.length; i++) {
    const entry = controls[i];
    if (!entry) continue;
    const { q } = entry;

    if (q.type === 'file') {
      fields.push({ question: q, locatorIndex: i, answer: { value: '__RESUME__', reason: 'resume upload', needsReview: false } });
      continue;
    }

    // 1. identity fields, matched structurally
    const idMatch = IDENTITY_MAP.find(m => m.test.test(q.label) || m.test.test(q.id));
    if (idMatch) {
      const v = dig(profile, idMatch.path);
      if (v) {
        fields.push({ question: q, locatorIndex: i, answer: { value: v, reason: `profile.${idMatch.path}`, needsReview: false } });
        continue;
      }
      if (q.required) {
        needsReview.push(`${q.label} — profile.${idMatch.path} is empty`);
        fields.push({ question: q, locatorIndex: i, answer: { value: null, reason: `profile.${idMatch.path} is empty`, needsReview: true } });
        continue;
      }
    }

    // 2. the answer bank
    const banked = answerQuestion(q, bank, profile);
    if (banked.value !== null || !banked.needsReview) {
      fields.push({ question: q, locatorIndex: i, answer: banked });
      if (banked.needsReview) needsReview.push(`${q.label} — ${banked.reason}`);
      continue;
    }

    // 3. free-form prose, only where a rule grants it and grounding exists
    if (freeformRule(q, bank)) {
      const drafted = await draftFreeform(q, ctx.jobTitle, ctx.company, ctx.jobDescription, bank, profile);
      fields.push({ question: q, locatorIndex: i, answer: drafted });
      if (drafted.needsReview) needsReview.push(`${q.label} — ${drafted.reason}`);
      continue;
    }

    fields.push({ question: q, locatorIndex: i, answer: banked });
    needsReview.push(`${q.label} — ${banked.reason}`);
  }

  const filled = fields.filter(f => f.answer.value !== null).length;
  return { plan: { fields, needsReview, filled }, controls };
}

/** Type the plan into the page. Fields with a null answer are left untouched. */
export async function applyPlan(
  plan: FillPlan,
  controls: Array<{ q: ScreeningQuestion; loc: Locator }>,
  resumePath: string,
): Promise<void> {
  for (const field of plan.fields) {
    const entry = controls[field.locatorIndex];
    if (!entry || field.answer.value === null) continue;
    const { loc } = entry;

    try {
      if (field.answer.value === '__RESUME__') {
        await loc.setInputFiles(resumePath);
      } else if (field.question.type === 'select') {
        await loc.selectOption({ label: field.answer.value }).catch(async () => {
          await loc.selectOption(field.answer.value!);
        });
      } else if (field.question.type === 'boolean') {
        if (/^(yes|true|1)$/i.test(field.answer.value)) await loc.check();
      } else {
        await loc.fill(field.answer.value);
      }
    } catch (err) {
      // A single unfillable field shouldn't abort the whole form; it will be
      // caught by the required-field check before submit.
      field.answer.reason += ` (fill failed: ${(err as Error).message})`;
    }
  }
}
