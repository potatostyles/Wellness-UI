import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { paths, loadProfile } from '../config.js';
import { classifyRole } from '../normalize/roleFamily.js';
import { extractKeywords, allResumeTags, type JdKeywords } from './vocab.js';
import { selectContent, pickSummary, type Selection } from './select.js';
import { renderHtml, renderPdf, resumeOutPath } from './render.js';
import type { JobRow } from '../store/db.js';

export function loadResume(): any {
  const p = resolve(paths.config, 'resume.yaml');
  if (!existsSync(p)) throw new Error(`Missing ${p} — this is the bullet bank the tailor selects from.`);
  return parse(readFileSync(p, 'utf8'));
}

export interface TailorResult {
  pdfPath: string;
  family: string;
  keywords: JdKeywords;
  selection: Selection;
  droppedBullets: string[];
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

/**
 * Produce a resume aimed at one job. Selection only -- see select.ts.
 */
export async function tailorForJob(job: JobRow): Promise<TailorResult> {
  const resume = loadResume();
  const profile = loadProfile();

  const family = classifyRole(job.title, job.description);
  const kw = extractKeywords(job.description, allResumeTags(resume));
  const selection = selectContent(resume, kw, family);

  const identity = {
    name: `${profile['identity']?.first_name ?? ''} ${profile['identity']?.last_name ?? ''}`.trim(),
    email: profile['identity']?.email ?? '',
    phone: profile['identity']?.phone ?? '',
    linkedin: profile['identity']?.linkedin,
    github: profile['identity']?.github,
    location: [profile['identity']?.city, profile['identity']?.country].filter(Boolean).join(', '),
  };

  const html = renderHtml({
    identity,
    summary: pickSummary(resume, family),
    selection,
    skills: resume.skills ?? {},
    education: resume.education ?? [],
    certifications: resume.certifications ?? [],
  });

  const out = resumeOutPath(`${slugify(job.company)}-${slugify(job.title)}-${job.id.slice(0, 6)}`);
  await renderPdf(html, out);

  const kept = new Set(selection.roles.flatMap(r => r.selected.map(s => s.item.id)));
  const dropped = (resume.experience as any[])
    .flatMap(r => r.bullets as any[])
    .filter(b => !kept.has(b.id))
    .map(b => b.id);

  return { pdfPath: out, family, keywords: kw, selection, droppedBullets: dropped };
}

/** The generic version, for the sources that never expose a description. */
export async function tailorBase(family = 'backend'): Promise<TailorResult> {
  const resume = loadResume();
  const profile = loadProfile();
  const kw: JdKeywords = { tags: [], matched: {}, missing: [] };
  const selection = selectContent(resume, kw, family);

  const identity = {
    name: `${profile['identity']?.first_name ?? ''} ${profile['identity']?.last_name ?? ''}`.trim(),
    email: profile['identity']?.email ?? '',
    phone: profile['identity']?.phone ?? '',
    linkedin: profile['identity']?.linkedin,
    github: profile['identity']?.github,
    location: [profile['identity']?.city, profile['identity']?.country].filter(Boolean).join(', '),
  };

  const html = renderHtml({
    identity,
    summary: pickSummary(resume, family),
    selection,
    skills: resume.skills ?? {},
    education: resume.education ?? [],
    certifications: resume.certifications ?? [],
  });

  const out = resumeOutPath(`base-${family}`);
  await renderPdf(html, out);
  return { pdfPath: out, family, keywords: kw, selection, droppedBullets: [] };
}

export { extractKeywords, allResumeTags, selectContent };
