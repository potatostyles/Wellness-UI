import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson } from './http.js';

interface LeverPost {
  id: string;
  text: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  descriptionPlain?: string;
  description?: string;
  categories?: { location?: string; commitment?: string; team?: string };
}

const listUrl = (org: string) => `https://api.lever.co/v0/postings/${org}?mode=json`;

export const leverAdapter: SourceAdapter = {
  name: 'lever',

  async verify(cfg: SourceConfig) {
    const org = String(cfg.config['org'] ?? '');
    if (!org) return { ok: false, detail: 'missing org' };
    try {
      const data = await fetchJson<LeverPost[]>(listUrl(org));
      const n = Array.isArray(data) ? data.length : 0;
      return n > 0
        ? { ok: true, detail: `${n} postings for "${org}"`, sampleCount: n }
        : { ok: false, detail: `"${org}" responded but is empty -- wrong org slug?` };
    } catch (err) {
      return { ok: false, detail: `"${org}": ${(err as Error).message}` };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const org = String(cfg.config['org'] ?? '');
    const data = await fetchJson<LeverPost[]>(listUrl(org));
    return (data ?? []).map(p => ({
      sourceId: p.id,
      company: cfg.company,
      title: p.text,
      description: p.descriptionPlain ?? p.description ?? '',
      locationRaw: p.categories?.location ?? '',
      url: p.hostedUrl,
      applyUrl: p.applyUrl ?? `${p.hostedUrl}/apply`,
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : undefined,
      employmentTypeRaw: p.categories?.commitment,
      adapter: 'lever',
      applyTier: cfg.apply_tier,
      companyTier: cfg.tier,
    }));
  },
};
