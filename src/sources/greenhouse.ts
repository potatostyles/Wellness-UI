import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson } from './http.js';

interface GhJob {
  id: number;
  title: string;
  absolute_url: string;
  updated_at?: string;
  content?: string;
  location?: { name?: string };
  metadata?: Array<{ name: string; value: unknown }>;
}

const listUrl = (token: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${token}/jobs?content=true`;

/** Greenhouse's board API is public and unauthenticated. */
export const greenhouseAdapter: SourceAdapter = {
  name: 'greenhouse',

  async verify(cfg: SourceConfig) {
    const token = String(cfg.config['board_token'] ?? '');
    if (!token) return { ok: false, detail: 'missing board_token' };
    try {
      const data = await fetchJson<{ jobs?: GhJob[] }>(listUrl(token));
      const n = data.jobs?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings on board "${token}"`, sampleCount: n }
        : { ok: false, detail: `board "${token}" responded but is empty -- wrong token?` };
    } catch (err) {
      return { ok: false, detail: `board "${token}": ${(err as Error).message}` };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const token = String(cfg.config['board_token'] ?? '');
    const data = await fetchJson<{ jobs?: GhJob[] }>(listUrl(token));
    return (data.jobs ?? []).map(j => ({
      sourceId: String(j.id),
      company: cfg.company,
      title: j.title,
      description: j.content ?? '',
      locationRaw: j.location?.name ?? '',
      url: j.absolute_url,
      applyUrl: j.absolute_url,
      postedAt: j.updated_at,
      adapter: 'greenhouse',
      applyTier: cfg.apply_tier,
      companyTier: cfg.tier,
    }));
  },
};
