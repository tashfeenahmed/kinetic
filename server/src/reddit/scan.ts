/**
 * Reddit scans run in the Companion extension (a logged-in browser): this file creates the
 * tasks, stores what comes back and learns which Reddit account each browser is logged in to.
 * Reddit answers a logged-in browser; its public JSON, RSS and API no longer serve servers.
 */
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';
import type { Rec } from '../companion/protocol.ts';
import type { TaskRow } from '../companion/jobs.ts';
import { threadUrl } from '../companion/parsers/redditHtml.ts';
import { logEvent } from './store.ts';

const ONLINE_MS = 3 * 60_000;
/** Pages read per subreddit per scan (about 25 posts a page). */
export const MAX_PAGES = 8;

export const isRedditSectionTask = (t: { kind: string; job_id?: unknown; campaign_id?: unknown }) =>
  t.kind.startsWith('reddit.') && !t.job_id && !t.campaign_id;

/** Browsers seen in the last few minutes (any of them can read Reddit). */
export function onlineDevices(ctx: Ctx, workspaceId: number, now: Date): Row[] {
  return ctx.db.all(`SELECT * FROM companion_devices WHERE workspace_id = ? AND paused = 0 AND last_seen_at >= ?`, [workspaceId, new Date(now.getTime() - ONLINE_MS).toISOString()]);
}

function insertTask(ctx: Ctx, workspaceId: number, kind: string, now: Date, o: { target?: Rec; params?: Rec; scanId?: number; opportunityId?: number; pinnedDeviceId?: number | null; priority?: number }) {
  const iso = now.toISOString();
  return ctx.db.insert('companion_tasks', {
    workspace_id: workspaceId, kind, site: 'reddit', runner: 'extension', action: null,
    target: JSON.stringify(o.target ?? {}), params: JSON.stringify(o.params ?? {}), status: 'pending', priority: o.priority ?? 0,
    reddit_scan_id: o.scanId ?? null, reddit_opportunity_id: o.opportunityId ?? null, pinned_device_id: o.pinnedDeviceId ?? null,
    created_at: iso, updated_at: iso,
  });
}

/** Subreddits to read for a workspace's active projects, each with how far back to go. */
function subredditsToScan(ctx: Ctx, workspaceId: number, now: Date, projectIds: number[]) {
  const rows = ctx.db.all(`SELECT s.subreddit, s.last_scanned_at, p.lookback_days FROM reddit_project_subreddits s JOIN reddit_projects p ON p.id = s.project_id
    WHERE p.workspace_id = ? AND p.active = 1 AND s.enabled = 1 AND s.removed = 0 AND s.muted_reason IS NULL AND p.id IN (${projectIds.map(() => '?').join(',') || 'NULL'})`, [workspaceId, ...projectIds]);
  const out = new Map<string, Date>();
  for (const r of rows) {
    const key = String(r.subreddit).toLowerCase();
    const lookback = new Date(now.getTime() - Number(r.lookback_days || 7) * 86_400_000);
    // After the first scan, read back to the last scan with an hour of overlap (dedupe drops repeats).
    const sinceLast = r.last_scanned_at ? new Date(Date.parse(r.last_scanned_at) - 3_600_000) : lookback;
    const since = sinceLast > lookback ? sinceLast : lookback;
    const prev = out.get(key);
    if (!prev || since < prev) out.set(key, since);
  }
  return out;
}

/** Searches across all of Reddit, per project: the phrases people use when they need what it offers. */
function searchesToRun(ctx: Ctx, workspaceId: number, now: Date, projectIds: number[]) {
  const projects = ctx.db.all(`SELECT id, search_queries, lookback_days, last_scan_at FROM reddit_projects WHERE workspace_id = ? AND active = 1 AND id IN (${projectIds.map(() => '?').join(',') || 'NULL'})`, [workspaceId, ...projectIds]);
  const out: { projectId: number; query: string; since: Date }[] = [];
  for (const p of projects) {
    let queries: string[] = [];
    try { queries = JSON.parse(p.search_queries || '[]'); } catch { /* none */ }
    const lookback = new Date(now.getTime() - Number(p.lookback_days || 7) * 86_400_000);
    for (const query of queries.slice(0, MAX_SEARCHES)) out.push({ projectId: p.id, query, since: lookback });
  }
  return out;
}

