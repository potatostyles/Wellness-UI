import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson, sleep } from './http.js';

/**
 * Naukri is the highest-value source for this search, for one specific reason:
 * unlike almost every other Indian board, Naukri postings usually state a
 * salary range. That turns compensation from an estimate into a fact, which is
 * exactly the weakness in the rest of this pipeline.
 *
 * ---------------------------------------------------------------------------
 * WORTH KNOWING: Naukri's terms prohibit automated access. The realistic
 * downside is not legal, it is that the account you are job-hunting with gets
 * restricted. Two things reduce that risk and are built in here:
 *   - discovery only. This adapter READS listings. It never applies.
 *   - conservative pacing, one page at a time, well under human browsing speed.
 * Submission on Naukri is handled as apply_tier "c" -- you click apply
 * yourself, from your own browser session.
 * ---------------------------------------------------------------------------
 *
 * The endpoint below is Naukri's own search API as used by their web app.
 * It is UNVERIFIED from the build environment -- run `verify-sources` and
 * expect to adjust headers or the path on first contact.
 */

interface NaukriJob {
  jobId: string;
  title: string;
  companyName?: string;
  jobDescription?: string;
  placeholders?: Array<{ type: string; label: string }>;
  jdURL?: string;
  createdDate?: number;
  footerPlaceholderLabel?: string;
  tagsAndSkills?: string;
}

function searchUrl(keyword: string, location: string, page: number): string {
  const p = new URLSearchParams({
    noOfResults: '20',
    urlType: 'search_by_key_loc',
    searchType: 'adv',
    keyword,
    location,
    pageNo: String(page),
    seoKey: `${keyword.replace(/\s+/g, '-')}-jobs-in-${location.replace(/\s+/g, '-')}`,
    src: 'jobsearchDesk',
    latLong: '',
  });
  return `https://www.naukri.com/jobapi/v3/search?${p.toString()}`;
}

const HEADERS = {
  appid: '109',
  systemid: 'Naukri',
  'content-type': 'application/json',
  referer: 'https://www.naukri.com/',
};

/** Naukri returns experience and salary as labelled placeholders. */
function placeholder(job: NaukriJob, type: string): string | undefined {
  return job.placeholders?.find(p => p.type === type)?.label;
}

export const naukriAdapter: SourceAdapter = {
  name: 'naukri',

  async verify(cfg: SourceConfig) {
    try {
      const data = await fetchJson<{ jobDetails?: NaukriJob[]; noOfJobs?: number }>(
        searchUrl('software engineer', 'hyderabad', 1),
        { headers: HEADERS },
      );
      const n = data.jobDetails?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings (total ${data.noOfJobs ?? '?'})`, sampleCount: n }
        : { ok: false, detail: 'responded but returned no jobs -- headers or path likely need adjusting' };
    } catch (err) {
      return { ok: false, detail: `${(err as Error).message} (expected; confirm the endpoint in devtools)` };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const keywords = (cfg.config['keywords'] as string[] | undefined) ?? ['software engineer'];
    const locations = (cfg.config['locations'] as string[] | undefined) ?? ['hyderabad'];
    const maxPages = Number(cfg.config['max_pages'] ?? 3);
    const out = new Map<string, RawJob>();

    for (const keyword of keywords) {
      for (const location of locations) {
        for (let page = 1; page <= maxPages; page++) {
          const data = await fetchJson<{ jobDetails?: NaukriJob[] }>(
            searchUrl(keyword, location, page), { headers: HEADERS },
          );
          const jobs = data.jobDetails ?? [];
          for (const j of jobs) {
            const experience = placeholder(j, 'experience') ?? '';
            const salary = placeholder(j, 'salary') ?? '';
            const loc = placeholder(j, 'location') ?? location;

            // Fold the experience placeholder ("3-6 Yrs") into the description
            // so the YoE extractor sees it even when the body omits it.
            const description = [
              experience ? `Experience required: ${experience}` : '',
              j.jobDescription ?? '',
              j.tagsAndSkills ? `Skills: ${j.tagsAndSkills}` : '',
            ].filter(Boolean).join('\n\n');

            out.set(j.jobId, {
              sourceId: j.jobId,
              // Naukri aggregates many employers, so the company is per-posting.
              company: j.companyName?.trim() || 'Unknown (Naukri)',
              title: j.title,
              description,
              locationRaw: loc,
              url: j.jdURL?.startsWith('http') ? j.jdURL : `https://www.naukri.com${j.jdURL ?? ''}`,
              postedAt: j.createdDate ? new Date(j.createdDate).toISOString() : undefined,
              compensationRaw: /not disclosed/i.test(salary) ? undefined : salary,
              adapter: 'naukri',
              applyTier: cfg.apply_tier,
              companyTier: cfg.tier,
            });
          }
          if (jobs.length < 20) break;
          // Deliberately slow. Bursts are what get accounts flagged.
          await sleep(4000 + Math.random() * 3000);
        }
      }
    }
    return [...out.values()];
  },
};
