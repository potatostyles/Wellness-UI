import { chromium, type Browser, type BrowserContext } from 'playwright';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { paths } from '../config.js';

let browser: Browser | null = null;

export async function getBrowser(): Promise<Browser> {
  if (browser) return browser;
  browser = await chromium.launch({
    headless: process.env['HEADFUL'] !== '1',
    args: ['--disable-blink-features=AutomationControlled'],
  });
  return browser;
}

export async function closeBrowser(): Promise<void> {
  await browser?.close();
  browser = null;
}

/**
 * Per-company persistent session. Workday-style portals need an account per
 * tenant; once you've logged in once with `applybot login <company>`, the
 * cookies live here and subsequent applications reuse them.
 */
export async function contextFor(company: string): Promise<BrowserContext> {
  mkdirSync(paths.auth, { recursive: true });
  const statePath = resolve(paths.auth, `${company.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`);
  const b = await getBrowser();
  return b.newContext({
    storageState: existsSync(statePath) ? statePath : undefined,
    viewport: { width: 1440, height: 900 },
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
  });
}

export function statePathFor(company: string): string {
  mkdirSync(paths.auth, { recursive: true });
  return resolve(paths.auth, `${company.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`);
}

export function screenshotPath(jobId: string, tag: string): string {
  const dir = resolve(paths.data, 'screenshots');
  mkdirSync(dir, { recursive: true });
  return resolve(dir, `${jobId}-${tag}-${Date.now()}.png`);
}
