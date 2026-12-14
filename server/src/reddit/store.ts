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

export const DEFAULT_OFFERS = 'We build AI automations for small teams: AI agents, custom software, workflows and data pipelines (n8n, Zapier, Make, Python, LLM APIs).';

export const DEFAULT_KEYWORDS = ['automate', 'automation', 'AI agent', 'workflow', 'pipeline', 'n8n', 'Zapier', 'Make.com', 'looking for someone', 'hire', 'freelancer', 'agency', 'build an app', 'custom software', 'integrate'];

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

export function projectJson(ctx: Ctx, p: Row) {
  const subs = ctx.db.all('SELECT * FROM reddit_project_subreddits WHERE project_id = ? AND removed = 0 ORDER BY muted_reason IS NOT NULL, enabled DESC, subreddit', [p.id]);
  const accounts = ctx.db.all('SELECT account_id FROM reddit_project_accounts WHERE project_id = ?', [p.id]).map((r) => r.account_id as number);
  const counts = Object.fromEntries(ctx.db.all('SELECT status, COUNT(*) n FROM reddit_opportunities WHERE project_id = ? GROUP BY status', [p.id]).map((r) => [r.status, r.n]));
  // The 9:1 balance: of the replies posted, how many said what we do.
  const balance = ctx.db.get<{ posted: number; mentions: number }>(`SELECT COUNT(*) posted, COALESCE(SUM(mentions_us), 0) mentions FROM reddit_opportunities WHERE project_id = ? AND status = 'posted'`, [p.id])!;
  const subStats = new Map(ctx.db.all(`SELECT r.subreddit, COUNT(*) seen, SUM(CASE WHEN o.status IN ('new','accepted','posted','rejected') THEN 1 ELSE 0 END) drafted,
      SUM(CASE WHEN o.status = 'posted' THEN 1 ELSE 0 END) posted, SUM(CASE WHEN o.status = 'rejected' THEN 1 ELSE 0 END) rejected
    FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id WHERE o.project_id = ? GROUP BY lower(r.subreddit)`, [p.id]).map((r) => [String(r.subreddit).toLowerCase(), r]));
  return {
    id: p.id as number, name: p.name as string, offers: p.offers as string, keywords: json<string[]>(p.keywords, []), style: p.style as string,
    lookback_days: p.lookback_days, scan_every_hours: p.scan_every_hours, min_score: p.min_score, daily_draft_cap: p.daily_draft_cap,
    per_subreddit_daily_cap: p.per_subreddit_daily_cap, active: !!p.active, auto_scan: !!p.auto_scan, last_scan_at: p.last_scan_at ?? null,
    search_queries: json<string[]>(p.search_queries, []), discovered_at: p.discovered_at ?? null,
    subreddits: subs.map((s) => ({ ...subredditJson(s), stats: (({ seen = 0, drafted = 0, posted = 0, rejected = 0 }) => ({ seen, drafted, posted, rejected }))(subStats.get(String(s.subreddit).toLowerCase()) ?? {}) })),
    account_ids: accounts, counts, balance,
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
