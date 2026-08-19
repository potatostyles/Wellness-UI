import { loadPolicy, loadTargets, loadCompBands } from '../config.js';
import { getAdapter } from '../sources/index.js';
import { normalizeJob } from '../normalize/index.js';
import { scoreJob } from '../filter/score.js';
import { upsertJob, createApplication, newlyQueueable, logEvent, startRun, finishRun } from '../store/db.js';

export interface DiscoverResult {
  fetched: number;
  newJobs: number;
  passed: number;
  queued: number;
  perSource: Array<{ company: string; adapter: string; count: number; error?: string }>;
  errors: string[];
}

/** One full crawl: every source -> normalize -> score -> persist -> queue. */
export async function discover(opts: { verbose?: boolean } = {}): Promise<DiscoverResult> {
  const policy = loadPolicy();
  const targets = loadTargets();
  const bands = loadCompBands();
  const runId = startRun();

  const result: DiscoverResult = { fetched: 0, newJobs: 0, passed: 0, queued: 0, perSource: [], errors: [] };

  for (const source of targets.sources) {
    try {
      const adapter = getAdapter(source.adapter);
      const raw = await adapter.fetch(source);
      result.fetched += raw.length;
      result.perSource.push({ company: source.company, adapter: source.adapter, count: raw.length });

      for (const job of raw) {
        const normalized = normalizeJob(job, policy, bands);
        const scored = scoreJob(normalized, policy);
        const isNew = upsertJob(scored);
        if (isNew) result.newJobs++;
        if (!scored.rejected) result.passed++;
        if (opts.verbose && !scored.rejected) {
          console.log(`  + [${scored.score}] ${scored.company} — ${scored.title} (${scored.locationRaw})`);
        }
      }
    } catch (err) {
      const msg = `${source.company}/${source.adapter}: ${(err as Error).message}`;
      result.errors.push(msg);
      result.perSource.push({ company: source.company, adapter: source.adapter, count: 0, error: (err as Error).message });
      logEvent('source_error', null, msg);
    }
  }

  // Anything that passed and has no application row becomes a queue entry.
  for (const job of newlyQueueable()) {
    createApplication(job.id, 'queued');
    result.queued++;
    logEvent('queued', job.id, `${job.company} — ${job.title}`);
  }

  finishRun(runId, result.newJobs, result.queued, result.errors);
  return result;
}
