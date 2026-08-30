import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { paths } from '../config.js';

/**
 * Pull the text out of a resume PDF and draft profile fields from it.
 *
 * This is a CONVENIENCE, not a source of truth. Every field it produces is
 * emitted for you to confirm, because the whole design of this bot rests on
 * profile.yaml being exactly right -- an auto-extracted "5 years" that should
 * have said 3 is precisely the failure this project exists to avoid.
 */
export async function extractPdfText(pdfPath: string): Promise<string> {
  // pdfjs ships an ESM legacy build that runs in Node without a DOM.
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const data = new Uint8Array(readFileSync(pdfPath));
  const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise;

  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it: any) => ('str' in it ? it.str : '')).join(' '));
  }
  return pages.join('\n\n').replace(/[ \t]+/g, ' ').trim();
}

export interface ResumeDraft { text: string; guesses: Record<string, string> }

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
const PHONE = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/;
const LINKEDIN = /linkedin\.com\/in\/[\w-]+/i;
const GITHUB = /github\.com\/[\w-]+/i;

/**
 * Deliberately conservative: only fields that match unambiguously. Years of
 * experience is NOT guessed -- it is the most consequential number in the
 * config, and inferring it from date ranges is exactly the kind of
 * plausible-but-wrong that would put a false claim on a real application.
 */
export function draftProfile(text: string): ResumeDraft {
  const guesses: Record<string, string> = {};
  const g = (k: string, m: RegExpMatchArray | null) => { if (m?.[0]) guesses[k] = m[0]; };

  g('identity.email', text.match(EMAIL));
  g('identity.phone', text.match(PHONE));
  g('identity.linkedin', text.match(LINKEDIN));
  g('identity.github', text.match(GITHUB));

  const skills = ['Java', 'Python', 'TypeScript', 'JavaScript', 'Go', 'Rust', 'C++', 'Spring Boot',
    'React', 'Node.js', 'Kubernetes', 'Docker', 'AWS', 'GCP', 'Azure', 'PostgreSQL', 'MySQL',
    'MongoDB', 'Kafka', 'Redis', 'GraphQL', 'PyTorch', 'TensorFlow', 'LangChain'];
  const found = skills.filter(s => new RegExp(`\\b${s.replace(/[+.]/g, '\\$&')}\\b`, 'i').test(text));
  if (found.length) guesses['experience.primary_skills'] = found.join(', ');

  return { text, guesses };
}

export function resumePath(profile: Record<string, any> | null): string {
  return resolve(paths.root, String(profile?.['documents']?.resume_pdf ?? 'assets/resume.pdf'));
}
