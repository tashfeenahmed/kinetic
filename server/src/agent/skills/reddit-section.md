---
name: reddit-section
description: Run the Reddit section — projects that scan subreddits for people asking for what the team offers (AI automation, agents, software, workflows…), the review queue of drafted replies (accept, reject with a reason, redraft, Open & fill, mark posted), subreddits with rules notes, Reddit accounts and scans. Use for "find Reddit threads where people need X", "what's in the Reddit queue", "reject these", "add r/n8n", "write that reply shorter".
---
# Reddit section

Kinetic never posts to Reddit. It reads subreddits in a logged-in browser (the Companion
extension), scores posts, reads the best threads, drafts a natural reply and picks who to answer.
A person posts it. Reddit no longer serves its public JSON, RSS or API to servers, so every read
happens in a paired browser: scans wait until one is online.

## Overview
`GET /api/reddit/overview` → projects (with subreddits, counts per status, `balance`: posted replies and how many offered our help), Reddit accounts,
paired/online browsers (and who each is logged in as), the latest scan, `ai_ready`, reject reasons, defaults.

## Projects (one per offer / brand)
- Create: `POST /api/reddit/projects` `{ "name": "Agency", "offers": "We build AI agents and n8n workflows for small teams" }`.
  Do not ask the user for subreddits: Kinetic plans search phrases and starting subreddits itself, searches all of Reddit on every scan,
  adds subreddits where good posts keep turning up (source "found"), retires ones with no fits, and never re-adds ones the user removed.
  Optional: `keywords`, `style`, `subreddits` (added as the user's own). Other fields:
  `lookback_days` (7), `scan_every_hours` (24), `min_score` (60), `daily_draft_cap` (5), `per_subreddit_daily_cap` (2), `active`.
- Update: `PATCH /api/reddit/projects/{id}` with any of those fields. Delete: `DELETE /api/reddit/projects/{id}`.
- Subreddits (replaces the list; ones left out are removed and remembered): `PUT /api/reddit/projects/{id}/subreddits` `{ "subreddits": [{ "subreddit": "automation", "enabled": true, "rules": "No links in comments", "promo_policy": "no_links" }] }`
  `promo_policy`: unknown | no_links | links_ok | no_promotion. `"muted": false` brings back a subreddit Kinetic muted or retired.
- Re-plan now (new searches, more subreddits, learning from accepted posts): `POST /api/reddit/projects/{id}/discover`.
- Accounts that post for the project: `PUT /api/reddit/projects/{id}/accounts` `{ "account_ids": [1, 2] }` (empty = any account).

## Scans
- Run now: `POST /api/reddit/projects/{id}/scan` (409 if one is running). Stop a scan: `POST /api/reddit/scans/{id}/stop`.
- Stop everything for a project now (judging, reading, drafting, scheduled scans): `POST /api/reddit/projects/{id}/stop`; carry on: `POST /api/reddit/projects/{id}/resume`.
- Due projects are scanned automatically every `scan_every_hours` when a browser is online.

## The review queue
`GET /api/reddit/projects/{id}/opportunities?status=new` — statuses: new (ready to review), accepted, posted, rejected,
skipped (with `skip_reason`), not_relevant, working (triage/reading/drafting), failed. Comma-separate several.
Each item has the post, `reply_to` ("post" or a comment id), `reply_to_author`, `reply_to_text`, `draft`, `score`, `reason`, `account`.
- Edit the draft or the account: `PATCH /api/reddit/opportunities/{id}` `{ "draft": "…", "account_id": 2 }`
- Accept: `POST /api/reddit/opportunities/{id}/accept`
- Reject (teaches the scorer): `POST /api/reddit/opportunities/{id}/reject` `{ "reason": "not_relevant", "note": "they want a job, not a vendor" }`
  reasons: not_relevant, already_solved, too_old, no_promotion, bad_draft, duplicate, other.
- Write it again: `POST /api/reddit/opportunities/{id}/redraft` `{ "hint": "shorter, ask what CRM they use" }`
- Open & fill: `POST /api/reddit/opportunities/{id}/fill` opens the thread in the browser of the chosen account and types the reply; the person clicks Comment.
- Mark posted: `POST /api/reddit/opportunities/{id}/posted` `{ "url": "https://www.reddit.com/r/…/comment/…" }`. Back to review: `POST /api/reddit/opportunities/{id}/reopen`.

Rules Kinetic enforces: one of your accounts per thread (across all projects), threads an account already replied in are skipped,
the same question asked twice is shown once, daily caps per project, subreddit and account.

## Activity and settings
- What the browsers are doing now and what Kinetic found and decided: `GET /api/reddit/projects/{id}/activity`.
- Settings shared by all projects: `GET /api/reddit/settings` (with the models to pick from), `PUT /api/reddit/settings` `{ "model": "anthropic/claude-sonnet-5.5", "max_attempts": 5 }`
  (`model: null` = the workspace default; `max_attempts` 1-10 = how many times a scan tries again, with new searches, when it finds nothing to review).
- A post the model passed on that deserves a reply: `POST /api/reddit/opportunities/{id}/draft-anyway` (also teaches it that posts like this are wanted).

## Accounts
Accounts are shared by all projects. If a browser hits a Reddit captcha, the extension asks the person to solve it (the overview shows `needs_you` on that device) and carries on by itself afterwards.
One Reddit account = one Chrome profile with the Companion paired and logged in to Reddit; Kinetic learns the username on the first scan.
`POST /api/reddit/accounts/check` asks every online browser which account it is logged in to. `GET /api/reddit/accounts`, `PATCH /api/reddit/accounts/{id}` `{ "daily_cap": 5, "active": true, "notes": "…" }`, `DELETE /api/reddit/accounts/{id}`.

Before accepting or filling on the user's behalf, show them the draft (ask_user). Never suggest posting from several accounts in one thread.
