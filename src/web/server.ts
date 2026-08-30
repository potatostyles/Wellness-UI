import express from 'express';
import { existsSync } from 'node:fs';
import { reviewQueue, stats, updateApplication, getApplication, listApplications,
         outreachQueue, markOutreach, funnel } from '../store/db.js';
import { loadPolicy } from '../config.js';
import { applyToJob } from '../apply/index.js';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NAV = (on: string) => `<nav>
  <a href="/" class="${on === 'queue' ? 'on' : ''}">Applications</a>
  <a href="/outreach" class="${on === 'outreach' ? 'on' : ''}">Outreach</a>
  <a href="/funnel" class="${on === 'funnel' ? 'on' : ''}">Funnel</a>
</nav>`;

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
  nav { margin-bottom:1.25rem; display:flex; gap:1rem; }
  nav a { color:var(--mut); text-decoration:none; border-bottom:2px solid transparent; padding-bottom:2px; }
  nav a.on { color:var(--fg); border-color:var(--acc); }
  .msg { white-space:pre-wrap; background:var(--bg); border:1px solid var(--line);
         border-radius:8px; padding:.75rem; margin:.6rem 0; font:13px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace; }
  .who { font-weight:600; }
  .chip { font-size:.7rem; text-transform:uppercase; letter-spacing:.04em;
          border-radius:4px; padding:.1rem .4rem; border:1px solid var(--line); color:var(--mut); }
  .len { float:right; color:var(--mut); font-size:.75rem; }
  table { border-collapse:collapse; width:100%; max-width:640px; }
  th,td { text-align:left; padding:.4rem .8rem .4rem 0; border-bottom:1px solid var(--line); font-variant-numeric:tabular-nums; }
  th { color:var(--mut); font-weight:500; font-size:.8rem; }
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
      ${NAV('queue')}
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

  app.get('/outreach', (_req, res) => {
    const q = outreachQueue('drafted');
    const s = stats();

    const rows = q.map(o => {
      const named = Boolean(o['contact_name']);
      const who = named
        ? `${esc(o['contact_name'])}${o['contact_title'] ? ` — ${esc(o['contact_title'])}` : ''}`
        : `${esc(o['contact_title'] ?? 'unknown')}`;
      const body = String(o['body'] ?? '');
      const action = named ? 'Open profile ↗' : 'Search LinkedIn ↗';
      return `<div class="job">
        <div class="top">
          <div><span class="title">${esc(o['title'])}</span> <span class="co">${esc(o['company'])}</span></div>
          <div class="score">${o['score']}</div>
        </div>
        <div class="meta">
          <span class="who">${who}</span>
          <span class="chip">${esc(o['confidence'])}</span>
          <span class="chip">${esc(o['channel'])}</span>
        </div>
        <div class="msg" id="m-${esc(o['outreach_id'])}">${esc(body)}<span class="len">${body.length} chars</span></div>
        <div class="actions">
          ${o['profile_url'] ? `<a class="btn" href="${esc(o['profile_url'])}" target="_blank" rel="noopener">${action}</a>` : ''}
          <a class="btn" href="${esc(o['url'])}" target="_blank" rel="noopener">Posting ↗</a>
          <button onclick="copyMsg('${esc(o['outreach_id'])}')">Copy message</button>
          <form method="post" action="/outreach/sent/${esc(o['outreach_id'])}" style="display:inline"><button class="go">Mark sent</button></form>
          <form method="post" action="/outreach/skip/${esc(o['outreach_id'])}" style="display:inline"><button>Skip</button></form>
        </div>
      </div>`;
    }).join('');

    res.send(page(`
      ${NAV('outreach')}
      <h1>Outreach</h1>
      <div class="stats">
        ${s['outreach_drafted']} drafted · ${s['outreach_sent']} sent · ${s['outreach_replied']} replied
        &nbsp;·&nbsp; nothing here is sent automatically — you send it
      </div>
      ${rows || '<div class="empty">No drafts. Run <code>npm run bot -- outreach</code>.</div>'}
      <script>
        function copyMsg(id) {
          const el = document.getElementById('m-' + id).cloneNode(true);
          el.querySelector('.len')?.remove();
          navigator.clipboard.writeText(el.textContent.trim());
          event.target.textContent = 'Copied';
          setTimeout(() => { event.target.textContent = 'Copy message'; }, 1500);
        }
      </script>
    `));
  });

  app.post('/outreach/sent/:id', (req, res) => {
    markOutreach(String(req.params['id']), 'sent');
    res.redirect('/outreach');
  });
  app.post('/outreach/skip/:id', (req, res) => {
    markOutreach(String(req.params['id']), 'skipped');
    res.redirect('/outreach');
  });

  app.get('/funnel', (_req, res) => {
    const rows = funnel();
    const body = rows.map(r => {
      const sent = Number(r['sent'] ?? 0), replied = Number(r['replied'] ?? 0);
      const rate = sent > 0 ? `${((replied / sent) * 100).toFixed(1)}%` : '—';
      return `<tr><td>${esc(r['channel'])}</td><td>${r['n']}</td><td>${sent}</td><td>${replied}</td><td>${rate}</td></tr>`;
    }).join('');
    res.send(page(`
      ${NAV('funnel')}
      <h1>Funnel</h1>
      <div class="stats">Reply rate by channel. The only number that says whether this is working.</div>
      ${rows.length
        ? `<table><tr><th>channel</th><th>applied</th><th>sent</th><th>replied</th><th>reply rate</th></tr>${body}</table>`
        : '<div class="empty">No applications yet — nothing to measure.</div>'}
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