/** Searches per project per scan (one results page each). */
export const MAX_SEARCHES = 8;

/** Starts a scan of some projects: their watched subreddits' new posts, plus their searches across Reddit. */
export function startScan(ctx: Ctx, workspaceId: number, now: Date, projectIds: number[]): number | null {
  if (!projectIds.length || ctx.db.get(`SELECT id FROM reddit_scans WHERE workspace_id = ? AND status = 'running'`, [workspaceId])) return null;
  const subs = subredditsToScan(ctx, workspaceId, now, projectIds);
  const searches = searchesToRun(ctx, workspaceId, now, projectIds);
  if (!subs.size && !searches.length) return null;
  const scanId = ctx.db.insert('reddit_scans', { workspace_id: workspaceId, status: 'running', subreddits: JSON.stringify([...subs.keys()]), project_ids: JSON.stringify(projectIds), started_at: now.toISOString() });
  for (const s of searches) insertTask(ctx, workspaceId, 'reddit.search_posts', now, { scanId, params: { query: s.query, since: s.since.toISOString(), projectId: s.projectId, maxPages: 1 } });
  for (const [subreddit, since] of subs) insertTask(ctx, workspaceId, 'reddit.scan_subreddit', now, { scanId, params: { subreddit, since: since.toISOString(), maxPages: MAX_PAGES } });
  for (const pid of projectIds) {
    const n = searches.filter((x) => x.projectId === pid).length;
    logEvent(ctx, workspaceId, pid, 'scan', `Scan started: ${subs.size} subreddit${subs.size === 1 ? '' : 's'} and ${n} search${n === 1 ? '' : 'es'} across Reddit`);
  }
  return scanId;
}

/** A scan still "running" after this long lost its tasks somewhere: it is closed so new scans can start. */
export const STALE_SCAN_MS = 6 * 3_600_000;

/** Closes scans that have been running for too long (their unfinished reads are cancelled). */
export function closeStaleScans(ctx: Ctx, now: Date): number {
  const stale = ctx.db.all(`SELECT id FROM reddit_scans WHERE status = 'running' AND started_at < ?`, [new Date(now.getTime() - STALE_SCAN_MS).toISOString()]);
  for (const s of stale) {
    ctx.db.run(`UPDATE companion_tasks SET status = 'cancelled', updated_at = ? WHERE reddit_scan_id = ? AND status IN ('pending','leased')`, [now.toISOString(), s.id]);
    finishScanIfDone(ctx, s.id, now, 'timed out');
  }
  return stale.length;
}

/**
 * Runs scans on schedule for projects with automatic scans on (`auto_scan`): the first one as soon
 * as the project is set up (its searches are planned), then every `scan_every_hours`. With
 * automatic scans off, a project only scans when someone clicks "Scan now".
 */
export function scheduleScans(ctx: Ctx, now: Date): number[] {
  closeStaleScans(ctx, now);
  const started: number[] = [];
  const ready = `active = 1 AND auto_scan = 1 AND (last_scan_at IS NOT NULL OR discovered_at IS NOT NULL)`;
  const workspaces = ctx.db.all(`SELECT DISTINCT workspace_id FROM reddit_projects WHERE ${ready}`);
  for (const w of workspaces) {
    const due = ctx.db.all(`SELECT id, last_scan_at, scan_every_hours FROM reddit_projects WHERE workspace_id = ? AND ${ready}`, [w.workspace_id])
      .filter((p) => !p.last_scan_at || Date.parse(p.last_scan_at) + Number(p.scan_every_hours || 24) * 3_600_000 <= now.getTime()).map((p) => p.id as number);
    if (!due.length || !onlineDevices(ctx, w.workspace_id, now).length) continue;
    // A fresh scheduled scan gets its full set of retries again.
    ctx.db.run(`UPDATE reddit_projects SET empty_attempts = 0 WHERE id IN (${due.map(() => '?').join(',')})`, due);
    const id = startScan(ctx, w.workspace_id, now, due);
    if (id) started.push(id);
  }
  return started;
}

