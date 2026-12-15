/** Reddit section: shared types, defaults and row helpers. */
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';

export const DEFAULT_STYLE = `Write like a person who does this work every day and is replying between tasks.
- Answer the question they actually asked first, with one concrete, useful suggestion that uses details from their post.
- 2 to 5 short sentences. Plain words. No greeting, no sign-off, no emojis, no hashtags.
- No marketing words ("game-changer", "seamless", "leverage", "unlock"). No em dashes. No bullet lists unless they asked for steps.
- Help first, then offer: end with one short line that ties our service to their exact problem and invites a DM (that you build this kind of thing and they can DM you to talk through how you would do it for them). Say plainly it is your work. Word it differently every time.
- No links unless the subreddit allows them and they asked for one.
- If you are not sure what they need, ask one short, specific question instead.`;

export const EXAMPLE_OFFERS = 'We build AI automations for small teams: AI agents, custom software, workflows and data pipelines (n8n, Zapier, Make, Python, LLM APIs).';

export const EXAMPLE_KEYWORDS = ['automate', 'automation', 'AI agent', 'workflow', 'pipeline', 'n8n', 'Zapier', 'Make.com', 'looking for someone', 'hire', 'freelancer', 'agency', 'build an app', 'custom software', 'integrate'];

/** New projects start without unrelated agency copy or keywords unless explicitly provided. */
export const DEFAULT_OFFERS = '';

export const DEFAULT_KEYWORDS: string[] = [];

export const REJECT_REASONS: Record<string, string> = {
  not_relevant: 'Not what we offer',
  already_solved: 'Already solved',
  too_old: 'Conversation is over',
  no_promotion: 'Subreddit bans promotion',
  bad_draft: 'Draft is not good',
  duplicate: 'Seen this before',
  other: 'Other',
};

export const VISIBLE_STATUSES = ['new', 'accepted', 'posted', 'rejected', 'skipped', 'not_relevant', 'triage', 'reading', 'drafting', 'failed'] as const;

const json = <T>(s: unknown, d: T): T => { try { return s == null || s === '' ? d : JSON.parse(String(s)); } catch { return d; } };

export function loadProject(ctx: Ctx, workspaceId: number, id: number): Row | undefined {
  return ctx.db.get('SELECT * FROM reddit_projects WHERE id = ? AND workspace_id = ?', [id, workspaceId]);
}

export type ProjectReadinessState =
  | 'stopped'
  | 'running'
  | 'queued'
  | 'missing_ai_and_browser'
  | 'missing_ai'
  | 'missing_browser'
  | 'browser_offline'
  | 'missing_offer'
  | 'processing'
  | 'failed'
  | 'workspace_busy'
  | 'ready'
  | 'complete';

export interface ProjectScanSummary {
  id: number;
  status: string;
  phase: 'queued' | 'running' | 'failed' | 'complete';
  subreddits: string[];
  posts_seen: number;
  posts_new: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  tasks_pending: number;
  tasks_leased: number;
  tasks_done: number;
  tasks_failed: number;
}

export interface ProjectReadinessContext {
  aiReady: boolean;
  pairedBrowsers: number;
  onlineBrowsers: number;
  workspaceRunningScanId: number | null;
  doing?: { what: string; since: string } | null;
}

export interface ProjectReadiness {
  state: ProjectReadinessState;
  ai_ready: boolean;
  paired_browsers: number;
  online_browsers: number;
  has_offer: boolean;
  has_targets: boolean;
  can_scan: boolean;
  working: number;
  last_completed_at: string | null;
  doing: { what: string; since: string } | null;
}

