import type { JobRow } from '../store/db.js';
import type { ContactLead } from './contacts.js';

export type Channel = 'connection_note' | 'inmail' | 'naukri' | 'email';

/** Hard platform limits. A draft that overruns gets rejected, not truncated. */
export const LIMITS: Record<Channel, number> = {
  connection_note: 300,    // LinkedIn connection request note
  inmail: 1200,
  naukri: 1000,
  email: 1500,
};

export interface Draft {
  channel: Channel;
  body: string;
  grounded: boolean;   // false when we fell back to the template
  note: string;
}

/**
 * What separates a message that gets a reply from one that gets ignored is
 * specificity. A recruiter reads dozens of "I am very interested in this
 * opportunity" notes a day and replies to none of them. So the prompt below
 * demands a concrete hook from the actual job description and forbids the
 * filler that makes cold outreach invisible.
 *
 * The grounding rule from the rest of this project still holds: the model sees
 * only the profile fields passed in, and is told not to claim anything outside
 * them. A message that invents a project you did not build is worse than no
 * message -- it falls apart in the first call.
 */
function buildPrompt(
  job: JobRow,
  contact: ContactLead,
  channel: Channel,
  profile: Record<string, any>,
): string {
  const grounding = {
    current_title: profile['experience']?.current_title,
    current_company: profile['experience']?.current_company,
    total_years: profile['experience']?.total_years,
    primary_skills: profile['experience']?.primary_skills,
    secondary_skills: profile['experience']?.secondary_skills,
    education: profile['education'],
    city: profile['identity']?.city,
    github: profile['identity']?.github,
  };

  const who = contact.name
    ? `${contact.name}${contact.title ? `, ${contact.title}` : ''}`
    : `a ${contact.role === 'hiring_manager' ? 'hiring manager' : 'recruiter'} at ${job.company}`;

  const shape = channel === 'connection_note'
    ? `A LinkedIn connection request note. HARD LIMIT ${LIMITS[channel]} characters including spaces. No greeting line, no sign-off -- there is no room. Two sentences at most.`
    : channel === 'email'
      ? `A cold email. Include a subject line as the first line, formatted exactly "Subject: ...". Then the body. Under ${LIMITS[channel]} characters total.`
      : `A direct message. Under ${LIMITS[channel]} characters. Short greeting, no sign-off block.`;

  return [
    `Write a cold outreach message from a candidate to ${who} about a specific open role.`,
    ``,
    `Role: ${job.title} at ${job.company} (${job.location_raw})`,
    `Job description excerpt:`,
    job.description.slice(0, 2000),
    ``,
    `The ONLY facts about the candidate you may use:`,
    JSON.stringify(grounding, null, 2),
    ``,
    `Format: ${shape}`,
    ``,
    `Rules:`,
    `- Open with something concrete from THIS job description -- a system, a problem, a technology named in it. Never "I came across your posting".`,
    `- One sentence connecting a specific fact from the candidate JSON to that concrete thing.`,
    `- End with one small, easy ask (a short conversation, or who best to speak to). Not "please consider my application".`,
    `- Never claim experience, projects, employers, metrics or years that are not in the JSON. If the JSON is thin, stay general rather than inventing.`,
    `- Banned: "I hope this message finds you well", "I am writing to express my interest", "passionate", "synergy", "reach out", "circle back", any flattery about the company being a leader/innovator.`,
    `- Plain text. No markdown, no bullet points, no placeholder brackets like [Name] -- if you do not know a name, write the message so it does not need one.`,
    `- Output ONLY the message text.`,
  ].join('\n');
}

/** Deterministic fallback so the tool is useful without an API key. */
function template(job: JobRow, contact: ContactLead, channel: Channel, profile: Record<string, any>): Draft {
  const years = profile['experience']?.total_years;
  const title = profile['experience']?.current_title ?? 'software engineer';
  const skills: string[] = profile['experience']?.primary_skills ?? [];
  const top = skills.slice(0, 3).join(', ');
  const greeting = contact.name ? `Hi ${contact.name.split(' ')[0]}, ` : 'Hi, ';

  const core = `I saw the ${job.title} opening at ${job.company}${
    job.location_raw ? ` in ${job.location_raw.split(',')[0]}` : ''}. I'm a ${title}${
    years ? ` with ${years} years` : ''}${top ? ` working mainly in ${top}` : ''}. ` +
    `Would you be open to a short conversation about it, or could you point me to the right person?`;

  const body = channel === 'email'
    ? `Subject: ${job.title} — ${years ? `${years} yrs` : 'experienced'} ${top || 'engineer'}\n\n${greeting}${core}`
    : greeting + core;

  return {
    channel,
    body: body.slice(0, LIMITS[channel]),
    grounded: false,
    note: 'template fallback — set ANTHROPIC_API_KEY for a message tailored to the job description',
  };
}

export async function draftMessage(
  job: JobRow,
  contact: ContactLead,
  channel: Channel,
  profile: Record<string, any>,
): Promise<Draft> {
  const apiKey = process.env['ANTHROPIC_API_KEY'];
  if (!apiKey) return template(job, contact, channel, profile);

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
        max_tokens: 1200,
        messages: [{ role: 'user', content: buildPrompt(job, contact, channel, profile) }],
      }),
    });
    if (!res.ok) return template(job, contact, channel, profile);

    const data = await res.json() as { content?: Array<{ type: string; text?: string }> };
    const text = data.content?.find(c => c.type === 'text')?.text?.trim();
    if (!text) return template(job, contact, channel, profile);

    // Over-limit means the model ignored the constraint. Truncating a cold
    // message mid-sentence is worse than sending the plain template.
    if (text.length > LIMITS[channel]) {
      const fb = template(job, contact, channel, profile);
      fb.note = `drafted message ran ${text.length}/${LIMITS[channel]} chars; using template instead`;
      return fb;
    }

    return { channel, body: text, grounded: true, note: 'drafted from your profile and this job description' };
  } catch {
    return template(job, contact, channel, profile);
  }
}
