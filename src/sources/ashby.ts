import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson } from './http.js';

interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  employmentType?: string;
  publishedAt?: string;
  jobUrl?: string;
  applyUrl?: string;
  descriptionHtml?: string;
  descriptionPlain?: string;
}

const listUrl = (org: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${org}?includeCompensation=true`;

export const ashbyAdapter: SourceAdapter = {
  name: 'ashby',

  async verify(cfg: SourceConfig) {
    const org = String(cfg.config['org'] ?? '');
    if (!org) return { ok: false, detail: 'missing org' };
    try {
      const data = await fetchJson<{ jobs?: AshbyJob[] }>(listUrl(org));
      const n = data.jobs?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings for "${org}"`, sampleCount: n }
        : { ok: false, detail: `"${org}" responded but is empty -- wrong org slug?` };
    } catch (err) {
      return { ok: false, detail: `"${org}": ${(err as Error).message}` };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const org = String(cfg.config['org'] ?? '');
    const data = await fetchJson<{ jobs?: AshbyJob[] }>(listUrl(org));
    return (data.jobs ?? []).map(j => ({
      sourceId: j.id,
      company: cfg.company,
      title: j.title,
      description: j.descriptionPlain ?? j.descriptionHtml ?? '',
      locationRaw: j.location ?? '',
      url: j.jobUrl ?? '',
      applyUrl: j.applyUrl ?? j.jobUrl,
      postedAt: j.publishedAt,
      employmentTypeRaw: j.employmentType,
      adapter: 'ashby',
      applyTier: cfg.apply_tier,
      companyTier: cfg.tier,
    }));
  },
};
