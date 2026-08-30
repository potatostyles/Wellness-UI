import type { JdKeywords } from './vocab.js';

export interface Bullet {
  id: string; text: string; tags: string[]; families: string[]; strength: number;
}
export interface Role {
  company: string; title: string; location: string; start: string; end: string; bullets: Bullet[];
}
export interface Project extends Bullet { name: string; stack: string[]; when: string }

export interface Scored<T> { item: T; score: number; hits: string[] }

/**
 * Relevance beats abstract quality, but not by so much that a weak bullet with
 * one keyword outranks a strong one with none -- hence strength is additive
 * rather than a tiebreak only.
 */
function scoreBullet<T extends Bullet>(b: T, kw: JdKeywords, family: string): Scored<T> {
  const hits = b.tags.filter(t => kw.tags.includes(t));
  let score = hits.length * 3 + b.strength;
  if (b.families.includes(family)) score += 2;
  return { item: b, score, hits };
}

export interface Selection {
  roles: Array<Role & { selected: Array<Scored<Bullet>> }>;
  projects: Array<Scored<Project>>;
  /** Keywords the JD asked for that the selected content actually covers. */
  covered: string[];
  uncovered: string[];
}

/**
 * Selects and orders. It never rewrites a bullet, and never adds one -- the
 * only content that can reach a rendered resume is what is already in
 * resume.yaml, which is the single place a claim can be introduced.
 */
export function selectContent(
  resume: any,
  kw: JdKeywords,
  family: string,
): Selection {
  const perRole: number[] = resume.meta?.bullets_per_role ?? [5, 3, 2];

  const roles = (resume.experience as Role[]).map((role, i) => {
    const budget = perRole[Math.min(i, perRole.length - 1)] ?? 2;
    const scored = role.bullets
      .map(b => scoreBullet(b, kw, family))
      .sort((a, b) => b.score - a.score);
    return { ...role, selected: scored.slice(0, budget) };
  });

  const projects = (resume.projects as Project[])
    .map(p => scoreBullet(p, kw, family))
    .sort((a, b) => b.score - a.score)
    // A project with zero keyword overlap is page space better spent on work.
    .filter((p, i) => p.hits.length > 0 || i === 0)
    .slice(0, 2);

  const covered = new Set<string>();
  for (const r of roles) for (const s of r.selected) s.hits.forEach(h => covered.add(h));
  for (const p of projects) p.hits.forEach(h => covered.add(h));

  return {
    roles,
    projects,
    covered: [...covered],
    uncovered: kw.tags.filter(t => !covered.has(t)),
  };
}

export function pickSummary(resume: any, family: string): string {
  const s = resume.summary ?? {};
  return String(s[family] ?? s['default'] ?? '').trim();
}
