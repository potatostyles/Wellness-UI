import type { SourceAdapter } from '../types.js';
import { greenhouseAdapter } from './greenhouse.js';
import { leverAdapter } from './lever.js';
import { ashbyAdapter } from './ashby.js';
import { workdayAdapter } from './workday.js';
import { amazonAdapter } from './amazon.js';
import { microsoftAdapter } from './microsoft.js';
import { naukriAdapter } from './naukri.js';
import { linkedinAdapter } from './linkedin.js';
import { googleAdapter, goldmanAdapter, deshawAdapter } from './manual.js';

export const adapters: Record<string, SourceAdapter> = {
  greenhouse: greenhouseAdapter,
  lever: leverAdapter,
  ashby: ashbyAdapter,
  workday: workdayAdapter,
  amazon: amazonAdapter,
  microsoft: microsoftAdapter,
  naukri: naukriAdapter,
  linkedin: linkedinAdapter,
  google: googleAdapter,
  goldman: goldmanAdapter,
  deshaw: deshawAdapter,
};

export function getAdapter(name: string): SourceAdapter {
  const a = adapters[name];
  if (!a) throw new Error(`Unknown adapter "${name}". Known: ${Object.keys(adapters).join(', ')}`);
  return a;
}
