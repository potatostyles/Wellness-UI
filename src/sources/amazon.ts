import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson, sleep } from './http.js';

interface AmzJob {
  id_icims: string;
  title: string;
  description?: string;
  basic_qualifications?: string;
  preferred_qualifications?: string;
  location?: string;
  normalized_location?: string;
  job_path: string;
  posted_date?: string;
  job_schedule_type?: string;
}

function searchUrl(base: string, query: string, loc: string, offset: number): string {
  const p = new URLSearchParams({
    base_query: query,
    loc_query: loc,
    result_limit: '50',
    offset: String(offset),
    sort: 'recent',
  });
  return `${base}?${p.toString()}`;
}

/** amazon.jobs exposes the same JSON its own search UI consumes. */
export const amazonAdapter: SourceAdapter = {
  name: 'amazon',

  async verify(cfg: SourceConfig) {
    const base = String(cfg.config['base_url'] ?? '');
    try {
      const data = await fetchJson<{ jobs?: AmzJob[]; hits?: number }>(
        searchUrl(base, 'software development engineer', 'Hyderabad, India', 0),
      );
      const n = data.jobs?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings (hits ${data.hits ?? '?'})`, sampleCount: n }
        : { ok: false, detail: 'responded but returned no jobs' };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const base = String(cfg.config['base_url'] ?? '');
    const queries = (cfg.config['queries'] as string[] | undefined) ?? ['software development engineer'];
    const locations = (cfg.config['locations'] as string[] | undefined) ?? ['Hyderabad, India'];
    const out = new Map<string, RawJob>();

    for (const q of queries) {
      for (const loc of locations) {
        for (let offset = 0; offset < 200; offset += 50) {
          const data = await fetchJson<{ jobs?: AmzJob[] }>(searchUrl(base, q, loc, offset));
          const jobs = data.jobs ?? [];
          for (const j of jobs) {
            // Amazon splits requirements across three fields; the YoE we care
            // about ("3+ years of non-internship professional software
            // development") lives in basic_qualifications.
            const description = [j.basic_qualifications, j.description, j.preferred_qualifications]
              .filter(Boolean).join('\n\n');
            out.set(j.id_icims, {
              sourceId: j.id_icims,
              company: cfg.company,
              title: j.title,
              description,
              locationRaw: j.normalized_location ?? j.location ?? '',
              url: `https://www.amazon.jobs${j.job_path}`,
              postedAt: j.posted_date,
              employmentTypeRaw: j.job_schedule_type,
              adapter: 'amazon',
              applyTier: cfg.apply_tier,
              companyTier: cfg.tier,
            });
          }
          if (jobs.length < 50) break;
          await sleep(500);
        }
      }
    }
    return [...out.values()];
  },
};
