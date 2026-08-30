import { chromium, type Browser, type BrowserContext } from 'playwright';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { paths } from '../config.js';

let browser: Browser | null = null;
let cdpBrowser: Browser | null = null;

/**
 * Two ways to get a browser.
 *
 * 1. CHROME_CDP_URL set -> attach to YOUR already-running Chrome. Every site
 *    you are logged into (Naukri, LinkedIn, company portals) is already
 *    authenticated, and traffic looks like your ordinary browsing because it
 *    is your ordinary browser. This is the mode to use for the job boards.
 *
 *    Start Chrome with remote debugging first (see `applybot chrome`):
 *      google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.applybot-chrome"
 *
 *    Use a SEPARATE --user-data-dir from your daily profile. Chrome refuses
 *    remote debugging on a profile that is already open, and it keeps this
 *    bot away from your personal tabs.
 *
 * 2. Otherwise -> a managed headless Chromium with per-company saved sessions
 *    under .auth/. Fine for Greenhouse/Lever/Ashby, which need no login.
 */
export function usingRealChrome(): boolean {
  return Boolean(process.env['CHROME_CDP_URL']);
}

export async function getBrowser(): Promise<Browser> {
  if (usingRealChrome()) {
    if (cdpBrowser?.isConnected()) return cdpBrowser;
    const url = process.env['CHROME_CDP_URL']!;
    try {
      cdpBrowser = await chromium.connectOverCDP(url);
      return cdpBrowser;
    } catch (err) {
      throw new Error(
        `Could not attach to Chrome at ${url}: ${(err as Error).message}\n` +
        `Start it with:  npm run bot -- chrome`
      );
    }
  }
  if (browser?.isConnected()) return browser;
  browser = await chromium.launch({
    headless: process.env['HEADFUL'] !== '1',
    args: ['--disable-blink-features=AutomationControlled'],
  });
  return browser;
}

export async function closeBrowser(): Promise<void> {
  // Never kill the user's own Chrome -- just detach from it.
  if (cdpBrowser) { await cdpBrowser.close().catch(() => {}); cdpBrowser = null; }
  if (browser) { await browser.close().catch(() => {}); browser = null; }
}

/**
 * A context to work in. Under CDP we reuse Chrome's existing default context
 * (that is where the logged-in cookies live), so callers must close pages
 * rather than the context.
 */
export async function contextFor(company: string): Promise<{ context: BrowserContext; ephemeral: boolean }> {
  const b = await getBrowser();

  if (usingRealChrome()) {
    const existing = b.contexts()[0];
    if (existing) return { context: existing, ephemeral: false };
    return { context: await b.newContext(), ephemeral: true };
  }

  mkdirSync(paths.auth, { recursive: true });
  const statePath = statePathFor(company);
  return {
    context: await b.newContext({
      storageState: existsSync(statePath) ? statePath : undefined,
      viewport: { width: 1440, height: 900 },
      locale: 'en-IN',
      timezoneId: 'Asia/Kolkata',
    }),
    ephemeral: true,
  };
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

/** Human-ish pacing. Job boards notice bursts; this keeps us slow and boring. */
export async function humanPause(minMs = 1200, maxMs = 3800): Promise<void> {
  await new Promise(r => setTimeout(r, minMs + Math.random() * (maxMs - minMs)));
}