/** Queues a read of a post's thread (one at a time per post). */
export function queueThreadRead(ctx: Ctx, post: Row, now: Date): number | null {
  const open = ctx.db.get(`SELECT id FROM companion_tasks WHERE kind = 'reddit.read_thread' AND status IN ('pending','leased') AND workspace_id = ? AND json_extract(params, '$.postRowId') = ?`, [post.workspace_id, post.id]);
  if (open) return null;
  return insertTask(ctx, post.workspace_id, 'reddit.read_thread', now, { target: { url: threadUrl(post.permalink) }, params: { postRowId: post.id }, priority: 1 });
}

/**
 * Asks each online browser which Reddit account it is logged in to (a light check in its background tab),
 * so a new Chrome profile shows up under Accounts right after it is paired.
 */
export function checkAccounts(ctx: Ctx, workspaceId: number, now: Date, force = false): number {
  let n = 0;
  // A check pinned to a browser that has been gone for an hour (re-paired, uninstalled) would wait forever.
  ctx.db.run(`UPDATE companion_tasks SET status = 'cancelled', updated_at = ? WHERE workspace_id = ? AND kind = 'reddit.whoami' AND status = 'pending'
    AND pinned_device_id NOT IN (SELECT id FROM companion_devices WHERE last_seen_at >= ?)`, [now.toISOString(), workspaceId, new Date(now.getTime() - 3_600_000).toISOString()]);
  for (const d of onlineDevices(ctx, workspaceId, now)) {
    let ids: Record<string, unknown> = {};
    try { ids = JSON.parse(d.identities || '{}'); } catch { /* none */ }
    const pauses = (() => { try { return JSON.parse(d.site_pauses || '{}'); } catch { return {}; } })();
    if (pauses.reddit && Date.parse(pauses.reddit) > now.getTime()) continue;
    const fresh = typeof ids.reddit_checked_at === 'string' && now.getTime() - Date.parse(ids.reddit_checked_at) < (ids.reddit ? 24 : 1) * 3_600_000;
    if (fresh && !force) continue;
    if (ctx.db.get(`SELECT id FROM companion_tasks WHERE kind = 'reddit.whoami' AND pinned_device_id = ? AND status IN ('pending','leased')`, [d.id])) continue;
    insertTask(ctx, workspaceId, 'reddit.whoami', now, { pinnedDeviceId: d.id, priority: 5 });
    n++;
  }
  return n;
}

/** Queues "Open & fill" in the browser where the reply's account is logged in. */
export function queueFill(ctx: Ctx, opp: Row, account: Row, url: string, now: Date): number {
  return insertTask(ctx, opp.workspace_id, 'reddit.fill_reply', now, {
    opportunityId: opp.id, pinnedDeviceId: account.device_id, priority: 10,
    target: { url }, params: { text: opp.draft, replyTo: opp.reply_to || 'post', username: account.username },
  });
}

