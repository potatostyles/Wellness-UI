import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';

/**
 * Placeholder for career portals with no stable public JSON API (Google,
 * Goldman Sachs, D. E. Shaw). Rather than ship a scraper I could not verify
 * against the live site, these report themselves as unimplemented so
 * `verify-sources` shows them honestly instead of silently returning zero jobs.
 *
 * To implement one: write an adapter that returns RawJob[] and register it in
 * ./index.ts. A Playwright-driven scrape of the public listing page is the
 * usual approach; none of these require defeating a bot check just to READ
 * postings, only to submit -- which is why they are apply_tier "c".
 */
function stub(name: string, hint: string): SourceAdapter {
  return {
    name,
    async verify(): Promise<{ ok: boolean; detail: string }> {
      return { ok: false, detail: `adapter "${name}" not implemented yet -- ${hint}` };
    },
    async fetch(_cfg: SourceConfig): Promise<RawJob[]> {
      return [];
    },
  };
}

export const googleAdapter = stub('google', 'careers.google.com renders via an internal API that changes often; scrape the public listing with Playwright');
export const goldmanAdapter = stub('goldman', 'higher.gs.com exposes a roles endpoint; confirm the current path from devtools');
export const deshawAdapter = stub('deshaw', 'deshawindia.com/careers is a static listing page; a simple Playwright scrape works');
