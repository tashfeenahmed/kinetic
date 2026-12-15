/** Reddit section API: projects, subreddits, accounts, the review queue and scans. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';
import { auth, bool, canWrite, defineRoutes, HttpError, idParam, notFound, pageQuery, paginate, parse } from '../http.ts';
import { aiReady } from '../agent/llm.ts';
import { cancelScan, checkAccounts, onlineDevices, queueFill, queueThreadRead, startScan, stopProject } from './scan.ts';
import { discover, draftOne, maybeMute, pickAccount } from './pipeline.ts';
import { cleanSubreddit, DEFAULT_KEYWORDS, DEFAULT_OFFERS, DEFAULT_STYLE, EXAMPLE_KEYWORDS, EXAMPLE_OFFERS, loadProject, logEvent, projectJson, redditSettings, REJECT_REASONS, threadOf, type ProjectReadinessContext } from './store.ts';
import { agentModel } from '../agent/llm.ts';
import { currentDoing } from './live.ts';
import { listModels } from '../gtm/engine/agent.ts';

const conflict = (message: string) => new HttpError(409, { error: 'conflict', message });

export function redditRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const r = defineRoutes(app, 'Reddit');
  const now = () => ctx.now();

  const getProject = (ws: number, id: number) => {
    const p = loadProject(ctx, ws, id);
    if (!p) throw notFound('project');
    return p;
  };
  const getOpp = (ws: number, id: number) => {
    const o = db.get('SELECT * FROM reddit_opportunities WHERE id = ? AND workspace_id = ?', [id, ws]);
    if (!o) throw notFound('opportunity');
    return o;
  };

  const accountJson = (a: Row) => {
    const dev = a.device_id ? db.get('SELECT id, name, last_seen_at FROM companion_devices WHERE id = ?', [a.device_id]) : null;
    return {
      id: a.id as number, username: a.username as string, daily_cap: a.daily_cap, active: !!a.active, notes: a.notes as string, last_seen_at: a.last_seen_at ?? null,
      device: dev ? { id: dev.id, name: `Chrome (u/${a.username})`, online: !!dev.last_seen_at && now().getTime() - Date.parse(dev.last_seen_at) < 3 * 60_000 } : null,
      posted: db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities WHERE account_id = ? AND status = 'posted'`, [a.id])!.n,
    };
  };

  /** A queue item with what the reviewer needs: the post, who to answer and what they said, the draft. */
  const oppJson = (o: Row) => {
    const post = db.get('SELECT * FROM reddit_posts WHERE id = ?', [o.post_id])!;
    const thread = threadOf(post);
    const target = o.reply_to && o.reply_to !== 'post' ? thread?.comments.find((c) => c.commentId === o.reply_to) ?? null : null;
    const account = o.account_id ? db.get('SELECT id, username FROM reddit_accounts WHERE id = ?', [o.account_id]) : null;
    const fill = o.fill_task_id ? db.get('SELECT status, error, result FROM companion_tasks WHERE id = ?', [o.fill_task_id]) : null;
    return {
      id: o.id as number, project_id: o.project_id, status: o.status as string, score: o.score ?? null, intent: o.intent ?? null, reason: o.reason ?? null,
      skip_reason: o.skip_reason ?? null, reject_reason: o.reject_reason ?? null, reject_note: o.reject_note ?? null, error: o.error ?? null,
      draft: o.draft ?? null, angle: o.angle ?? null, offer_fit: o.offer_fit ?? null, mentions_us: !!o.mentions_us,
      reply_to: o.reply_to ?? 'post', reply_to_author: o.reply_to_author ?? post.author, reply_to_permalink: o.reply_to_permalink ?? post.permalink,
      reply_to_text: target ? target.body.slice(0, 1200) : null,
      account: account ? { id: account.id, username: account.username } : null,
      fill: fill ? { status: fill.status, error: fill.error } : null,
      posted_url: o.posted_url ?? null, drafted_at: o.drafted_at ?? null, decided_at: o.decided_at ?? null, posted_at: o.posted_at ?? null,
      post: {
        subreddit: post.subreddit, title: post.title, body: String(post.body || '').slice(0, 1500), author: post.author, permalink: post.permalink,
        posted_at: post.posted_at, comments: post.comment_count, score: post.score,
      },
    };
  };

  const wsReadiness = (ws: number) => {
    const ai = !!ctx.gtm && aiReady(ctx.gtm.settings);
    const pairedBrowsers = db.get<{ n: number }>('SELECT COUNT(*) n FROM companion_devices WHERE workspace_id = ?', [ws])!.n;
    const onlineBrowsers = onlineDevices(ctx, ws, now()).length;
    const runningScan = db.get<{ id: number }>(`SELECT id FROM reddit_scans WHERE workspace_id = ? AND status = 'running' ORDER BY id DESC LIMIT 1`, [ws]);
    return { aiReady: ai, pairedBrowsers, onlineBrowsers, workspaceRunningScanId: runningScan?.id ?? null };
  };
  const projectWithReadiness = (ws: number, p: Row, base?: Omit<ProjectReadinessContext, 'doing'>) => {
    const rc = base ?? wsReadiness(ws);
    return projectJson(ctx, p, { ...rc, doing: currentDoing(p.id as number) });
  };

  // ---- overview ----
  r.get('/api/reddit/overview', 'Reddit section: projects, accounts, browsers that can read Reddit, the running scan and whether AI is set up', (req) => {
    const a = auth(req);
    const base = wsReadiness(a.workspaceId);
    const projects = db.all('SELECT * FROM reddit_projects WHERE workspace_id = ? ORDER BY id', [a.workspaceId]).map((p) => projectWithReadiness(a.workspaceId, p, base));
    const accounts = db.all('SELECT * FROM reddit_accounts WHERE workspace_id = ? ORDER BY username', [a.workspaceId]).map(accountJson);
    const online = onlineDevices(ctx, a.workspaceId, now()).map((d) => ({ id: d.id, name: d.name, reddit_user: (() => { try { return JSON.parse(d.identities || '{}').reddit ?? null; } catch { return null; } })() }));
    const J = (v: unknown, dflt: any) => { try { return v ? JSON.parse(String(v)) : dflt; } catch { return dflt; } };
    // Every paired browser (= Chrome profile): who it is logged in to Reddit as, and whether it needs the person.
    const devices = db.all('SELECT * FROM companion_devices WHERE workspace_id = ? ORDER BY id', [a.workspaceId]).map((d) => {
      const ids = J(d.identities, {});
      const att = J(d.attention, null);
      const pause = J(d.site_pauses, {}).reddit;
      return {
        // "Chrome on macOS" says nothing when every browser is one; the Reddit account does.
        id: d.id as number, name: ids.reddit ? `Chrome (u/${ids.reddit})` : d.name as string, online: !!d.last_seen_at && now().getTime() - Date.parse(d.last_seen_at) < 3 * 60_000, last_seen_at: d.last_seen_at ?? null,
        reddit_user: ids.reddit ?? null, checked: !!ids.reddit_checked_at,
        needs_you: att && (att.site === 'reddit') ? { message: att.message as string, since: att.since as string } : null,
        reddit_paused_until: pause && Date.parse(pause) > now().getTime() ? pause : null,
      };
    });
    const scan = db.get(`SELECT * FROM reddit_scans WHERE workspace_id = ? ORDER BY id DESC LIMIT 1`, [a.workspaceId]);
    const paired = base.pairedBrowsers;
    return {
      data: {
        projects, accounts, browsers: { paired, online }, devices,
        scan: scan ? { id: scan.id, status: scan.status, subreddits: JSON.parse(scan.subreddits || '[]'), posts_seen: scan.posts_seen, posts_new: scan.posts_new, error: scan.error, started_at: scan.started_at, finished_at: scan.finished_at } : null,
        ai_ready: base.aiReady, reject_reasons: REJECT_REASONS,
        defaults: { offers: DEFAULT_OFFERS, style: DEFAULT_STYLE, keywords: DEFAULT_KEYWORDS },
        examples: { offers: EXAMPLE_OFFERS, keywords: EXAMPLE_KEYWORDS },
      },
    };
  });

  // ---- projects ----
  const subredditInput = z.object({
    subreddit: z.string().min(1).max(60), enabled: bool.default(true), rules: z.string().max(4000).default(''),
    promo_policy: z.enum(['unknown', 'no_links', 'links_ok', 'no_promotion']).default('unknown'), muted: bool.optional(),
  });
  const projectFields = {
    name: z.string().min(1).max(80),
    offers: z.string().max(4000),
    keywords: z.array(z.string().min(1).max(80)).max(80),
    style: z.string().max(6000),
    lookback_days: z.coerce.number().int().min(1).max(30),
    scan_every_hours: z.coerce.number().int().min(1).max(72),
    min_score: z.coerce.number().int().min(0).max(100),
    daily_draft_cap: z.coerce.number().int().min(1).max(100),
    per_subreddit_daily_cap: z.coerce.number().int().min(1).max(50),
    active: bool,
    auto_scan: bool,
  };
  const createBody = z.object({ ...projectFields, subreddits: z.array(z.string().min(1).max(60)).max(100).default([]) }).partial().required({ name: true });
  r.post('/api/reddit/projects', 'Create a Reddit project from what it offers. Kinetic plans the searches and finds the subreddits itself; subreddits given here are added as yours', (req) => {
    const a = canWrite(req);
    const b = parse(createBody, req.body);
    const id = db.tx(() => {
      const pid = db.insert('reddit_projects', {
        workspace_id: a.workspaceId, name: b.name, offers: b.offers ?? DEFAULT_OFFERS, keywords: JSON.stringify(b.keywords ?? DEFAULT_KEYWORDS), style: b.style ?? DEFAULT_STYLE,
        ...(b.lookback_days ? { lookback_days: b.lookback_days } : {}), ...(b.scan_every_hours ? { scan_every_hours: b.scan_every_hours } : {}),
        ...(b.min_score !== undefined ? { min_score: b.min_score } : {}), ...(b.daily_draft_cap ? { daily_draft_cap: b.daily_draft_cap } : {}),
        ...(b.per_subreddit_daily_cap ? { per_subreddit_daily_cap: b.per_subreddit_daily_cap } : {}), active: b.active === false ? 0 : 1,
        auto_scan: b.auto_scan === false ? 0 : 1,
      });
      for (const s of new Set((b.subreddits ?? []).map(cleanSubreddit).filter(Boolean))) db.run(`INSERT OR IGNORE INTO reddit_project_subreddits (project_id, subreddit, source, added_at) VALUES (?, ?, 'you', ?)`, [pid, s, now().toISOString()]);
      return pid;
    });
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, id)) };
  }, { body: createBody });

  const patchBody = z.object(projectFields).partial();
  r.patch('/api/reddit/projects/:id', 'Update a Reddit project', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    const b = parse(patchBody, req.body);
    const data: Row = { ...b, updated_at: now().toISOString() };
    if (b.keywords) data.keywords = JSON.stringify(b.keywords);
    if (b.active !== undefined) data.active = b.active ? 1 : 0;
    if (b.auto_scan !== undefined) data.auto_scan = b.auto_scan ? 1 : 0;
    db.update('reddit_projects', p.id, data);
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)) };
  }, { body: patchBody });

  r.delete('/api/reddit/projects/:id', 'Delete a Reddit project and its queue', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    db.run('DELETE FROM reddit_projects WHERE id = ?', [p.id]);
    return { data: { success: true } };
  });

  const subsBody = z.object({ subreddits: z.array(subredditInput).max(100) });
  r.put('/api/reddit/projects/:id/subreddits', 'Set a project\'s subreddits (rules notes, link/promotion policy, on/off; muted=false brings back a muted or retired one). Ones left out are removed and never re-added by discovery', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    const b = parse(subsBody, req.body);
    const iso = now().toISOString();
    db.tx(() => {
      const keep = new Set<string>();
      for (const s of b.subreddits) {
        const name = cleanSubreddit(s.subreddit);
        if (!name || keep.has(name.toLowerCase())) continue;
        keep.add(name.toLowerCase());
        db.run(`INSERT INTO reddit_project_subreddits (project_id, subreddit, enabled, rules, promo_policy, source, added_at) VALUES (?, ?, ?, ?, ?, 'you', ?)
          ON CONFLICT(project_id, subreddit) DO UPDATE SET enabled = excluded.enabled, rules = excluded.rules, promo_policy = excluded.promo_policy,
            source = CASE WHEN reddit_project_subreddits.removed = 1 THEN 'you' ELSE reddit_project_subreddits.source END, removed = 0`,
        [p.id, name, s.enabled ? 1 : 0, s.rules, s.promo_policy, iso]);
        if (s.muted === false) db.run('UPDATE reddit_project_subreddits SET muted_reason = NULL WHERE project_id = ? AND subreddit = ?', [p.id, name]);
      }
      for (const row of db.all('SELECT subreddit FROM reddit_project_subreddits WHERE project_id = ? AND removed = 0', [p.id])) {
        if (!keep.has(String(row.subreddit).toLowerCase())) db.run('UPDATE reddit_project_subreddits SET removed = 1, enabled = 0 WHERE project_id = ? AND subreddit = ?', [p.id, row.subreddit]);
      }
    });
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)) };
  }, { body: subsBody });

  r.post('/api/reddit/projects/:id/discover', 'Re-plan where to look now: new searches across Reddit and more subreddits, learning from what was accepted', async (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    if (!String(p.offers ?? '').trim()) throw new HttpError(422, { error: 'validation_error', message: 'Describe what you offer in Offer & style before planning searches and subreddits.' });
    if (!ctx.gtm || !aiReady(ctx.gtm.settings)) throw new HttpError(422, { error: 'validation_error', message: 'Set OPENROUTER_API_KEY on the Integrations page so Kinetic can plan where to look.' });
    try { await discover(ctx, p, now(), true); } catch (e: any) { throw new HttpError(422, { error: 'discovery_failed', message: e.message }); }
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)) };
  });

  const accountsBody = z.object({ account_ids: z.array(z.coerce.number().int().positive()).max(50) });
  r.put('/api/reddit/projects/:id/accounts', 'Choose which Reddit accounts post for a project (none chosen = any account)', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    const b = parse(accountsBody, req.body);
    db.tx(() => {
      db.run('DELETE FROM reddit_project_accounts WHERE project_id = ?', [p.id]);
      for (const id of b.account_ids) {
        if (db.get('SELECT id FROM reddit_accounts WHERE id = ? AND workspace_id = ?', [id, a.workspaceId])) db.run('INSERT OR IGNORE INTO reddit_project_accounts (project_id, account_id) VALUES (?, ?)', [p.id, id]);
      }
    });
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)) };
  }, { body: accountsBody });

  // ---- scans ----
  r.post('/api/reddit/projects/:id/scan', 'Scan a project now: its subreddits and its searches across Reddit (runs in a browser with the Companion extension)', async (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    if (!p.active) throw new HttpError(422, { error: 'validation_error', message: 'This project is paused. Resume it before scanning.' });
    if (db.get(`SELECT id FROM reddit_scans WHERE workspace_id = ? AND status = 'running'`, [a.workspaceId])) throw conflict('A scan is already running.');
    db.update('reddit_projects', p.id, { empty_attempts: 0 });
    const hasOffer = String(p.offers ?? '').trim().length > 0;
    const ai = !!ctx.gtm && aiReady(ctx.gtm.settings);
    // A brand-new project with an explicit offer plans where to look first when AI is configured.
    if (!p.discovered_at && hasOffer && ai) await discover(ctx, p, now()).catch(() => {});
    const id = startScan(ctx, a.workspaceId, now(), [p.id]);
    if (!id) {
      const msg = !hasOffer
        ? 'Add what you offer in Offer & style (or add subreddits) before scanning.'
        : !ai
          ? 'Set up AI on the Integrations page to plan searches automatically, or add subreddits manually in the Subreddits tab.'
          : 'No enabled subreddits or search terms to scan yet. Add subreddits or run discovery first.';
      throw new HttpError(422, { error: 'validation_error', message: msg });
    }
    return { data: { scan_id: id, browsers_online: onlineDevices(ctx, a.workspaceId, now()).length } };
  });

  r.post('/api/reddit/projects/:id/stop', 'Stop a project now: nothing new is judged, drafted or scanned, and its queued thread reads are cancelled (Resume carries on)', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    const r2 = stopProject(ctx, p.id, now());
    return { data: { ...projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)), ...r2 } };
  });

  r.post('/api/reddit/projects/:id/resume', 'Resume a stopped project: judging, reading and drafting carry on, and scheduled scans start again', (req) => {
    const a = canWrite(req);
    const p = getProject(a.workspaceId, idParam(req));
    db.update('reddit_projects', p.id, { active: 1, updated_at: now().toISOString() });
    logEvent(ctx, a.workspaceId, p.id, 'scan', 'Resumed. Carrying on where it left off.');
    return { data: projectWithReadiness(a.workspaceId, getProject(a.workspaceId, p.id)) };
  });

  r.post('/api/reddit/scans/:id/stop', 'Stop a running Reddit scan', (req) => {
    const a = canWrite(req);
    const scan = db.get('SELECT * FROM reddit_scans WHERE id = ? AND workspace_id = ?', [idParam(req), a.workspaceId]);
    if (!scan) throw notFound('scan');
    cancelScan(ctx, scan.id, now());
    return { data: { success: true } };
  });

  // ---- the queue ----
  const listQ = pageQuery.extend({ status: z.string().default('new') });
  r.get('/api/reddit/projects/:id/opportunities', 'A project\'s review queue. status: new | accepted | posted | rejected | skipped | not_relevant | working (triage/reading/drafting) | failed, comma-separated', (req) => {
    const a = auth(req);
    const p = getProject(a.workspaceId, idParam(req));
    const q = parse(listQ, req.query);
    const statuses = q.status.split(',').flatMap((s) => (s === 'working' ? ['triage', 'reading', 'drafting'] : [s.trim()])).filter(Boolean);
    const order = statuses.some((s) => ['posted', 'rejected', 'accepted'].includes(s)) ? 'COALESCE(o.decided_at, o.updated_at) DESC' : 'o.score DESC, o.id DESC';
    return paginate(ctx, `SELECT o.* FROM reddit_opportunities o WHERE o.project_id = ? AND o.status IN (${statuses.map(() => '?').join(',')}) ORDER BY ${order}`,
      [p.id, ...statuses], q, oppJson);
  }, { query: listQ });

  const editBody = z.object({ draft: z.string().min(1).max(10_000).optional(), account_id: z.coerce.number().int().positive().nullable().optional() });
  r.patch('/api/reddit/opportunities/:id', 'Edit a draft or choose the account that will post it', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    const b = parse(editBody, req.body);
    const data: Row = { updated_at: now().toISOString() };
    if (b.draft !== undefined) data.draft = b.draft;
    if (b.account_id !== undefined) {
      if (b.account_id && !db.get('SELECT id FROM reddit_accounts WHERE id = ? AND workspace_id = ?', [b.account_id, a.workspaceId])) throw notFound('account');
      data.account_id = b.account_id;
    }
    db.update('reddit_opportunities', o.id, data);
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  }, { body: editBody });

  /** Never two of our accounts in one thread: refuse when another project already took it. */
  const guardThread = (o: Row) => {
    const other = db.get(`SELECT p.name FROM reddit_opportunities x JOIN reddit_projects p ON p.id = x.project_id WHERE x.post_id = ? AND x.id != ? AND x.status IN ('accepted','posted')`, [o.post_id, o.id]);
    if (other) throw conflict(`Project "${other.name}" is already replying in this thread. Only one of your accounts should reply in a thread.`);
  };

  r.post('/api/reddit/opportunities/:id/accept', 'Accept a draft (picks the account to post from if none is set)', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    if (!o.draft) throw new HttpError(422, { error: 'validation_error', message: 'There is no draft to accept yet.' });
    guardThread(o);
    const p = getProject(a.workspaceId, o.project_id);
    const post = db.get('SELECT subreddit FROM reddit_posts WHERE id = ?', [o.post_id])!;
    const account = o.account_id ? null : pickAccount(ctx, p, post.subreddit, now());
    const iso = now().toISOString();
    db.tx(() => {
      db.update('reddit_opportunities', o.id, { status: 'accepted', decided_at: iso, updated_at: iso, ...(account ? { account_id: account.id } : {}) });
      db.run(`UPDATE reddit_opportunities SET status = 'skipped', skip_reason = ?, updated_at = ? WHERE post_id = ? AND id != ? AND status IN ('triage','reading','drafting','new')`,
        [`Project "${p.name}" is replying in this thread`, iso, o.post_id, o.id]);
    });
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  });

  const rejectBody = z.object({ reason: z.enum(Object.keys(REJECT_REASONS) as [string, ...string[]]), note: z.string().max(500).default('') });
  r.post('/api/reddit/opportunities/:id/reject', 'Reject an item with a reason (teaches the scorer; a subreddit rejected again and again is muted)', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    const b = parse(rejectBody, req.body);
    const iso = now().toISOString();
    db.update('reddit_opportunities', o.id, { status: 'rejected', reject_reason: b.reason, reject_note: b.note || null, decided_at: iso, updated_at: iso });
    const post = db.get('SELECT subreddit FROM reddit_posts WHERE id = ?', [o.post_id])!;
    if (b.reason === 'no_promotion') db.run(`UPDATE reddit_project_subreddits SET promo_policy = 'no_promotion' WHERE project_id = ? AND subreddit = ? AND promo_policy = 'unknown'`, [o.project_id, post.subreddit]);
    maybeMute(ctx, o.project_id, post.subreddit);
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  }, { body: rejectBody });

  const postedBody = z.object({ url: z.string().url().max(500).optional() });
  r.post('/api/reddit/opportunities/:id/posted', 'Mark a reply as posted (optionally with the link to your comment)', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    guardThread(o);
    const b = parse(postedBody, req.body ?? {});
    const iso = now().toISOString();
    db.update('reddit_opportunities', o.id, { status: 'posted', posted_url: b.url ?? o.posted_url ?? null, posted_at: iso, decided_at: o.decided_at ?? iso, updated_at: iso });
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  }, { body: postedBody });

  r.post('/api/reddit/opportunities/:id/reopen', 'Move a rejected, skipped or accepted item back to the review queue', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    db.update('reddit_opportunities', o.id, { status: o.draft ? 'new' : 'reading', reject_reason: null, reject_note: null, skip_reason: null, decided_at: null, updated_at: now().toISOString() });
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  });

  r.post('/api/reddit/opportunities/:id/draft-anyway', 'Ask for a reply to a post the model judged a poor fit (also teaches it that posts like this are wanted)', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    const post = db.get('SELECT * FROM reddit_posts WHERE id = ?', [o.post_id])!;
    const iso = now().toISOString();
    db.update('reddit_opportunities', o.id, { forced: 1, status: post.thread ? 'drafting' : 'reading', skip_reason: null, reject_reason: null, reject_note: null, error: null, decided_at: null, updated_at: iso });
    if (!post.thread) queueThreadRead(ctx, post, now());
    logEvent(ctx, a.workspaceId, o.project_id, 'draft', `You asked for a reply to "${String(post.title).slice(0, 80)}". Writing it.`);
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  });

  const redraftBody = z.object({ hint: z.string().max(1000).default('') });
  r.post('/api/reddit/opportunities/:id/redraft', 'Write the reply again, optionally with an instruction ("shorter", "ask about their stack first")', async (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    const b = parse(redraftBody, req.body ?? {});
    if (!ctx.gtm || !aiReady(ctx.gtm.settings)) throw new HttpError(422, { error: 'validation_error', message: 'Set OPENROUTER_API_KEY on the Integrations page to draft replies.' });
    const p = getProject(a.workspaceId, o.project_id);
    try {
      await draftOne(ctx, p, o.id, now(), b.hint || 'Write a different version.');
    } catch (e: any) {
      throw new HttpError(422, { error: 'draft_failed', message: e.message });
    }
    const after = getOpp(a.workspaceId, o.id);
    // A redraft keeps the item in the queue even if the model now doubts it; the person decides.
    if (after.status === 'not_relevant' && after.draft) db.update('reddit_opportunities', o.id, { status: 'new' });
    return { data: oppJson(getOpp(a.workspaceId, o.id)) };
  }, { body: redraftBody });

  r.post('/api/reddit/opportunities/:id/fill', 'Open & fill: the Companion opens the thread in the browser of the chosen account and types the reply. A person clicks Post', (req) => {
    const a = canWrite(req);
    const o = getOpp(a.workspaceId, idParam(req));
    if (!o.draft) throw new HttpError(422, { error: 'validation_error', message: 'There is no draft yet.' });
    guardThread(o);
    if (!['new', 'accepted'].includes(o.status)) throw conflict(`This item is ${o.status}.`);
    const p = getProject(a.workspaceId, o.project_id);
    const post = db.get('SELECT * FROM reddit_posts WHERE id = ?', [o.post_id])!;
    const account = o.account_id ? db.get('SELECT * FROM reddit_accounts WHERE id = ?', [o.account_id]) : pickAccount(ctx, p, post.subreddit, now());
    if (!account) throw new HttpError(422, { error: 'validation_error', message: 'No Reddit account yet. Log in to Reddit in a browser with the Kinetic Companion, then run a scan so Kinetic sees the account.' });
    if (!account.device_id) throw new HttpError(422, { error: 'validation_error', message: `u/${account.username} is not logged in to any paired browser.` });
    const iso = now().toISOString();
    if (o.fill_task_id) db.run(`UPDATE companion_tasks SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'pending'`, [iso, o.fill_task_id]);
    const opp = { ...o, account_id: account.id };
    const taskId = queueFill(ctx, opp, account, o.reply_to_permalink || post.permalink, now());
    db.update('reddit_opportunities', o.id, { status: 'accepted', account_id: account.id, fill_task_id: taskId, decided_at: o.decided_at ?? iso, updated_at: iso, error: null });
    const dev = db.get('SELECT name, last_seen_at FROM companion_devices WHERE id = ?', [account.device_id]);
    const online = !!dev?.last_seen_at && now().getTime() - Date.parse(dev.last_seen_at) < 3 * 60_000;
    return { data: { ...oppJson(getOpp(a.workspaceId, o.id)), browser: `Chrome (u/${account.username})`, browser_online: online } };
  });

  // ---- activity ----
  /** What a Reddit task is doing, in words. */
  const doing = (t: Row) => {
    const params = JSON.parse(t.params || '{}');
    const target = JSON.parse(t.target || '{}');
    switch (t.kind) {
      case 'reddit.search_posts': return `Searching Reddit for "${params.query}"`;
      case 'reddit.scan_subreddit': return `Reading new posts in r/${params.subreddit}`;
      case 'reddit.read_thread': {
        const post = db.get('SELECT title FROM reddit_posts WHERE id = ?', [params.postRowId]);
        return `Reading the thread "${String(post?.title ?? target.url ?? '').slice(0, 70)}"`;
      }
      case 'reddit.whoami': return 'Checking which Reddit account is logged in';
      case 'reddit.fill_reply': return 'Filling a reply for you to post';
      default: return t.kind;
    }
  };
  r.get('/api/reddit/projects/:id/activity', 'What the browsers are doing right now for Reddit, and recent activity of a project', (req) => {
    const a = auth(req);
    const p = getProject(a.workspaceId, idParam(req));
    const leased = db.all(`SELECT t.*, d.name AS device_name, d.identities FROM companion_tasks t JOIN companion_devices d ON d.id = t.device_id
      WHERE t.workspace_id = ? AND t.status = 'leased' AND t.kind LIKE 'reddit.%' ORDER BY t.id`, [a.workspaceId]);
    const onlineIds = new Set(onlineDevices(ctx, a.workspaceId, now()).map((d) => d.id as number));
    const label = (t: Row) => { const who = (() => { try { return JSON.parse(t.identities || '{}').reddit; } catch { return null; } })(); return who ? `Chrome (u/${who})` : t.device_name as string; };
    // Only browsers that are online are "doing" something; a task held by one that went away waits for it.
    const now_ = leased.filter((t) => onlineIds.has(t.device_id)).map((t) => ({ browser: label(t), doing: doing(t), since: t.updated_at }));
    const stalled = leased.filter((t) => !onlineIds.has(t.device_id));
    const queued = db.get<{ n: number }>(`SELECT COUNT(*) n FROM companion_tasks WHERE workspace_id = ? AND status = 'pending' AND kind IN ('reddit.scan_subreddit','reddit.search_posts','reddit.read_thread')`, [a.workspaceId])!.n;
    const events = db.all(`SELECT kind, message, at FROM reddit_events WHERE workspace_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY id DESC LIMIT 40`, [a.workspaceId, p.id]);
    // Kinetic's own step (judging, writing, planning) next to the browsers'.
    const mine = currentDoing(p.id);
    if (mine) now_.unshift({ browser: '', doing: mine.what, since: mine.since });
    const waiting = waitingReasons(p);
    for (const t of stalled) waiting.unshift(`${label(t)} went offline while ${doing(t).replace(/^./, (c: string) => c.toLowerCase())}. It carries on when Chrome is back (or another browser takes it over within 20 minutes).`);
    return { data: { now: now_, queued, waiting, events } };
  });

  /** Everything that is waiting, and why, in plain words. */
  const waitingReasons = (p: Row): string[] => {
    const out: string[] = [];
    if (!p.active) return ['Stopped. Nothing new is read, judged or written until you click Resume.'];
    const count = (where: string, params: unknown[] = []) => db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id WHERE o.project_id = ? AND ${where}`, [p.id, ...params])!.n;
    const ai = !!ctx.gtm && aiReady(ctx.gtm.settings);
    const online = onlineDevices(ctx, a_ws(p), now()).length;
    if (!p.last_scan_at && !db.get(`SELECT id FROM reddit_scans WHERE workspace_id = ? AND status = 'running'`, [p.workspace_id])) {
      const hasOffer = String(p.offers ?? '').trim().length > 0;
      const hasSubs = !!db.get('SELECT 1 FROM reddit_project_subreddits WHERE project_id = ? AND enabled = 1 AND removed = 0 AND muted_reason IS NULL LIMIT 1', [p.id]);
      if (!ai && !online) out.push('Waiting for AI (Integrations) and a paired browser with the Companion before the first scan can run.');
      else if (!ai) out.push('Waiting for AI to be set up on the Integrations page before planning searches and judging posts.');
      else if (!hasOffer && !hasSubs) out.push('Add what you offer in Offer & style (or add subreddits) before starting the first scan.');
      else if (!p.auto_scan) out.push('Not scanned yet. Click Scan now to start (automatic scans are off in Offer & style).');
      else if (!p.discovered_at) out.push('Planning searches and subreddits. The first scan starts on its own after that.');
      else out.push(online ? 'The first scan starts on its own in a minute.' : 'The first scan starts on its own when a browser with the Companion is online.');
    }
    const triage = count(`o.status = 'triage'`);
    if (triage) out.push(ai ? `${triage} new post${triage === 1 ? '' : 's'} waiting to be judged` : `${triage} new posts wait because AI is not set up (Integrations page)`);
    const openRead = `EXISTS (SELECT 1 FROM companion_tasks t WHERE t.kind = 'reddit.read_thread' AND t.status IN ('pending','leased') AND json_extract(t.params, '$.postRowId') = o.post_id)`;
    const queuedReads = count(`o.status = 'reading' AND ${openRead}`);
    if (queuedReads) out.push(online ? `${queuedReads} thread${queuedReads === 1 ? '' : 's'} queued for your browser to open` : `${queuedReads} thread${queuedReads === 1 ? '' : 's'} wait for a browser with the Companion to come online`);
    const parked = count(`o.status = 'reading' AND NOT ${openRead}`);
    if (parked) {
      const today = new Date(Date.UTC(now().getUTCFullYear(), now().getUTCMonth(), now().getUTCDate())).toISOString();
      const drafted = count(`o.drafted_at >= ? AND o.status IN ('new','accepted','posted','rejected')`, [today]);
      out.push(drafted >= Number(p.daily_draft_cap)
        ? `${parked} good post${parked === 1 ? '' : 's'} wait for tomorrow: today's limit of ${p.daily_draft_cap} drafts is used (change it in Offer & style)`
        : `${parked} good post${parked === 1 ? '' : 's'} wait their turn (at most ${p.per_subreddit_daily_cap} drafts per subreddit a day, ${p.daily_draft_cap} in all)`);
    }
    const drafting = count(`o.status = 'drafting'`);
    if (drafting) out.push(`${drafting} thread${drafting === 1 ? '' : 's'} read, replies being written`);
    if (!online && (triage || queuedReads || parked)) out.push('No browser with the Companion is online right now');
    return out;
  };
  const a_ws = (p: Row) => p.workspace_id as number;

  // ---- settings ----
  const settingsJson = (ws: number) => ({ ...redditSettings(ctx, ws), default_model: ctx.gtm ? agentModel(ctx.gtm.settings) : null });
  r.get('/api/reddit/settings', 'Reddit settings: the model that judges posts and writes replies, and how many times a scan tries again when it finds nothing; plus the models to choose from', async (req) => {
    const a = auth(req);
    return { data: { ...settingsJson(a.workspaceId), models: ctx.gtm ? await listModels(ctx.gtm.settings) : [] } };
  });
  const settingsBody = z.object({ model: z.string().max(200).nullable().optional(), max_attempts: z.coerce.number().int().min(1).max(10).optional() });
  r.put('/api/reddit/settings', 'Set the Reddit model (null = the workspace default) and how many tries a scan makes when it finds nothing to review (1-10)', (req) => {
    const a = canWrite(req);
    const b = parse(settingsBody, req.body);
    const cur = redditSettings(ctx, a.workspaceId);
    db.run(`INSERT INTO reddit_settings (workspace_id, model, max_attempts) VALUES (?, ?, ?) ON CONFLICT(workspace_id) DO UPDATE SET model = excluded.model, max_attempts = excluded.max_attempts`,
      [a.workspaceId, b.model === undefined ? cur.model : (b.model || null), b.max_attempts ?? cur.max_attempts]);
    return { data: settingsJson(a.workspaceId) };
  }, { body: settingsBody });

  // ---- accounts ----
  r.post('/api/reddit/accounts/check', 'Ask every online paired browser which Reddit account it is logged in to (runs in its background tab)', (req) => {
    const a = canWrite(req);
    return { data: { checking: checkAccounts(ctx, a.workspaceId, now(), true) } };
  });

  r.get('/api/reddit/accounts', 'Reddit accounts seen in paired browsers (one Chrome profile per account)', (req) => {
    const a = auth(req);
    return { data: db.all('SELECT * FROM reddit_accounts WHERE workspace_id = ? ORDER BY username', [a.workspaceId]).map(accountJson) };
  });

  const accountBody = z.object({ daily_cap: z.coerce.number().int().min(0).max(50).optional(), active: bool.optional(), notes: z.string().max(1000).optional() });
  r.patch('/api/reddit/accounts/:id', 'Set a Reddit account\'s daily reply cap, notes, or turn it off', (req) => {
    const a = canWrite(req);
    const acc = db.get('SELECT * FROM reddit_accounts WHERE id = ? AND workspace_id = ?', [idParam(req), a.workspaceId]);
    if (!acc) throw notFound('account');
    const b = parse(accountBody, req.body);
    db.update('reddit_accounts', acc.id, { ...b, ...(b.active !== undefined ? { active: b.active ? 1 : 0 } : {}) });
    return { data: accountJson(db.get('SELECT * FROM reddit_accounts WHERE id = ?', [acc.id])!) };
  }, { body: accountBody });

  r.delete('/api/reddit/accounts/:id', 'Remove a Reddit account from Kinetic (it comes back if a paired browser is still logged in to it)', (req) => {
    const a = canWrite(req);
    const acc = db.get('SELECT * FROM reddit_accounts WHERE id = ? AND workspace_id = ?', [idParam(req), a.workspaceId]);
    if (!acc) throw notFound('account');
    db.run('DELETE FROM reddit_accounts WHERE id = ?', [acc.id]);
    return { data: { success: true } };
  });
}
