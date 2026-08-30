import { loadProfile } from '../config.js';
import { findContacts } from './contacts.js';
import { draftMessage, type Channel } from './draft.js';
import {
  outreachCandidates, upsertContact, createOutreach, contactsForJob, type JobRow,
} from '../store/db.js';
import { sleep } from '../sources/http.js';

export interface GenerateResult {
  jobs: number;
  contacts: number;
  drafts: number;
  skipped: string[];
}

/**
 * Build the outreach queue: for the highest-scoring jobs, work out who to talk
 * to and draft what to say. Nothing is sent -- see the README for why.
 */
export async function generateOutreach(opts: {
  limit?: number;
  channels?: Channel[];
  verbose?: boolean;
} = {}): Promise<GenerateResult> {
  const profile = loadProfile();
  const limit = opts.limit ?? 10;
  const channels = opts.channels ?? ['connection_note', 'inmail'];
  const result: GenerateResult = { jobs: 0, contacts: 0, drafts: 0, skipped: [] };

  const jobs: JobRow[] = outreachCandidates(limit);
  if (jobs.length === 0) return result;

  for (const job of jobs) {
    result.jobs++;
    const leads = await findContacts(job);

    // One named contact is worth more than three speculative searches, so when
    // the posting names someone we draft for them and keep the searches as
    // reference only.
    const named = leads.filter(l => l.name);
    const targets = named.length ? named : leads.slice(0, 1);

    for (const lead of leads) {
      upsertContact({
        job_id: job.id,
        name: lead.name,
        role: lead.role,
        title: lead.title,
        profile_url: lead.profileUrl,
        source: lead.source,
        confidence: lead.confidence,
      });
      result.contacts++;
    }

    const stored = contactsForJob(job.id);
    for (const lead of targets) {
      const contactRow = stored.find(c =>
        (lead.profileUrl && c.profile_url === lead.profileUrl) || (lead.name && c.name === lead.name));

      for (const channel of channels) {
        const draft = await draftMessage(job, lead, channel, profile);
        createOutreach({
          job_id: job.id,
          contact_id: contactRow?.id ?? null,
          channel,
          body: draft.body,
        });
        result.drafts++;
        if (opts.verbose) {
          console.log(`\n  ${job.company} — ${job.title}  [${channel}]${draft.grounded ? '' : '  (template)'}`);
          console.log(`  ${draft.body.replace(/\n/g, '\n  ')}`);
        }
        await sleep(400);
      }
    }
  }
  return result;
}
