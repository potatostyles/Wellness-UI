# applybot

Continuous discovery and assisted application for SWE II / SWE III roles, targeted at
**Hyderabad → Bengaluru → Mumbai**, full-time only, filtered on years-of-experience
demanded and expected compensation.

Runs on your own machine as a loop: crawl → normalize → score → queue → (you approve) → submit.

---

## What this actually does, honestly

Discovery, filtering and ranking are fully automatic and are where most of the value is.
Submission varies by company, and the difference matters:

| Tier | Who | What happens |
|---|---|---|
| **A** | Greenhouse / Lever / Ashby boards (Atlassian, Databricks, Rubrik, Swiggy, Meesho, Zepto…) | Bot fills and submits the whole form. |
| **B** | Workday tenants (Amazon, Adobe, Salesforce, NVIDIA, Qualcomm, ServiceNow, Walmart) | Needs a one-time `login` per company; then the bot drives the wizard. Brittle — expect maintenance. |
| **C** | Google, Microsoft, Goldman Sachs, D. E. Shaw | Bot finds and ranks the role, then hands you the link. It does **not** submit. |

**Tier C is a deliberate limit, not a missing feature.** Those portals sit behind CAPTCHAs and
account gates, and this project does not implement CAPTCHA solving, fingerprint spoofing, or
proxy rotation. Defeating a bot check to submit an application is where personal automation
turns into something that gets your accounts banned. Discovery still covers them, so you
never miss the posting — you just click submit yourself.

### Two things that will bite you

**Volume is not your friend.** Recruiters at Amazon and Google can see how many open
requisitions you have applied to, and a burst of twenty reads as spray-and-pray. Google also
caps applications per rolling 30-day window. `rate_limits` in `policy.yaml` defaults to
**3 per company per week, 12 per day** and those caps are meant to bind. Aggressive discovery,
disciplined submission.

**The bot never invents a fact.** Years of experience, notice period, current CTC, work
authorization — all come verbatim from `config/profile.yaml`. If an application asks
something that file cannot answer truthfully, the job stops and waits for you instead of
guessing. Free-form prose answers are drafted only from explicitly declared grounding fields,
and only when you set `ANTHROPIC_API_KEY`; without it, every free-form question routes to review.

---

## Setup

```bash
npm install
npx playwright install chromium

cp config/profile.example.yaml config/profile.yaml   # fill in exactly — this goes on real applications
cp config/answers.example.yaml config/answers.yaml
cp .env.example .env
```

Put your resume at `assets/resume.pdf` (or point `documents.resume_pdf` elsewhere).
`profile.yaml`, `answers.yaml`, `.env`, `data/`, `.auth/` and your resume are all gitignored.

**Verify the sources before trusting a run.** ATS slugs and Workday tenant IDs drift, and
every entry in `config/targets.yaml` currently ships marked `verified: false` because they
could not be confirmed from the build environment:

```bash
npm run bot -- verify-sources
```

Fix or delete whatever comes back `FAIL`. A wrong board token fails loudly here and silently
returns zero jobs everywhere else.

```bash
npm run bot -- doctor        # config + profile completeness
npm test                     # filter logic against fixtures
```

## Running it

```bash
npm run bot -- discover --verbose   # one crawl
npm run bot -- queue                # what's waiting on you
npm run bot -- run --every=60       # the loop: discover + apply + review UI on :7777
```

For Workday companies, sign in once each — the session is saved and reused:

```bash
npm run bot -- login "Amazon"
```

Set `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` in `.env` and new queue items get pushed to your
phone with a link back to the review UI. This is what makes `review_all` mode livable when the
bot is running on a laptop you are not sitting at.

## The three modes

`policy.yaml → mode`:

- **`review_all`** (default, and where you should start) — discovers, ranks, and fills the real
  form in a real browser, screenshots it, then stops. Nothing is submitted. You see exactly
  what would have gone out.
- **`hybrid`** — auto-submits tier A applications that have zero unanswered questions.
  Everything else waits for you.
- **`full_auto`** — submits anything it can drive. Not recommended.

Run in `review_all` for a couple of weeks. You are checking two things: that the filter is not
dropping roles you wanted, and that the auto-filled answers read the way you would have
written them. Then flip to `hybrid`.

## Tuning the filter

Almost everything you will want to change lives in two files.

**`config/policy.yaml`** — the YoE cap (`max_years_required: 4`), the city list with a
per-city compensation gate, rate limits, and scoring weights. The city gates encode
*Hyderabad unconditional, Bengaluru and Mumbai above 50 LPA*; if you meant Bengaluru
unconditional too, set its `min_lpa` to 0.

**`config/comp-bands.yaml`** — this one deserves your attention. India has no pay-transparency
law, so roughly 90% of postings state no salary at all and "pays well" cannot be read off the
posting. Comp is therefore *inferred* from company × level × city using this table. **The
numbers in it are my estimates and they will drift.** Every comp-based filtering decision flows
through them, so a wrong number here silently costs you applications. Correct them against
levels.fyi before you trust `hybrid` mode. The review UI always labels whether a figure is
`posted` (real) or `inferred` (a guess).

When comp is entirely unknown, the default is `on_unknown: review` — the job is queued for your
judgement rather than dropped, because dropping every unpriced Indian posting would drop most
of the market.

## Layout

```
src/
  sources/     one adapter per ATS; verify() probes reachability, fetch() ingests
  normalize/   YoE extraction, level inference, city matching, comp estimation
  filter/      scoring, hard rejects, rate limiting
  answers/     answer bank + grounded free-form drafting
  apply/       Playwright: form introspection, fill planning, submission
  web/         local review UI
  pipeline/    the discover crawl
```

Adding a company is usually one entry in `config/targets.yaml`. Adding a new *kind* of job
board means a new adapter in `src/sources/` registered in its `index.ts`.

## Known gaps

- `google`, `goldman` and `deshaw` adapters are **stubs** — they report themselves as
  unimplemented in `verify-sources` rather than silently returning nothing. Each needs a
  Playwright scrape of its public listing page.
- The Workday **submission** driver reuses the generic form filler; multi-step Workday wizards
  will likely need per-tenant handling on first contact.
- No Naukri or LinkedIn adapter. Both are significant in India for discovery, but both
  aggressively block automation and LinkedIn in particular will restrict the account you are
  job-searching from. Discovery there is worth adding; auto-submit is not worth the risk.
- Confirmation detection after submit is text-matching ("thank you", "application received").
  If it does not match, the application is marked `failed` rather than `submitted` — check the
  screenshot before re-trying, since it may well have gone through.