function projectScanSummary(ctx: Ctx, p: Row): ProjectScanSummary | null {
  const row = ctx.db.get(
    `SELECT s.* FROM reddit_scans s, json_each(s.project_ids) j
     WHERE s.workspace_id = ? AND j.value = ?
     ORDER BY s.id DESC LIMIT 1`,
    [p.workspace_id, p.id],
  );
  if (!row) return null;
  const tc = ctx.db.get<{ pending: number; leased: number; done: number; failed: number }>(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
       COALESCE(SUM(CASE WHEN status = 'leased' THEN 1 ELSE 0 END), 0) AS leased,
       COALESCE(SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END), 0) AS done,
       COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
     FROM companion_tasks WHERE reddit_scan_id = ?`,
    [row.id],
  ) ?? { pending: 0, leased: 0, done: 0, failed: 0 };
  const phase: ProjectScanSummary['phase'] = row.status === 'running'
    ? (tc.leased > 0 || tc.done > 0 || tc.failed > 0 ? 'running' : 'queued')
    : row.status === 'failed'
      ? 'failed'
      : 'complete';
  return {
    id: row.id as number,
    status: String(row.status),
    phase,
    subreddits: json<string[]>(row.subreddits, []),
    posts_seen: Number(row.posts_seen ?? 0),
    posts_new: Number(row.posts_new ?? 0),
    error: (row.error as string | null) ?? null,
    started_at: String(row.started_at),
    finished_at: (row.finished_at as string | null) ?? null,
    tasks_pending: Number(tc.pending ?? 0),
    tasks_leased: Number(tc.leased ?? 0),
    tasks_done: Number(tc.done ?? 0),
    tasks_failed: Number(tc.failed ?? 0),
  };
}

function lastCompletedScanAt(ctx: Ctx, p: Row, lastScan: ProjectScanSummary | null): string | null {
  if (lastScan?.status === 'done') return lastScan.finished_at ?? p.last_scan_at ?? null;
  const doneRow = ctx.db.get<{ finished_at: string | null }>(
    `SELECT s.finished_at FROM reddit_scans s, json_each(s.project_ids) j
     WHERE s.workspace_id = ? AND j.value = ? AND s.status = 'done'
     ORDER BY s.id DESC LIMIT 1`,
    [p.workspace_id, p.id],
  );
  if (doneRow?.finished_at) return doneRow.finished_at;
  // Preserve legacy rows where last_scan_at was recorded without a reddit_scans row.
  return !lastScan && p.last_scan_at ? String(p.last_scan_at) : null;
}

export function projectReadiness(
  ctx: Ctx,
  p: Row,
  subs: Row[],
  counts: Record<string, number>,
  searchQueries: string[],
  lastScan: ProjectScanSummary | null,
  rc: ProjectReadinessContext,
): ProjectReadiness {
  const working = (counts.triage ?? 0) + (counts.reading ?? 0) + (counts.drafting ?? 0);
  const hasOffer = String(p.offers ?? '').trim().length > 0;
  const hasTargets = subs.some((s) => !!s.enabled && !s.muted_reason) || searchQueries.length > 0;
  const lastCompletedAt = lastCompletedScanAt(ctx, p, lastScan);
  const doing = rc.doing ?? null;
  const workspaceBusy = rc.workspaceRunningScanId != null && rc.workspaceRunningScanId !== lastScan?.id;

  let state: ProjectReadinessState;
  if (!p.active) state = 'stopped';
  else if (lastScan?.phase === 'running') state = 'running';
  else if (lastScan?.phase === 'queued') state = 'queued';
  else if (!rc.aiReady && rc.onlineBrowsers === 0) state = 'missing_ai_and_browser';
  else if (!rc.aiReady) state = 'missing_ai';
  else if (rc.pairedBrowsers === 0) state = 'missing_browser';
  else if (rc.onlineBrowsers === 0) state = 'browser_offline';
  else if (!hasOffer && !hasTargets) state = 'missing_offer';
  else if (working > 0 || !!doing) state = 'processing';
  else if (lastScan?.phase === 'failed') state = 'failed';
  else if (workspaceBusy) state = 'workspace_busy';
  else if (lastCompletedAt) state = 'complete';
  else state = 'ready';

  const canScan = !!p.active
    && rc.aiReady
    && rc.onlineBrowsers > 0
    && (hasOffer || hasTargets)
    && lastScan?.phase !== 'running'
    && lastScan?.phase !== 'queued'
    && !workspaceBusy;

  return {
    state,
    ai_ready: rc.aiReady,
    paired_browsers: rc.pairedBrowsers,
    online_browsers: rc.onlineBrowsers,
    has_offer: hasOffer,
    has_targets: hasTargets,
    can_scan: canScan,
    working,
    last_completed_at: lastCompletedAt,
    doing,
  };
}

export function projectJson(ctx: Ctx, p: Row, readinessCtx?: ProjectReadinessContext) {
  const subs = ctx.db.all('SELECT * FROM reddit_project_subreddits WHERE project_id = ? AND removed = 0 ORDER BY muted_reason IS NOT NULL, enabled DESC, subreddit', [p.id]);
  const accounts = ctx.db.all('SELECT account_id FROM reddit_project_accounts WHERE project_id = ?', [p.id]).map((r) => r.account_id as number);
  const counts = Object.fromEntries(ctx.db.all('SELECT status, COUNT(*) n FROM reddit_opportunities WHERE project_id = ? GROUP BY status', [p.id]).map((r) => [r.status, r.n])) as Record<string, number>;
  // The 9:1 balance: of the replies posted, how many said what we do.
  const balance = ctx.db.get<{ posted: number; mentions: number }>(`SELECT COUNT(*) posted, COALESCE(SUM(mentions_us), 0) mentions FROM reddit_opportunities WHERE project_id = ? AND status = 'posted'`, [p.id])!;
  const subStats = new Map(ctx.db.all(`SELECT r.subreddit, COUNT(*) seen, SUM(CASE WHEN o.status IN ('new','accepted','posted','rejected') THEN 1 ELSE 0 END) drafted,
      SUM(CASE WHEN o.status = 'posted' THEN 1 ELSE 0 END) posted, SUM(CASE WHEN o.status = 'rejected' THEN 1 ELSE 0 END) rejected
    FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id WHERE o.project_id = ? GROUP BY lower(r.subreddit)`, [p.id]).map((r) => [String(r.subreddit).toLowerCase(), r]));
  const searchQueries = json<string[]>(p.search_queries, []);
  const lastScan = projectScanSummary(ctx, p);
  const readiness = readinessCtx ? projectReadiness(ctx, p, subs, counts, searchQueries, lastScan, readinessCtx) : undefined;
  return {
    id: p.id as number, name: p.name as string, offers: p.offers as string, keywords: json<string[]>(p.keywords, []), style: p.style as string,
    lookback_days: p.lookback_days, scan_every_hours: p.scan_every_hours, min_score: p.min_score, daily_draft_cap: p.daily_draft_cap,
    per_subreddit_daily_cap: p.per_subreddit_daily_cap, active: !!p.active, auto_scan: !!p.auto_scan, last_scan_at: p.last_scan_at ?? null,
    search_queries: searchQueries, discovered_at: p.discovered_at ?? null,
    subreddits: subs.map((s) => ({ ...subredditJson(s), stats: (({ seen = 0, drafted = 0, posted = 0, rejected = 0 }) => ({ seen, drafted, posted, rejected }))(subStats.get(String(s.subreddit).toLowerCase()) ?? {}) })),
    account_ids: accounts, counts, balance,
    last_scan: lastScan,
    ...(readiness ? { readiness } : {}),
  };
}

export const subredditJson = (s: Row) => ({
  subreddit: s.subreddit as string, enabled: !!s.enabled, rules: s.rules as string, promo_policy: s.promo_policy as string,
  muted_reason: s.muted_reason ?? null, last_scanned_at: s.last_scanned_at ?? null, source: s.source as string, added_at: s.added_at ?? null,
});

export const cleanSubreddit = (s: string) => s.trim().replace(/^https?:\/\/[^/]*reddit\.com/i, '').replace(/^\/?r\//i, '').replace(/[/?#].*$/, '').trim();

/** Usernames of every Reddit account in the workspace (lower-case), for "already in this thread" checks. */
export function ourUsernames(ctx: Ctx, workspaceId: number): Set<string> {
  return new Set(ctx.db.all('SELECT username FROM reddit_accounts WHERE workspace_id = ?', [workspaceId]).map((r) => String(r.username).toLowerCase()));
}

export interface ThreadSnapshot {
  post: { title: string; body: string; author: string; locked: boolean; comments: number };
  comments: { commentId: string; parentId: string | null; author: string; depth: number; permalink: string; postedAt: string | null; score: number; body: string }[];
}

export const threadOf = (row: Row): ThreadSnapshot | null => json<ThreadSnapshot | null>(row.thread, null);

/** Workspace settings of the Reddit section (model, retries). */
export function redditSettings(ctx: Ctx, workspaceId: number): { model: string | null; max_attempts: number } {
  const r = ctx.db.get('SELECT model, max_attempts FROM reddit_settings WHERE workspace_id = ?', [workspaceId]);
  return { model: r?.model ?? null, max_attempts: r?.max_attempts ?? 3 };
}

/** One line in the activity feed (project_id null = the whole workspace, e.g. a browser needing the person). */
export function logEvent(ctx: Ctx, workspaceId: number, projectId: number | null, kind: string, message: string) {
  ctx.db.insert('reddit_events', { workspace_id: workspaceId, project_id: projectId, kind, message: message.slice(0, 400), at: ctx.now().toISOString() });
}
