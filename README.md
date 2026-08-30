# applybot

Continuous discovery and assisted application for **SWE II / SWE III, AI/ML, and full-stack**
roles, targeted at **Hyderabad → Bengaluru → Mumbai**, full-time only, filtered on the years of
experience a posting demands (cap: 4) and on compensation (floor: 35 LPA).

Runs on your own machine as a loop: crawl → normalize → score → queue → (you approve) → submit.

---

## What this actually does, honestly

Discovery, filtering and ranking are fully automatic and are where most of the value is.
Submission varies by company, and the difference matters:

| Tier | Who | What happens |
|---|---|---|
| **A** | Greenhouse / Lever / Ashby boards (Atlassian, Databricks, Rubrik, Swiggy, Meesho, Zepto…) | Bot fills and submits the whole form. |
| **B** | Workday tenants (Amazon, Adobe, Salesforce, NVIDIA, Qualcomm, ServiceNow, Walmart) | Needs a one-time `login` per company; then the bot drives the wizard. Brittle — expect maintenance. |
| **C** | Google, Microsoft, Goldman Sachs, D. E. Shaw, **Naukri, LinkedIn** | Bot finds and ranks the role, then hands you the link. It does **not** submit. |

**Tier C is a deliberate limit, not a missing feature.** Those portals sit behind CAPTCHAs and
account gates, and this project does not implement CAPTCHA solving, fingerprint spoofing, or
proxy rotation. Defeating a bot check to submit an application is where personal automation
turns into something that gets your accounts banned. Discovery still covers them, so you
never miss the posting — you just click submit yourself.

### Naukri and LinkedIn are discovery-only, deliberately

Both boards prohibit automated access in their terms. The realistic downside is not legal — it
is that **the account you are job-hunting with gets restricted**, which is a bad trade for
saving a few clicks. So the two adapters are built differently on purpose:

- **Naukri** reads listings through its own search API, slowly, and never applies. It earns its
  place because Naukri postings usually *state a salary range* — the one thing the rest of this
  pipeline has to guess at. A real number always beats an estimated band.
- **LinkedIn** uses the **public guest endpoint** only. It never authenticates, never touches
  your session or cookies, and Easy Apply automation is not implemented. Discovery costs your
  account nothing because your account is never involved.

Applying on either is a click you make yourself, from your own browser, on a posting the bot
already found and ranked for you.

### Outreach: drafted here, sent by you

Cold-applying is the weakest channel available to you. Reaching the person who owns the
requisition is the strongest. So the bot finds who that is and writes the message — and stops
there.

```bash
npm run bot -- outreach --limit=10
```

For each of your top-scoring jobs it works out who to contact, in confidence order:

1. **`confirmed`** — LinkedIn's public job page sometimes names the person who posted the role
   (the "hiring team" block). That is the best contact there is: demonstrably attached to *this*
   requisition. Read from the same logged-out page as the discovery adapter — no session, no cookies.
2. **`likely`** — a recruiter named in the body of a Naukri posting.
3. **`search_only`** — nobody named, which is the common case. You get targeted LinkedIn people
   searches instead, ordered by who is worth reaching: the engineering manager for that stack
   first, generic recruiters after. About fifteen seconds of clicking.

Then it drafts the message, in the right shape for the channel (a LinkedIn connection note is
capped at 300 characters; an InMail or email can breathe). Review them at
**http://localhost:7777/outreach** — one button copies the message, another opens the profile or
the search. Mark it sent and it enters the funnel.

**Why it does not send.** Automated messaging is what gets LinkedIn accounts restricted, and it
would be the account you are job-hunting with. It is also self-defeating: the entire value of
this channel is that a real person wrote something specific to a real requisition, and the moment
it becomes automated volume it converts like the cold applications you are trying to escape.
Drafting is the expensive part and the bot does that. Sending is ten seconds and a human should
do it.

Message quality is the whole game, so the drafter refuses the things that make outreach
invisible: no "I hope this finds you well", no "excited about this opportunity", no flattery
about the company being an innovator, no `[Name]` placeholders. It must open with something
concrete from the actual job description, connect one specific fact from your profile to it, and
end with one small ask. The same grounding rule as everywhere else applies — it may not claim
experience that is not in `profile.yaml`, because an invented project falls apart on the first
call. Without `ANTHROPIC_API_KEY` it falls back to a plain template rather than writing
something generic and confident.

### Tailored resumes

One resume cannot serve a Kafka pipeline req, an Angular portal req and a platform req. But
maintaining three by hand means all three go stale. So `config/resume.yaml` holds **every true
bullet once**, tagged, and the tailor picks the subset that fits each job.

```bash
npm run bot -- tailor <job-id>       # a resume aimed at one posting
npm run bot -- tailor --family=data  # a base variant, no specific job
```

It reads the job description, matches it against a **controlled vocabulary** of technical terms
(free-text noun extraction pulls out "opportunity" and "culture" and then lets that drive
selection), scores each bullet on keyword overlap plus intrinsic strength, and renders a PDF.
Applications submitted through the bot use the tailored version automatically, falling back to
`assets/resume.pdf` if anything fails.

