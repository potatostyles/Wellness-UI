import { chromium } from 'playwright';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { paths } from '../config.js';
import type { Selection } from './select.js';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clean = (s: string) => esc(s.replace(/\s+/g, ' ').trim());

export interface RenderInput {
  identity: {
    name: string; email: string; phone: string;
    linkedin?: string; github?: string; location?: string;
  };
  summary: string;
  selection: Selection;
  skills: Record<string, string[]>;
  education: Array<{ degree: string; institution: string; location: string; start: string; end: string }>;
  certifications: string[];
}

/**
 * Single-column, no tables, no columns, no icons, standard section headings.
 * That is not a style preference -- multi-column and table layouts are what
 * ATS parsers most often scramble, and a resume that parses wrong is filtered
 * before a human sees it.
 */
export function renderHtml(input: RenderInput): string {
  const { identity: id, selection } = input;

  const contact = [
    id.phone, id.email, id.linkedin, id.github, id.location,
  ].filter(Boolean).map(v => clean(String(v))).join(' &nbsp;•&nbsp; ');

  const roles = selection.roles
    .filter(r => r.selected.length > 0)
    .map(r => `
      <div class="role">
        <div class="rowline">
          <span class="strong">${clean(r.title)}</span>
          <span class="dates">${clean(r.start)} – ${clean(r.end)}</span>
        </div>
        <div class="rowline sub">
          <span>${clean(r.company)}</span>
          <span>${clean(r.location)}</span>
        </div>
        <ul>${r.selected.map(s => `<li>${clean(s.item.text)}</li>`).join('')}</ul>
      </div>`).join('');

  const projects = selection.projects.length ? `
    <h2>Projects</h2>
    ${selection.projects.map(p => `
      <div class="role">
        <div class="rowline">
          <span class="strong">${clean(p.item.name)}</span>
          <span class="dates">${clean(p.item.when)}</span>
        </div>
        <div class="rowline sub"><span>${p.item.stack.map(clean).join(', ')}</span></div>
        <ul><li>${clean(p.item.text)}</li></ul>
      </div>`).join('')}` : '';

  const skills = Object.entries(input.skills)
    .filter(([, v]) => v.length)
    .map(([k, v]) => `<div class="skill"><span class="strong">${clean(k)}:</span> ${v.map(clean).join(', ')}</div>`)
    .join('');

  const education = input.education.map(e => `
    <div class="role">
      <div class="rowline">
        <span class="strong">${clean(e.degree)}</span>
        <span class="dates">${clean(e.start)} – ${clean(e.end)}</span>
      </div>
      <div class="rowline sub"><span>${clean(e.institution)}</span><span>${clean(e.location)}</span></div>
    </div>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 12mm 14mm; }
  * { box-sizing: border-box; }
  body { margin:0; font:10.5pt/1.4 "Helvetica Neue", Helvetica, Arial, sans-serif; color:#111; }
  h1 { font-size:19pt; margin:0 0 2pt; letter-spacing:.2pt; }
  .contact { font-size:9pt; color:#333; margin-bottom:9pt; }
  h2 { font-size:10pt; text-transform:uppercase; letter-spacing:.7pt;
       border-bottom:.8pt solid #222; padding-bottom:2pt; margin:11pt 0 6pt; }
  .summary { margin-bottom:2pt; }
  .role { margin-bottom:7pt; }
  .rowline { display:flex; justify-content:space-between; gap:10pt; }
  .sub { font-size:9.5pt; color:#444; font-style:italic; }
  .strong { font-weight:600; }
  .dates { font-size:9.5pt; color:#444; white-space:nowrap; }
  ul { margin:3pt 0 0; padding-left:13pt; }
  li { margin-bottom:2.5pt; }
  .skill { margin-bottom:2.5pt; }
  </style></head><body>
    <h1>${clean(id.name)}</h1>
    <div class="contact">${contact}</div>
    ${input.summary ? `<h2>Summary</h2><div class="summary">${clean(input.summary)}</div>` : ''}
    <h2>Experience</h2>
    ${roles}
    ${projects}
    <h2>Skills</h2>
    ${skills}
    ${input.certifications.length
      ? `<h2>Certifications</h2><div class="skill">${input.certifications.map(clean).join(' &nbsp;•&nbsp; ')}</div>`
      : ''}
    <h2>Education</h2>
    ${education}
  </body></html>`;
}

/** Chromium path differs between a normal install and a preseeded image. */
function executablePath(): string | undefined {
  const explicit = process.env['CHROMIUM_PATH'];
  if (explicit && existsSync(explicit)) return explicit;
  for (const p of [
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    '/opt/pw-browsers/chromium/chrome-linux/chrome',
  ]) if (existsSync(p)) return p;
  return undefined;
}

export async function renderPdf(html: string, outPath: string): Promise<string> {
  mkdirSync(resolve(outPath, '..'), { recursive: true });
  const exe = executablePath();
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: outPath, format: 'A4', printBackground: true });
    return outPath;
  } finally {
    await browser.close();
  }
}

export const resumeOutPath = (slug: string) =>
  resolve(paths.data, 'resumes', `${slug}.pdf`);