/** Posts from a scan or a thread read: stored once per workspace, then offered to each project watching the subreddit. */
export function ingestRedditRecords(ctx: Ctx, t: TaskRow, records: Rec[], now: Date): number {
  let fresh = 0;
  const iso = now.toISOString();
  for (const r of records) {
    if (r.type === 'post') {
      const postId = String(r.postId ?? '');
      if (!/^t3_/.test(postId)) continue;
      const searchProject = Number(t.params.projectId ?? 0) || null;
      const existing = ctx.db.get('SELECT id FROM reddit_posts WHERE workspace_id = ? AND post_id = ?', [t.workspace_id, postId]);
      if (existing) {
        ctx.db.run('UPDATE reddit_posts SET comment_count = MAX(comment_count, ?), score = MAX(score, ?) WHERE id = ?', [Number(r.comments ?? 0), Number(r.score ?? 0), existing.id]);
        if (searchProject) offerToProject(ctx, t.workspace_id, searchProject, existing.id, (r.postedAt as string) ?? null, now);
        continue;
      }
      const id = ctx.db.insert('reddit_posts', {
        workspace_id: t.workspace_id, post_id: postId, subreddit: String(r.subreddit ?? ''), title: String(r.title ?? '').slice(0, 500),
        body: String(r.body ?? '').slice(0, 8000), author: String(r.author ?? ''), permalink: String(r.permalink ?? ''), posted_at: (r.postedAt as string) ?? null,
        comment_count: Number(r.comments ?? 0), score: Number(r.score ?? 0), first_seen_at: iso,
      });
      fresh++;
      offerToProjects(ctx, t.workspace_id, id, String(r.subreddit ?? ''), (r.postedAt as string) ?? null, now);
      if (searchProject) offerToProject(ctx, t.workspace_id, searchProject, id, (r.postedAt as string) ?? null, now);
    } else if (r.type === 'thread') {
      const rowId = Number(t.params.postRowId ?? 0);
      const post = ctx.db.get('SELECT * FROM reddit_posts WHERE id = ? AND workspace_id = ?', [rowId, t.workspace_id]);
      if (!post) continue;
      const p = (r.post ?? {}) as Rec;
      const snapshot = {
        post: { title: String(p.title ?? post.title), body: String(p.body ?? post.body), author: String(p.author ?? post.author), locked: !!p.locked, comments: Number(p.comments ?? post.comment_count) },
        comments: (Array.isArray(r.comments) ? r.comments : []).slice(0, 200),
      };
      ctx.db.update('reddit_posts', post.id, {
        thread: JSON.stringify(snapshot), thread_read_at: iso, body: snapshot.post.body.slice(0, 8000) || post.body, comment_count: snapshot.post.comments,
      });
      ctx.db.run(`UPDATE reddit_opportunities SET status = 'drafting', updated_at = ? WHERE post_id = ? AND status = 'reading' AND project_id IN (SELECT id FROM reddit_projects WHERE active = 1)`, [iso, post.id]);
      fresh++;
    }
  }
  if (t.reddit_scan_id && fresh) ctx.db.run('UPDATE reddit_scans SET posts_new = posts_new + ? WHERE id = ?', [fresh, t.reddit_scan_id]);
  if (t.reddit_scan_id) ctx.db.run('UPDATE reddit_scans SET posts_seen = posts_seen + ? WHERE id = ?', [records.filter((r) => r.type === 'post').length, t.reddit_scan_id]);
  return fresh;
}

/** A new post becomes a triage item for every active project that watches its subreddit and whose lookback covers it. */
function offerToProjects(ctx: Ctx, workspaceId: number, postRowId: number, subreddit: string, postedAt: string | null, now: Date) {
  const projects = ctx.db.all(`SELECT p.id, p.lookback_days FROM reddit_projects p JOIN reddit_project_subreddits s ON s.project_id = p.id
    WHERE p.workspace_id = ? AND p.active = 1 AND s.enabled = 1 AND s.removed = 0 AND s.subreddit = ?`, [workspaceId, subreddit]);
  const iso = now.toISOString();
  for (const p of projects) {
    if (postedAt && Date.parse(postedAt) < now.getTime() - Number(p.lookback_days || 7) * 86_400_000) continue;
    ctx.db.run(`INSERT OR IGNORE INTO reddit_opportunities (workspace_id, project_id, post_id, status, created_at, updated_at) VALUES (?, ?, ?, 'triage', ?, ?)`,
      [workspaceId, p.id, postRowId, iso, iso]);
  }
}

/** A post a project's own search found (whatever subreddit it is in, unless the team removed that subreddit). */
function offerToProject(ctx: Ctx, workspaceId: number, projectId: number, postRowId: number, postedAt: string | null, now: Date) {
  const p = ctx.db.get('SELECT id, lookback_days, active FROM reddit_projects WHERE id = ? AND workspace_id = ?', [projectId, workspaceId]);
  if (!p?.active) return;
  if (postedAt && Date.parse(postedAt) < now.getTime() - Number(p.lookback_days || 7) * 86_400_000) return;
  const sub = ctx.db.get('SELECT subreddit FROM reddit_posts WHERE id = ?', [postRowId])?.subreddit;
  if (sub && ctx.db.get('SELECT 1 FROM reddit_project_subreddits WHERE project_id = ? AND subreddit = ? AND (removed = 1 OR muted_reason IS NOT NULL)', [projectId, sub])) return;
  const iso = now.toISOString();
  ctx.db.run(`INSERT OR IGNORE INTO reddit_opportunities (workspace_id, project_id, post_id, status, created_at, updated_at) VALUES (?, ?, ?, 'triage', ?, ?)`, [workspaceId, projectId, postRowId, iso, iso]);
}

