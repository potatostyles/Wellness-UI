import express from 'express';
import { existsSync } from 'node:fs';
import { reviewQueue, stats, updateApplication, getApplication, listApplications } from '../store/db.js';
import { loadPolicy } from '../config.js';
import { applyToJob } from '../apply/index.js';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function page(body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>applybot</title>
<style>
  :root { color-scheme: light dark; --bg:#fff; --fg:#111; --mut:#666; --line:#e5e5e5; --card:#fafafa; --acc:#0a7; }
  @media (prefers-color-scheme: dark) { :root { --bg:#111; --fg:#eee; --mut:#999; --line:#2a2a2a; --card:#191919; } }
  * { box-sizing: border-box; }
  body { margin:0; padding:1.5rem; background:var(--bg); color:var(--fg);
         font:15px/1.5 ui-sans-serif,system-ui,-apple-system,sans-serif; }
  h1 { font-size:1.3rem; margin:0 0 .25rem; }
  .stats { color:var(--mut); font-size:.85rem; margin-bottom:1.5rem; }
  .job { border:1px solid var(--line); border-radius:10px; padding:1rem; margin-bottom:.85rem; background:var(--card); }
  .top { display:flex; justify-content:space-between; gap:1rem; align-items:baseline; flex-wrap:wrap; }
  .title { font-weight:600; }
  .co { color:var(--mut); }
  .score { font-variant-numeric:tabular-nums; color:var(--acc); font-weight:600; }
  .meta { color:var(--mut); font-size:.85rem; margin:.4rem 0; }
  .tag { display:inline-block; border:1px solid var(--line); border-radius:99px;
         padding:.1rem .55rem; margin:.15rem .25rem .15rem 0; font-size:.75rem; color:var(--mut); }
  .warn { color:#c60; }
  .actions { margin-top:.7rem; display:flex; gap:.5rem; flex-wrap:wrap; }
  button, a.btn { font:inherit; padding:.4rem .9rem; border-radius:7px; border:1px solid var(--line);
                  background:var(--bg); color:var(--fg); cursor:pointer; text-decoration:none; }
  button.go { background:var(--acc); color:#fff; border-color:var(--acc); }
  .empty { color:var(--mut); padding:2rem 0; }
</style></head><body>${body}</body></html>`;
}

export function startWeb(port: number): void {
  const app = express();
  app.use(express.urlencoded({ extended: false }));

  app.get('/', (_req, res) => {
    const s = stats();
    const policy = loadPolicy();
    const queue = reviewQueue();

    const rows = queue.map(j => {
      const review: string[] = JSON.parse(j.needs_review_for || '[]');
      const reasons: string[] = JSON.parse(j.reasons || '[]');
      const comp = j.comp_mid ? `~${j.comp_mid} LPA <span class="tag">${esc(j.comp_source)}</span>` : 'comp unknown';
      return `<div class="job">
        <div class="top">
          <div><span class="title">${esc(j.title)}</span> &nbsp;<span class="co">${esc(j.company)}</span></div>
          <div class="score">${j.score}</div>
        </div>
        <div class="meta">${esc(j.location_raw)} · ${comp} · ${esc(j.level)}${
          j.min_years !== null ? ` · asks ${j.min_years}+ yrs` : ' · YoE unstated'}</div>
        <div>${reasons.map(r => `<span class="tag">${esc(r)}</span>`).join('')}</div>
        ${review.length ? `<div class="meta warn">Needs you: ${review.map(esc).join(' · ')}</div>` : ''}
        <div class="actions">
          <a class="btn" href="${esc(j.url)}" target="_blank" rel="noopener">Posting ↗</a>
          <form method="post" action="/preview/${esc(j.app_id)}" style="display:inline"><button>Preview fill</button></form>
          <form method="post" action="/approve/${esc(j.app_id)}" style="display:inline"><button class="go">Approve &amp; submit</button></form>
          <form method="post" action="/skip/${esc(j.app_id)}" style="display:inline"><button>Skip</button></form>
        </div>
      </div>`;
    }).join('');

    res.send(page(`
      <h1>applybot — review queue</h1>
      <div class="stats">
        mode <b>${esc(policy.mode)}</b> ·
        ${s['jobs_seen']} seen · ${s['jobs_passing']} passing filter ·
        ${s['queued']} awaiting you · ${s['submitted']} submitted ·
        ${s['handoff']} manual · ${s['failed']} failed
      </div>
      ${rows || '<div class="empty">Queue is empty. Run <code>npm run bot -- discover</code>.</div>'}
    `));
  });

  app.post('/skip/:id', (req, res) => {
    updateApplication(String(req.params['id']), { status: 'skipped' });
    res.redirect('/');
  });

  app.post('/preview/:id', async (req, res) => {
    const id = String(req.params['id']);
    const out = await applyToJob(id, { dryRun: true });
    res.send(page(`<h1>Preview</h1>
      <div class="job"><div class="meta">${esc(out.detail)}</div>
      ${out.needsReview.length ? `<div class="meta warn">${out.needsReview.map(esc).join('<br>')}</div>` : ''}
      ${out.screenshot && existsSync(out.screenshot)
        ? `<img src="/shot/${encodeURIComponent(out.screenshot)}" style="max-width:100%;border:1px solid var(--line);border-radius:8px">`
        : '<div class="meta">no screenshot</div>'}
      <div class="actions"><a class="btn" href="/">← back</a></div></div>`));
  });

  app.post('/approve/:id', async (req, res) => {
    const id = String(req.params['id']);
    updateApplication(id, { status: 'approved' });
    const out = await applyToJob(id, { dryRun: false });
    res.send(page(`<h1>${esc(out.status)}</h1>
      <div class="job"><div class="meta">${esc(out.detail)}</div>
      ${out.handoffUrl ? `<div class="actions"><a class="btn" href="${esc(out.handoffUrl)}" target="_blank" rel="noopener">Open portal ↗</a></div>` : ''}
      ${out.screenshot && existsSync(out.screenshot)
        ? `<img src="/shot/${encodeURIComponent(out.screenshot)}" style="max-width:100%;border:1px solid var(--line);border-radius:8px">`
        : ''}
      <div class="actions"><a class="btn" href="/">← back</a></div></div>`));
  });

  app.get('/shot/:path', (req, res) => {
    const p = decodeURIComponent(String(req.params['path']));
    if (!p.includes('/screenshots/') || !existsSync(p)) { res.status(404).end(); return; }
    res.sendFile(p);
  });

  app.get('/applications', (_req, res) => {
    const rows = listApplications().map(a => {
      const app = getApplication(a.id);
      return `<div class="job"><div class="meta">${esc(a.status)} · ${esc(a.updated_at)} ${
        app?.last_error ? `<span class="warn">${esc(app.last_error)}</span>` : ''}</div></div>`;
    }).join('');
    res.send(page(`<h1>All applications</h1>${rows}`));
  });

  app.listen(port, () => {
    console.log(`review UI → http://localhost:${port}`);
  });
}
