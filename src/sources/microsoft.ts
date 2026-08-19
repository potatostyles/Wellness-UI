import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson, sleep } from './http.js';

interface MsJob {
  jobId: string;
  title: string;
  properties?: {
    description?: string;
    responsibilities?: string;
    qualifications?: string;
    locations?: string[];
    primaryLocation?: string;
    employmentType?: string;
  };
  postingDate?: string;
}
interface MsResponse { operationResult?: { result?: { jobs?: MsJob[]; totalJobs?: number } } }

function searchUrl(base: string, q: string, lc: string, page: number): string {
  const p = new URLSearchParams({ q, lc, pg: String(page), pgSz: '20', o: 'Recent', flt: 'true' });
  return `${base}?${p.toString()}`;
}

export const microsoftAdapter: SourceAdapter = {
  name: 'microsoft',

  async verify(cfg: SourceConfig) {
    const base = String(cfg.config['base_url'] ?? '');
    try {
      const data = await fetchJson<MsResponse>(searchUrl(base, 'software engineer', 'Hyderabad, Telangana, India', 1));
      const n = data.operationResult?.result?.jobs?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings (total ${data.operationResult?.result?.totalJobs ?? '?'})`, sampleCount: n }
        : { ok: false, detail: 'responded but returned no jobs -- API shape may have changed' };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const base = String(cfg.config['base_url'] ?? '');
    const queries = (cfg.config['queries'] as string[] | undefined) ?? ['software engineer'];
    const locations = (cfg.config['locations'] as string[] | undefined) ?? [];
    const out = new Map<string, RawJob>();

    for (const q of queries) {
      for (const lc of locations) {
        for (let page = 1; page <= 5; page++) {
          const data = await fetchJson<MsResponse>(searchUrl(base, q, lc, page));
          const jobs = data.operationResult?.result?.jobs ?? [];
          for (const j of jobs) {
            const pr = j.properties ?? {};
            out.set(j.jobId, {
              sourceId: j.jobId,
              company: cfg.company,
              title: j.title,
              description: [pr.description, pr.qualifications, pr.responsibilities].filter(Boolean).join('\n\n'),
              locationRaw: pr.primaryLocation ?? pr.locations?.join(', ') ?? lc,
              url: `https://jobs.careers.microsoft.com/global/en/job/${j.jobId}`,
              postedAt: j.postingDate,
              employmentTypeRaw: pr.employmentType,
              adapter: 'microsoft',
              applyTier: cfg.apply_tier,
              companyTier: cfg.tier,
            });
          }
          if (jobs.length < 20) break;
          await sleep(500);
        }
      }
    }
    return [...out.values()];
  },
};
