---
name: signals-monitoring
description: Use to watch accounts for buying signals (hiring, funding, news, tech stack, website changes, website audits of local businesses, job changes, SEC/UK filings, outreach status) on a schedule, with Slack or webhook alerts when something changes.
---
# Signals and monitoring

Signal columns check a source per row; the value changes when something new happens, and that change can trigger alerts. Free sources need no key unless noted.

## Signal kinds (`config.kind`) and inputs
- `hiring` — open roles on public ATS boards. inputs: domain, companyName, keywords ("sdr, account executive"), target (careers URL)
- `news` — Google News headline. companyName, domain, keywords ("raises, acquires"), days
- `gdelt` — global news (slow, rate-limited). `hacker_news` — HN mentions.
- `funding_sec` — US Form D fundraises (needs SEC_USER_AGENT setting). companyName, days
- `sec_filings` — 8-K events (exec changes, M&A, layoffs). `gov_contracts` — US federal awards.
- `uk_filings` — Companies House (COMPANIES_HOUSE_API_KEY). companyName, target (company number)
- `tech_stack` — Wappalyzer fingerprints. domain
- `enquiry_paths` — checks one public page for enquiry options such as viewing requests, quotes and demos. Supply a domain or a target URL. The first reading sets a baseline. No forms are submitted.
- `website_visits` — existing Visitors data for the company domain or lead email. Use this only to prioritise internal research. Leave browsing history out of outreach.
- `website_change` — page hash. target (URL) or domain
- `website_audit` — free homepage + robots.txt audit for SMB/local leads. domain (or target URL). Value = one plain-English line (e.g. "Site by Pixel Studio (pixelstudio.ie); no online booking; running ads (Meta Pixel); footer still says © 2019; no meta description"). Fields (`{{Audit.agency.name}}`, `.booking`, `.ads`, `.staleCopyright`, `.https`, `.mobileViewport`, `.metaDescription`, `.localBusinessSchema`, `.aiCrawlersBlocked`, `.slow`, `.summary`) make good first lines; on refresh `.changes` lists e.g. "started Google Ads ads", "changed agency: A → B", "added booking (Fresha)".
- `github` — last push for an org. `new_subdomains` — certificate logs (≈10/hour free).
- `job_change` — person left the company (PDL or Apollo key). email/linkedinUrl/fullName + companyName/domain
- `outreach_status` — live campaign state for the row's email. email

## Quick way: signal pack (columns + schedule + alert in one call)
`POST /api/gtm/tables/{id}/signal-pack`
```json
{ "nameColumn": "Company", "domainColumn": "Company domain",
  "signals": ["hiring", "news", "funding_sec", "tech_stack"],
  "everyMinutes": 1440, "alert": "slack", "slackChannel": "#signals" }
```
→ `{ columns, queued }`. Adds one column per signal, schedules them, runs a baseline now, and adds a "Signal alert" action that fires only when a signal changes later (`alert`: slack | webhook (+ `webhookUrl`) | none). Slack needs SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN — check `GET /api/gtm/catalog` actions[].ready and tell the user if it's missing.

## Manual columns
```json
{ "name": "Hiring SDRs", "type": "signal", "config": { "kind": "hiring", "inputs": { "domain": "{{Company domain}}", "companyName": "{{Company}}", "keywords": "sdr, sales development, bdr" } } }
```
Schedule with `PATCH /api/gtm/tables/{id}` `{ "schedule": { "enabled": true, "everyMinutes": 1440, "columnIds": [<signal col ids>] } }` (minimum 5 minutes; daily is sensible).
Alert on change with an action column: `{ "name": "Alert", "type": "action", "auto_run": true, "run_if": "changed(\"Hiring SDRs\")", "config": { "kind": "slack", "text": "{{Company}}: {{_changes}}" } }` — `{{_changes}}` lists what changed.

## Reading
- `GET /api/gtm/signals?page=1&per_page=20&intent=act` returns a page of signals with observed evidence, a hypothesis and a next step. Use `research` for items needing verification and `watch` for weak or old observations. Check the original source before using a suggested opener. A tool detection alone cannot establish a migration or a buying decision.
- `GET /api/gtm/signals?limit=50` → recent changes across all tables plus outreach moments (replies, interested, bounces).
- `GET /api/gtm/tables/{id}` for current values.

Confirm with the user before turning on alerts that post to Slack/webhooks; running alert actions directly needs approval.
