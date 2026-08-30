import type { JobRow } from '../store/db.js';
import { toPlainText } from '../normalize/text.js';

export interface ContactLead {
  name: string | null;
  role: 'recruiter' | 'hiring_manager' | 'unknown';
  title: string | null;
  profileUrl: string | null;
  source: 'linkedin_posting' | 'naukri_posting' | 'search_hint';
  /**
   * confirmed   -- the posting itself names this person
   * likely      -- named, but the role is inferred
   * search_only -- we have no name, just a targeted search to run
   */
  confidence: 'confirmed' | 'likely' | 'search_only';
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/**
 * LinkedIn's public guest job page sometimes carries a "Meet the hiring team"
 * block naming the person who posted the role. When it does, that is the single
 * best contact you can get: they are demonstrably involved in this specific req.
 *
 * This reads the same public page a logged-out visitor sees. No authentication,
 * no session, no cookies -- same posture as the discovery adapter.
 */
export async function linkedinPoster(jobUrl: string): Promise<ContactLead | null> {
  const id = jobUrl.match(/-(\d+)(?:\?|$)/)?.[1];
  if (!id) return null;

  try {
    const res = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`, {
      headers: { 'user-agent': UA, accept: 'text/html' },
    });
    if (!res.ok) return null;
    const html = await res.text();

    // The hiring-team card links to the poster's profile.
    const profileUrl = html.match(/href="(https:\/\/[a-z.]*linkedin\.com\/in\/[^"?]+)/i)?.[1];
    if (!profileUrl) return null;

    const nameRaw = html.match(/class="[^"]*base-main-card__title[^"]*"[^>]*>([\s\S]*?)<\//i)?.[1]
      ?? html.match(/class="[^"]*hiring-team__[^"]*name[^"]*"[^>]*>([\s\S]*?)<\//i)?.[1];
    const titleRaw = html.match(/class="[^"]*base-main-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\//i)?.[1];

    const name = nameRaw ? toPlainText(nameRaw).trim() : null;
    const title = titleRaw ? toPlainText(titleRaw).trim() : null;

    return {
      name,
      role: title && /recruit|talent|sourc|hr\b/i.test(title) ? 'recruiter'
        : title && /manager|director|head|lead/i.test(title) ? 'hiring_manager'
        : 'unknown',
      title,
      profileUrl,
      source: 'linkedin_posting',
      confidence: name ? 'confirmed' : 'likely',
    };
  } catch {
    return null;
  }
}

const RECRUITER_LABEL = /(?:posted by|recruiter(?:\s*name)?|contact person|hiring manager)\s*[:\-]\s*/i;
// Capitalisation is the signal that we found a name rather than a sentence, so
// the label is matched case-insensitively but the name is not.
// Same-line whitespace only -- \s would run the name into the next line.
const PERSON_NAME = /^([A-Z][a-zA-Z]+(?:[ \t]+[A-Z][a-zA-Z]+){0,2})/;

/** Naukri postings often name the posting recruiter in the description tail. */
export function naukriRecruiter(job: JobRow): ContactLead | null {
  const label = job.description.match(RECRUITER_LABEL);
  if (!label || label.index === undefined) return null;
  const m = job.description.slice(label.index + label[0].length).match(PERSON_NAME);
  if (!m?.[1]) return null;
  return {
    name: m[1].trim(),
    role: 'recruiter',
    title: null,
    profileUrl: null,
    source: 'naukri_posting',
    confidence: 'likely',
  };
}

/**
 * When nobody is named -- the common case -- generate the searches that find
 * the right person in about fifteen seconds of clicking. Titles are ordered by
 * who is most worth reaching: the manager who owns the req beats a generic
 * recruiter inbox.
 */
export function searchHints(job: JobRow): ContactLead[] {
  const company = job.company.replace(/\s*\(.*?\)\s*/g, '').trim();
  const q = (terms: string) =>
    `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(`${company} ${terms}`)}`;

  const stack = /ai|ml|machine learning/i.test(job.title) ? 'machine learning'
    : /full.?stack|frontend/i.test(job.title) ? 'frontend'
    : 'backend';

  return [
    { name: null, role: 'hiring_manager', title: `Engineering Manager (${stack})`, profileUrl: q(`engineering manager ${stack}`), source: 'search_hint', confidence: 'search_only' },
    { name: null, role: 'recruiter', title: 'Technical Recruiter', profileUrl: q('technical recruiter'), source: 'search_hint', confidence: 'search_only' },
    { name: null, role: 'recruiter', title: 'Talent Acquisition', profileUrl: q('talent acquisition india'), source: 'search_hint', confidence: 'search_only' },
  ];
}

/** Best available contacts for a job, best-confidence first. */
export async function findContacts(job: JobRow): Promise<ContactLead[]> {
  const leads: ContactLead[] = [];

  if (/linkedin\.com/.test(job.url)) {
    const poster = await linkedinPoster(job.url);
    if (poster) leads.push(poster);
  }
  const naukri = naukriRecruiter(job);
  if (naukri) leads.push(naukri);

  // Search hints are always included -- a named poster is often a coordinator,
  // and the engineering manager is usually the better conversation.
  leads.push(...searchHints(job));
  return leads;
}
