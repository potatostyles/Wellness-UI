import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { fetchJson, sleep } from './http.js';

interface WdPosting {
  title: string;
  externalPath: string;
  locationsText?: string;
  postedOn?: string;
  bulletFields?: string[];
}
interface WdList { total?: number; jobPostings?: WdPosting[] }
interface WdDetail {
  jobPostingInfo?: {
    jobDescription?: string;
    location?: string;
    startDate?: string;
    timeType?: string;
    jobReqId?: string;
    externalUrl?: string;
  };
}

const cxs = (host: string, tenant: string, site: string) =>
  `https://${host}/wday/cxs/${tenant}/${site}`;

/**
 * Workday exposes a public JSON search per tenant. Listings are cheap but
 * carry no description, so we fetch detail pages for the postings that survive
 * a title pre-filter -- fetching every detail would be thousands of requests.
 */
export const workdayAdapter: SourceAdapter = {
  name: 'workday',

  async verify(cfg: SourceConfig) {
    const { host, tenant, site } = cfg.config as Record<string, string>;
    if (!host || !tenant || !site) return { ok: false, detail: 'need host, tenant and site' };
    try {
      const data = await fetchJson<WdList>(`${cxs(host, tenant, site)}/jobs`, {
        method: 'POST',
        body: { appliedFacets: {}, limit: 20, offset: 0, searchText: 'software engineer' },
      });
      const n = data.jobPostings?.length ?? 0;
      return n > 0
        ? { ok: true, detail: `${n} postings (total ${data.total ?? '?'}) at ${tenant}/${site}`, sampleCount: n }
        : { ok: false, detail: `${tenant}/${site} responded but returned nothing -- check the site slug` };
    } catch (err) {
      return { ok: false, detail: `${host}/${tenant}/${site}: ${(err as Error).message}` };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const { host, tenant, site } = cfg.config as Record<string, string>;
    const base = cxs(host!, tenant!, site!);
    const searches = (cfg.config['queries'] as string[] | undefined) ?? ['software engineer'];
    const seen = new Map<string, WdPosting>();

    for (const searchText of searches) {
      for (let offset = 0; offset < 200; offset += 20) {
        const page = await fetchJson<WdList>(`${base}/jobs`, {
          method: 'POST',
          body: { appliedFacets: {}, limit: 20, offset, searchText },
        });
        const postings = page.jobPostings ?? [];
        for (const p of postings) seen.set(p.externalPath, p);
        if (postings.length < 20) break;
        await sleep(400);
      }
    }

    // Pre-filter on title before spending a request per posting.
    const candidates = [...seen.values()].filter(p => /engineer|developer|sde|swe/i.test(p.title));

    const jobs: RawJob[] = [];
    for (const p of candidates) {
      let description = '';
      let locationRaw = p.locationsText ?? '';
      let timeType: string | undefined;
      let reqId = p.externalPath;
      try {
        const detail = await fetchJson<WdDetail>(`${base}${p.externalPath}`);
        const info = detail.jobPostingInfo;
        description = info?.jobDescription ?? '';
        locationRaw = info?.location ?? locationRaw;
        timeType = info?.timeType;
        reqId = info?.jobReqId ?? reqId;
      } catch {
        // Detail fetch failed; keep the listing with what we have rather than
        // dropping it -- the scorer will treat missing YoE as "review".
      }
      jobs.push({
        sourceId: reqId,
        company: cfg.company,
        title: p.title,
        description,
        locationRaw,
        url: `https://${host}/${site}${p.externalPath}`,
        postedAt: undefined,
        employmentTypeRaw: timeType,
        adapter: 'workday',
        applyTier: cfg.apply_tier,
        companyTier: cfg.tier,
      });
      await sleep(300);
    }
    return jobs;
  },
};
