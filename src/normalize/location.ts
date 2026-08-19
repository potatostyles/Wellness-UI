import type { Policy } from '../config.js';
import { norm } from './text.js';

const REMOTE = /\b(remote|work from home|wfh|distributed|anywhere)\b/i;
const HYBRID = /\bhybrid\b/i;

export interface LocationMatch {
  locationId: string | null;
  priority: number;      // Infinity when nothing matched
  isRemote: boolean;
  minLpa: number;        // per-city floor from policy
}

export function matchLocation(locationRaw: string, description: string, policy: Policy): LocationMatch {
  const hay = norm(`${locationRaw} ${description.slice(0, 600)}`);
  const isRemote = REMOTE.test(hay) && !HYBRID.test(locationRaw);

  const ordered = [...policy.locations].sort((a, b) => a.priority - b.priority);
  for (const loc of ordered) {
    if (loc.requires_remote && !isRemote) continue;
    // Match against the location field primarily; the description is only a
    // fallback, since a Bengaluru posting often name-drops other offices.
    const inLocField = loc.aliases.some(a => norm(locationRaw).includes(norm(a)));
    const inDesc = loc.aliases.some(a => hay.includes(norm(a)));
    if (inLocField || (inDesc && !locationRaw.trim())) {
      return { locationId: loc.id, priority: loc.priority, isRemote, minLpa: loc.min_lpa };
    }
  }

  return { locationId: null, priority: Infinity, isRemote, minLpa: policy.compensation.floor_lpa };
}
