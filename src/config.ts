import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

const ROOT = resolve(import.meta.dirname, '..');
export const paths = {
  root: ROOT,
  config: resolve(ROOT, 'config'),
  data: resolve(ROOT, 'data'),
  assets: resolve(ROOT, 'assets'),
  auth: resolve(ROOT, '.auth'),
};

const band = z.object({ low: z.number(), mid: z.number(), high: z.number() });

const policySchema = z.object({
  mode: z.enum(['review_all', 'hybrid', 'full_auto']),
  roles: z.object({ include: z.array(z.string()) }),
  employment: z.object({
    types: z.array(z.string()),
    reject_titles_matching: z.array(z.string()),
  }),
  level: z.object({
    target: z.array(z.string()),
    aliases: z.record(z.array(z.string())),
  }),
  experience: z.object({
    max_years_required: z.number(),
    on_missing: z.enum(['infer_from_level', 'reject', 'review']),
  }),
  locations: z.array(z.object({
    id: z.string(),
    priority: z.number(),
    min_lpa: z.number(),
    aliases: z.array(z.string()),
    requires_remote: z.boolean().optional(),
  })),
  include_global_remote: z.boolean(),
  compensation: z.object({
    currency: z.string(),
    unit: z.string(),
    floor_lpa: z.number(),
    on_unknown: z.enum(['reject', 'review']),
  }),
  rate_limits: z.object({
    per_company_per_week: z.number(),
    per_company_cooldown_days: z.number(),
    global_per_day: z.number(),
    min_seconds_between_submits: z.number(),
  }),
  scoring: z.object({
    weights: z.record(z.number()),
    min_score_to_queue: z.number(),
  }),
});

const targetsSchema = z.object({
  sources: z.array(z.object({
    company: z.string(),
    tier: z.number(),
    adapter: z.string(),
    apply_tier: z.enum(['a', 'b', 'c']),
    verified: z.boolean(),
    notes: z.string().optional(),
    config: z.record(z.unknown()).optional(),
  })).transform(sources => sources.map(s => ({ ...s, config: (s.config ?? {}) as Record<string, unknown> }))),
});

const compSchema = z.object({
  meta: z.record(z.unknown()),
  city_multipliers: z.record(z.number()),
  companies: z.record(z.record(band)),
  tier_defaults: z.record(z.record(band)),
});

export type Policy = z.infer<typeof policySchema>;
export type Targets = z.infer<typeof targetsSchema>;
export type CompBands = z.infer<typeof compSchema>;

function load<T>(file: string, schema: z.ZodType<T, z.ZodTypeDef, any>): T {
  const p = resolve(paths.config, file);
  if (!existsSync(p)) throw new Error(`Missing config: ${p}`);
  const parsed = parse(readFileSync(p, 'utf8'));
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Invalid ${file}:\n${result.error.issues.map(i => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  return result.data;
}

export const loadPolicy = () => load('policy.yaml', policySchema);
export const loadTargets = () => load('targets.yaml', targetsSchema);
export const loadCompBands = () => load('comp-bands.yaml', compSchema);

/** Profile is personal + gitignored; fail loudly with a useful message. */
export function loadProfile(): Record<string, any> {
  const p = resolve(paths.config, 'profile.yaml');
  if (!existsSync(p)) {
    throw new Error(
      'config/profile.yaml not found.\n' +
      '  cp config/profile.example.yaml config/profile.yaml  and fill it in.\n' +
      '  Every field there gets used verbatim on real applications, so be exact.'
    );
  }
  return parse(readFileSync(p, 'utf8'));
}

export function loadAnswerBank(): Record<string, any> {
  const p = resolve(paths.config, 'answers.yaml');
  if (!existsSync(p)) return parse(readFileSync(resolve(paths.config, 'answers.example.yaml'), 'utf8'));
  return parse(readFileSync(p, 'utf8'));
}
