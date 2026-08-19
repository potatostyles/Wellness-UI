const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export class HttpError extends Error {
  constructor(public status: number, public url: string, message: string) {
    super(message);
  }
}

interface Opts {
  method?: 'GET' | 'POST';
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Polite fetch: identifies as a normal browser (many ATS APIs 403 a bare
 * fetch UA), retries transient failures, and gives up quickly on 4xx.
 */
export async function fetchJson<T = unknown>(url: string, opts: Opts = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, timeoutMs = 25_000 } = opts;
  let lastErr: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** attempt);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        signal: ac.signal,
        headers: {
          'user-agent': UA,
          accept: 'application/json, text/plain, */*',
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) {
        // 4xx means we're wrong about the endpoint; retrying won't help.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw new HttpError(res.status, url, `${res.status} ${res.statusText}`);
        }
        throw new Error(`${res.status} ${res.statusText}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      lastErr = err;
      if (err instanceof HttpError) throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