/** Records which Reddit account a browser is logged in to, and keeps the account list current. */
export function noteIdentity(ctx: Ctx, workspaceId: number, deviceId: number, username: string | null, now: Date) {
  const dev = ctx.db.get('SELECT identities FROM companion_devices WHERE id = ?', [deviceId]);
  if (!dev) return;
  const ids = (() => { try { return JSON.parse(dev.identities || '{}'); } catch { return {}; } })();
  ids.reddit = username || null;
  ids.reddit_checked_at = now.toISOString();
  ctx.db.update('companion_devices', deviceId, { identities: JSON.stringify(ids) });
  if (!username) return;
  const acc = ctx.db.get('SELECT * FROM reddit_accounts WHERE workspace_id = ? AND username = ?', [workspaceId, username]);
  if (acc) ctx.db.update('reddit_accounts', acc.id, { device_id: deviceId, last_seen_at: now.toISOString() });
  else ctx.db.insert('reddit_accounts', { workspace_id: workspaceId, username, device_id: deviceId, last_seen_at: now.toISOString() });
}

/** After a Reddit task finishes: identity, scan bookkeeping and Open & fill outcomes. */
export function onRedditTaskComplete(ctx: Ctx, t: TaskRow, deviceId: number, status: string, result: Rec | null, error: string | null, now: Date) {
  const iso = now.toISOString();
  if (result && 'redditUser' in result) noteIdentity(ctx, t.workspace_id, deviceId, (result.redditUser as string) || null, now);
  else if (t.kind === 'reddit.whoami' && status === 'failed') {
    // An older extension without this check: don't ask again until tomorrow.
    const dev = ctx.db.get('SELECT identities FROM companion_devices WHERE id = ?', [deviceId]);
    const ids = (() => { try { return JSON.parse(dev?.identities || '{}'); } catch { return {}; } })();
    ctx.db.update('companion_devices', deviceId, { identities: JSON.stringify({ ...ids, reddit_checked_at: new Date(now.getTime() + 23 * 3_600_000).toISOString() }) });
  }
  if ((t.kind === 'reddit.scan_subreddit' || t.kind === 'reddit.search_posts') && status !== 'pending') {
    const row = ctx.db.get<{ results_count: number }>('SELECT results_count FROM companion_tasks WHERE id = ?', [t.id]);
    const n = row?.results_count ?? 0;
    const what = t.kind === 'reddit.search_posts' ? `Searched Reddit for "${t.params.query}"` : `Read r/${t.params.subreddit}`;
    const pid = Number(t.params.projectId ?? 0) || null;
    const note = typeof result?.note === 'string' && !n ? ` (${result.note})` : '';
    if (status === 'done') logEvent(ctx, t.workspace_id, pid, 'read', `${what}: ${n} recent post${n === 1 ? '' : 's'}${note}`);
    else if (status === 'failed') logEvent(ctx, t.workspace_id, pid, 'error', `${what} failed: ${error ?? 'unknown error'}`);
    if (status === 'done' && t.kind === 'reddit.scan_subreddit') ctx.db.run(`UPDATE reddit_project_subreddits SET last_scanned_at = ? WHERE subreddit = ? AND project_id IN (SELECT id FROM reddit_projects WHERE workspace_id = ?)`, [iso, String(t.params.subreddit), t.workspace_id]);
    finishScanIfDone(ctx, t.reddit_scan_id as number | null, now, error);
  }
  if (t.kind === 'reddit.read_thread' && status === 'failed') {
    ctx.db.run(`UPDATE reddit_opportunities SET status = 'failed', error = ?, updated_at = ? WHERE post_id = ? AND status = 'reading'`, [`Could not read the thread: ${error ?? 'unknown error'}`.slice(0, 300), iso, Number(t.params.postRowId ?? 0)]);
  }
  if (t.kind === 'reddit.fill_reply' && t.reddit_opportunity_id) {
    const postedUrl = typeof result?.postedUrl === 'string' ? result.postedUrl : null;
    if (postedUrl) {
      ctx.db.run(`UPDATE reddit_opportunities SET status = 'posted', posted_url = ?, posted_at = ?, updated_at = ? WHERE id = ?`, [postedUrl, iso, iso, t.reddit_opportunity_id]);
    } else if (status === 'failed') {
      ctx.db.run(`UPDATE reddit_opportunities SET error = ?, updated_at = ? WHERE id = ?`, [`Open & fill failed: ${error ?? 'unknown error'}`.slice(0, 300), iso, t.reddit_opportunity_id]);
    }
  }
}

