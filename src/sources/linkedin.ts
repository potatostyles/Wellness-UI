import type { SourceAdapter, SourceConfig, RawJob } from '../types.js';
import { sleep } from './http.js';
import { toPlainText } from '../normalize/text.js';

/**
 * LinkedIn discovery via the PUBLIC guest endpoint -- the same one that serves
 * job listings to logged-out visitors.
 *
 * This is a deliberate design choice. LinkedIn is the account you are actively
 * job-hunting with, and automating it while signed in is the single riskiest
 * thing this project could do: their terms prohibit it, their bot detection is
 * genuinely good, and the penalty is a restriction on the account you need
 * most. So this adapter:
 *
 *   - never authenticates, and never touches your session or cookies
 *   - only reads the public guest listings
 *   - never applies. Easy Apply automation is not implemented on purpose.
 *
 * Result: LinkedIn works as a discovery feed, and applying stays a click you
 * make yourself from your own browser. That keeps the account safe while still
 * surfacing the postings.
 */

const GUEST_SEARCH =
  'https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search';

function searchUrl(keywords: string, location: string, start: number): string {
  const p = new URLSearchParams({
    keywords,
    location,
    f_TPR: 'r604800',      // posted in the last 7 days
    f_JT: 'F',             // full-time
    start: String(start),
  });
  return `${GUEST_SEARCH}?${p.toString()}`;
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.text();
}

/** The guest endpoint returns a bare list of <li> cards, not JSON. */
function parseCards(html: string): Array<{ id: string; title: string; company: string; location: string; url: string; postedAt?: string }> {
  const out: Array<{ id: string; title: string; company: string; location: string; url: string; postedAt?: string }> = [];
  const cards = html.split(/<li[\s>]/).slice(1);

  for (const card of cards) {
    const url = card.match(/href="(https:\/\/[a-z.]*linkedin\.com\/jobs\/view\/[^"?]+)/i)?.[1];
    if (!url) continue;
    const id = url.match(/-(\d+)(?:\?|$)/)?.[1] ?? url;
    const title = card.match(/class="[^"]*base-search-card__title[^"]*"[^>]*>([\s\S]*?)<\//)?.[1];
    const company = card.match(/class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\/h4>/)?.[1]
      ?? card.match(/class="[^"]*hidden-nested-link[^"]*"[^>]*>([\s\S]*?)<\//)?.[1];
    const location = card.match(/class="[^"]*job-search-card__location[^"]*"[^>]*>([\s\S]*?)<\//)?.[1];
    const postedAt = card.match(/datetime="([\d-]+)"/)?.[1];
    if (!title) continue;
    out.push({
      id,
      title: toPlainText(title).trim(),
      company: toPlainText(company ?? '').trim() || 'Unknown (LinkedIn)',
      location: toPlainText(location ?? '').trim(),
      url,
      postedAt,
    });
  }
  return out;
}

export const linkedinAdapter: SourceAdapter = {
  name: 'linkedin',

  async verify(_cfg: SourceConfig) {
    try {
      const html = await fetchHtml(searchUrl('software engineer', 'Hyderabad, Telangana, India', 0));
      const cards = parseCards(html);
      return cards.length > 0
        ? { ok: true, detail: `${cards.length} public listings`, sampleCount: cards.length }
        : { ok: false, detail: 'guest endpoint responded but no cards parsed -- markup likely changed' };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  },

  async fetch(cfg: SourceConfig): Promise<RawJob[]> {
    const keywords = (cfg.config['keywords'] as string[] | undefined) ?? ['software engineer'];
    const locations = (cfg.config['locations'] as string[] | undefined) ?? ['Hyderabad, Telangana, India'];
    const maxPages = Number(cfg.config['max_pages'] ?? 3);
    const out = new Map<string, RawJob>();

    for (const kw of keywords) {
      for (const loc of locations) {
        for (let page = 0; page < maxPages; page++) {
          let cards;
          try {
            cards = parseCards(await fetchHtml(searchUrl(kw, loc, page * 25)));
          } catch {
            break;   // guest endpoint rate-limits readily; back off rather than hammer
          }
          for (const c of cards) {
            out.set(c.id, {
              sourceId: c.id,
              company: c.company,
              title: c.title,
              // Guest cards carry no body. The scorer treats missing YoE as
              // "review" rather than rejecting, so these still surface -- they
              // just cannot be auto-filtered on experience.
              description: '',
              locationRaw: c.location,
              url: c.url,
              postedAt: c.postedAt,
              adapter: 'linkedin',
              applyTier: 'c',   // always a handoff. Never automated.
              companyTier: cfg.tier,
            });
          }
          if (cards.length === 0) break;
          await sleep(5000 + Math.random() * 4000);
        }
      }
    }
    return [...out.values()];
  },
};
