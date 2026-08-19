import type { ScreeningQuestion, AnswerResult } from '../types.js';
import type { AnswerBank } from './bank.js';
import { freeformRule } from './bank.js';

/**
 * Drafts prose answers with Claude, but only from the profile fields the rule
 * declares as grounding. The model never sees the whole profile and is told
 * explicitly not to invent experience -- if the grounding fields are empty,
 * we don't call the model at all and route to review instead.
 *
 * No ANTHROPIC_API_KEY set means free-form generation is simply off and every
 * such question goes to your queue.
 */
export async function draftFreeform(
  q: ScreeningQuestion,
  jobTitle: string,
  company: string,
  jobDescription: string,
  bank: AnswerBank,
  profile: Record<string, any>,
): Promise<AnswerResult> {
  const rule = freeformRule(q, bank);
  if (!rule) return { value: null, reason: 'not a recognised free-form prompt', needsReview: true };

  const apiKey = process.env['ANTHROPIC_API_KEY'];
  if (!apiKey) {
    return { value: null, reason: 'free-form generation disabled (no ANTHROPIC_API_KEY)', needsReview: true };
  }

  const grounding: Record<string, unknown> = {};
  for (const field of rule.grounded_in) {
    const v = profile[field];
    if (v !== undefined && v !== null && (typeof v !== 'object' || Object.keys(v).length)) {
      grounding[field] = v;
    }
  }
  if (Object.keys(grounding).length === 0) {
    return {
      value: null,
      reason: `nothing in profile.yaml grounds this (needs: ${rule.grounded_in.join(', ')})`,
      needsReview: true,
    };
  }

  const prompt = [
    `You are drafting one answer on a job application. Answer in the first person as the candidate.`,
    ``,
    `Role: ${jobTitle} at ${company}`,
    `Job description (excerpt):`,
    jobDescription.slice(0, 2500),
    ``,
    `Question: ${q.label}`,
    ``,
    `The ONLY facts you may use about the candidate are these:`,
    JSON.stringify(grounding, null, 2),
    ``,
    `Rules:`,
    `- Never state a fact that is not in the JSON above. No invented projects, employers, metrics, or years.`,
    `- If the JSON does not support a specific claim, write generally rather than fabricating.`,
    `- Under ${rule.max_words} words. Plain prose, no markdown, no salutation, no sign-off.`,
    `- Output only the answer text.`,
  ].join('\n');

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 1000,
        messages: [{ role: 'user', content: prompt }],
      }),
    });
    if (!res.ok) {
      return { value: null, reason: `Anthropic API ${res.status}`, needsReview: true };
    }
    const data = await res.json() as { content?: Array<{ type: string; text?: string }> };
    const text = data.content?.find(c => c.type === 'text')?.text?.trim();
    if (!text) return { value: null, reason: 'empty completion', needsReview: true };

    // Drafted prose still gets your eyes on it in review_all / hybrid mode.
    return { value: text, reason: `drafted from ${rule.grounded_in.join(', ')}`, needsReview: false };
  } catch (err) {
    return { value: null, reason: `generation failed: ${(err as Error).message}`, needsReview: true };
  }
}