function finishScanIfDone(ctx: Ctx, scanId: number | null, now: Date, error: string | null) {
  if (!scanId) return;
  const open = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM companion_tasks WHERE reddit_scan_id = ? AND status IN ('pending','leased')`, [scanId])!.n;
  if (open) return;
  const failed = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM companion_tasks WHERE reddit_scan_id = ? AND status = 'failed'`, [scanId])!.n;
  const total = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM companion_tasks WHERE reddit_scan_id = ?`, [scanId])!.n;
  const iso = now.toISOString();
  ctx.db.update('reddit_scans', scanId, { status: failed === total ? 'failed' : 'done', finished_at: iso, error: failed ? `${failed} of ${total} subreddits could not be read${error ? `: ${error}` : ''}`.slice(0, 500) : null });
  const scan = ctx.db.get('SELECT workspace_id, project_ids FROM reddit_scans WHERE id = ?', [scanId])!;
  const ids: number[] = JSON.parse(scan.project_ids || '[]');
  if (ids.length) ctx.db.run(`UPDATE reddit_projects SET last_scan_at = ? WHERE workspace_id = ? AND id IN (${ids.map(() => '?').join(',')})`, [iso, scan.workspace_id, ...ids]);
  const totals = ctx.db.get('SELECT posts_seen, posts_new FROM reddit_scans WHERE id = ?', [scanId])!;
  for (const pid of ids) logEvent(ctx, scan.workspace_id, pid, 'scan', `Scan finished: ${totals.posts_seen} posts seen, ${totals.posts_new} new. Judging them now.`);
}

/** Stops a running scan (its pending reads are cancelled). */
export function cancelScan(ctx: Ctx, scanId: number, now: Date) {
  ctx.db.run(`UPDATE companion_tasks SET status = 'cancelled', updated_at = ? WHERE reddit_scan_id = ? AND status = 'pending'`, [now.toISOString(), scanId]);
  finishScanIfDone(ctx, scanId, now, 'stopped');
}

/**
 * Stops a project now: it is switched off (nothing new is judged, drafted or scanned), its queued
 * thread reads are cancelled unless another active project still needs them, and a running scan
 * that only covers this project is stopped. Work a browser is already doing finishes in seconds.
 */
export function stopProject(ctx: Ctx, projectId: number, now: Date): { cancelledReads: number; stoppedScan: boolean } {
  const iso = now.toISOString();
  ctx.db.run('UPDATE reddit_projects SET active = 0, updated_at = ? WHERE id = ?', [iso, projectId]);
  const reads = ctx.db.run(`UPDATE companion_tasks SET status = 'cancelled', updated_at = ? WHERE kind = 'reddit.read_thread' AND status = 'pending'
    AND json_extract(params, '$.postRowId') IN (SELECT post_id FROM reddit_opportunities WHERE project_id = ? AND status = 'reading')
    AND json_extract(params, '$.postRowId') NOT IN (SELECT o.post_id FROM reddit_opportunities o JOIN reddit_projects p ON p.id = o.project_id
      WHERE p.active = 1 AND o.project_id != ? AND o.status IN ('reading','drafting'))`, [iso, projectId, projectId]).changes;
  let stoppedScan = false;
  const scan = ctx.db.get(`SELECT * FROM reddit_scans WHERE status = 'running' AND workspace_id = (SELECT workspace_id FROM reddit_projects WHERE id = ?)`, [projectId]);
  if (scan) {
    const ids: number[] = JSON.parse(scan.project_ids || '[]');
    if (ids.length === 1 && ids[0] === projectId) { cancelScan(ctx, scan.id, now); stoppedScan = true; }
  }
  const p = ctx.db.get('SELECT workspace_id FROM reddit_projects WHERE id = ?', [projectId])!;
  logEvent(ctx, p.workspace_id, projectId, 'stop', `Stopped by you${reads ? `: ${reads} queued thread read${reads === 1 ? '' : 's'} cancelled` : ''}${stoppedScan ? ', scan stopped' : ''}. Click Resume to carry on.`);
  return { cancelledReads: reads, stoppedScan };
}