**The tailor only selects, orders and trims.** It never rewrites a bullet and never adds one.
`resume.yaml` is the single place a claim can enter a resume, which means the honesty guarantee
is one file you can read top to bottom — not something you have to trust a model about. There is
deliberately no "rephrase for the JD" mode.

It also tells you what it *couldn't* cover:

```
JD keywords matched: java, spring-boot, kafka, aws, sql, scale
covered by resume:   java, spring-boot, kafka, scale
NOT covered:         aws, sql
```

That gap list is the useful output. Knowing a req wants AWS you can't back is worth more than a
quietly weaker resume — either add it to `resume.yaml` because it's true, or spend the daily
quota elsewhere.

### Measuring it

```bash
npm run bot -- funnel
```

Reply rate by channel, over applications you actually sent. This is the number that tells you
whether any of this is working — and the reason to bother marking things sent. If cold applies
sit near zero and outreach does not, that is your answer about where to spend the time.

### Two things that will bite you

**Volume is not your friend.** Recruiters at Amazon and Google can see how many open
requisitions you have applied to, and a burst of twenty reads as spray-and-pray. Google also
caps applications per rolling 30-day window. `rate_limits` in `policy.yaml` is set to
**10 per day, 3 per company per week** and those caps are meant to bind. Aggressive discovery,
disciplined submission.

On hitting 5–10 per day: that is a throughput *ceiling*, not a promise. There is a large
backlog to work through on the first few runs, but in steady state the number of genuinely new
postings matching SWE2/SWE3 + 35 LPA + Hyderabad-first is likely under 10 on many days. The bot
applies to what exists rather than padding the count — if you want the number up, the levers are
`roles.include`, the city `min_lpa` gates, and adding sources, not the rate limit.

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
npm run bot -- outreach             # find contacts + draft messages for your top jobs
npm run bot -- drafts               # print the drafts
npm run bot -- sent <id>            # mark one sent
npm run bot -- replied <id> [note]  # mark one replied
npm run bot -- funnel               # reply rates by channel
npm run bot -- run --every=60       # the loop: discover + apply + review UI on :7777
```

### Using your own Chrome

For anything that needs a login, the best option is to attach the bot to a real Chrome you are
signed into. Sessions just work, and traffic looks like your ordinary browsing because it is.

```bash
npm run bot -- chrome        # prints the exact command for your OS
```

It starts Chrome with `--remote-debugging-port=9222` on a **separate** `--user-data-dir` (Chrome
refuses remote debugging on a profile that is already open, and this keeps the bot away from your
personal tabs). Sign in once in that window, add `CHROME_CDP_URL=http://127.0.0.1:9222` to `.env`,
and the bot attaches to it from then on. It never closes your browser — only the tabs it opened.

Without that, Workday companies need a one-time login each, saved under `.auth/`:

```bash
npm run bot -- login "Amazon"
```

### Your resume

Put it at `assets/resume.pdf`, then:

```bash
npm run bot -- ingest-resume
```

It extracts the fields it can match unambiguously (email, phone, LinkedIn, GitHub, skills) for
you to paste into `profile.yaml`. It deliberately does **not** guess `total_years` — that number
drives every experience filter and would end up as a claim on a real application, so it is the
one field the tool will never infer for you.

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

**`config/policy.yaml`** — `roles.include` (which role families to chase), the YoE cap
(`max_years_required: 6` — at 4 years of experience, "5+" and "6+" requisitions are worth
contesting rather than filtering out), the city list with a per-city compensation gate, rate limits, and
scoring weights.

The floors currently read: **global 35 LPA**, which Hyderabad and remote-India inherit, with
**Bengaluru and Mumbai gated at 50** from your earlier preference. If you want Bengaluru opened
up to the same 35, that is one number.

`roles.include` contains `other` on purpose — plenty of strong postings are titled just
"Software Engineer II" with no stack signal anywhere. Drop it if the queue gets noisy.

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
  outreach/    contact discovery + message drafting
  tailor/      JD keyword extraction, bullet selection, PDF rendering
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
- The Naukri search endpoint and the LinkedIn guest-card markup are both **unverified** — they
  could not be reached from the build environment. Both `verify()` methods report honestly.
  Expect to adjust the Naukri headers/path from devtools on first contact; LinkedIn's card
  parsing is regex over HTML and will need a look when their markup shifts.
- LinkedIn guest cards carry no job description, so those postings cannot be filtered on years
  of experience. They surface for review rather than being auto-judged.
- The LinkedIn hiring-team block is present on only some postings, and the parse is regex over
  public HTML. When it misses you fall back to search hints, which is the normal path anyway.
- No email address discovery. Guessing `first.last@company.com` and verifying it at scale is
  cold-outreach spam tooling regardless of intent; if you already have someone's address, the
  `email` channel drafts for it.
- Confirmation detection after submit is text-matching ("thank you", "application received").
  If it does not match, the application is marked `failed` rather than `submitted` — check the
  screenshot before re-trying, since it may well have gone through.
