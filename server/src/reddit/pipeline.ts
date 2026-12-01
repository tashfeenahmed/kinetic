/**
 * The Reddit section's background pass (every minute):
 *   scan due projects → triage new posts → read the best threads → draft replies.
 * Every post is judged once per project. Nothing is posted: drafts wait for a person.
 */
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';
import { aiReady } from '../agent/llm.ts';
import { checkAccounts, scheduleScans, queueThreadRead, startScan } from './scan.ts';
import { closing, draftReply, editDraft, opening, planDiscovery, sameClosing, sameOpening, triagePosts, voiceSample, type ProjectBrief } from './ai.ts';
import { logEvent, ourUsernames, redditSettings, threadOf, REJECT_REASONS } from './store.ts';
import { showing } from './live.ts';
import { agentModel } from '../agent/llm.ts';

/** The model's short name for status lines ("anthropic/claude-haiku-5.5" -> "claude-haiku-5.5"). */
const modelName = (ctx: Ctx, workspaceId: number) => { const m = redditSettings(ctx, workspaceId).model || (ctx.gtm ? agentModel(ctx.gtm.settings) : ''); return m.split('/').pop() || 'the model'; };

const TRIAGE_BATCH = 15;
const TRIAGE_BATCHES_PER_TICK = 6;
const DRAFTS_PER_TICK = 4;
/** Triage lets a little more through than the final bar; the full thread decides. */
const TRIAGE_MARGIN = 15;
/** A thread read this long ago is read again before drafting. */
const THREAD_FRESH_MS = 6 * 3_600_000;

const ticking = new WeakSet<Ctx>();

export async function redditTick(ctx: Ctx): Promise<void> {
  if (ticking.has(ctx)) return;
  ticking.add(ctx);
  try {
    const now = ctx.now();
    const projects = ctx.db.all(`SELECT * FROM reddit_projects WHERE active = 1`);
    const ai = !!ctx.gtm && aiReady(ctx.gtm.settings);
    // Discovery first, so a new project has subreddits and searches before its first scan.
    if (ai) for (const p of projects) await discover(ctx, p, now).catch((e) => ctx.log.warn({ project: p.id, err: e?.message }, 'reddit discovery failed'));
    for (const p of projects) { addFoundSubreddits(ctx, p, now); retireQuietSubreddits(ctx, p); }
    scheduleScans(ctx, now);
    // Workspaces using the Reddit section learn which account each browser is logged in to.
    for (const w of ctx.db.all('SELECT DISTINCT workspace_id FROM reddit_projects')) checkAccounts(ctx, w.workspace_id, now);
    if (!ai) {
      // Without a model, posts wait in triage; the page says what to set up.
      for (const p of projects) prefilter(ctx, p, now);
      return;
    }
    for (const p of ctx.db.all(`SELECT * FROM reddit_projects WHERE active = 1`)) {
      prefilter(ctx, p, now);
      await triage(ctx, p, now);
      queueReads(ctx, p, now);
      await drafts(ctx, p, now);
      await retryIfEmpty(ctx, p, now).catch((e) => ctx.log.warn({ project: p.id, err: e?.message }, 'reddit retry failed'));
    }
  } finally {
    ticking.delete(ctx);
  }
}

const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function skip(ctx: Ctx, oppId: number, reason: string, now: Date) {
  ctx.db.run(`UPDATE reddit_opportunities SET status = 'skipped', skip_reason = ?, updated_at = ? WHERE id = ?`, [reason, now.toISOString(), oppId]);
}

/** Cheap checks before any model call: age, deleted authors, our own posts, repeats and cross-posts. */
export function prefilter(ctx: Ctx, p: Row, now: Date) {
  const ours = ourUsernames(ctx, p.workspace_id);
  const rows = ctx.db.all(`SELECT o.id, r.title, r.author, r.posted_at, r.id AS post_row FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status = 'triage' AND o.skip_reason IS NULL`, [p.id]);
  const oldest = now.getTime() - Number(p.lookback_days || 7) * 86_400_000;
  for (const r of rows) {
    const author = String(r.author || '');
    if (!author || author === '[deleted]') { skip(ctx, r.id, 'The author deleted their account', now); continue; }
    const sub = ctx.db.get('SELECT subreddit FROM reddit_posts WHERE id = ?', [r.post_row])?.subreddit ?? '';
    if (/^u_/i.test(sub)) { skip(ctx, r.id, 'Posted on a personal profile, not in a community', now); continue; }
    if (ours.has(author.toLowerCase())) { skip(ctx, r.id, 'Posted by one of your accounts', now); continue; }
    if (r.posted_at && Date.parse(r.posted_at) < oldest) { skip(ctx, r.id, `Older than ${p.lookback_days} days`, now); continue; }
    // The same question posted again (or cross-posted) is shown once: the first one seen stays.
    const twins = ctx.db.all(`SELECT o.id, r.title FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
      WHERE o.project_id = ? AND o.id < ? AND o.status != 'skipped' AND (lower(r.author) = lower(?) OR r.title = ?)`, [p.id, r.id, author, r.title]);
    if (twins.some((t) => normTitle(t.title) === normTitle(r.title))) { skip(ctx, r.id, 'Same question as one already in the queue', now); continue; }
  }
}

export function briefOf(ctx: Ctx, p: Row): ProjectBrief {
  // Accepted and posted ones, plus posts a person asked to draft anyway: what the team wants more of.
  const accepted = ctx.db.all(`SELECT r.title FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND (o.status IN ('accepted','posted') OR (o.forced = 1 AND o.status NOT IN ('rejected'))) ORDER BY COALESCE(o.decided_at, o.updated_at) DESC LIMIT 10`, [p.id]).map((x) => x.title as string);
  const rejected = ctx.db.all(`SELECT r.title, o.reject_reason, o.reject_note FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status = 'rejected' AND o.reject_reason != 'bad_draft' ORDER BY o.decided_at DESC LIMIT 12`, [p.id])
    .map((x) => ({ title: x.title as string, reason: [REJECT_REASONS[x.reject_reason] ?? x.reject_reason, x.reject_note].filter(Boolean).join(': ') }));
  let keywords: string[] = [];
  try { keywords = JSON.parse(p.keywords || '[]'); } catch { /* none */ }
  return { name: p.name, offers: p.offers, keywords, style: p.style, accepted, rejected };
}

async function triage(ctx: Ctx, p: Row, now: Date) {
  const brief = briefOf(ctx, p);
  const model = redditSettings(ctx, p.workspace_id).model;
  // Likely needs first: watched subreddits, then posts whose title sounds like a request or names the project's signals.
  const words = ['help', 'looking for', 'hire', 'recommend', 'how do i', 'how to', 'anyone', 'need', 'automate', 'best way', ...brief.keywords.map((k) => k.toLowerCase())]
    .filter((w) => w.length >= 3).slice(0, 30);
  const likely = words.map(() => `(CASE WHEN lower(r.title) LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`).join(' + ') || '0';
  const like = words.map((w) => `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
  for (let b = 0; b < TRIAGE_BATCHES_PER_TICK; b++) {
    const rows = ctx.db.all(`SELECT o.id, r.subreddit, r.title, r.body, r.posted_at, r.comment_count,
        EXISTS (SELECT 1 FROM reddit_project_subreddits s WHERE s.project_id = o.project_id AND s.subreddit = r.subreddit AND s.removed = 0) AS watched,
        (${likely}) AS hits
      FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
      WHERE o.project_id = ? AND o.status = 'triage' ORDER BY watched DESC, hits DESC, r.posted_at DESC LIMIT ?`, [...like, p.id, TRIAGE_BATCH]);
    if (!rows.length) return;
    const judge = (list: Row[]) => showing(p.id, `Judging ${list.length} new post${list.length === 1 ? '' : 's'} with ${modelName(ctx, p.workspace_id)}`, () => triagePosts(ctx.gtm!.settings, brief, list.map((r, i) => ({
      i, subreddit: r.subreddit, title: r.title, body: r.body, comments: r.comment_count,
      ageHours: r.posted_at ? Math.max(0, Math.round((now.getTime() - Date.parse(r.posted_at)) / 3_600_000)) : 0,
    })), model));
    // A model that fumbles a batch gets two smaller ones; a post it still can't judge is left for the next pass.
    const done: { row: Row; res: { score: number; intent: string; reason: string } }[] = [];
    const run = async (list: Row[], depth: number): Promise<void> => {
      try {
        const out = await judge(list);
        const byI = new Map(out.map((r) => [r.i, r]));
        list.forEach((row, i) => { const res = byI.get(i); if (res) done.push({ row, res }); });
      } catch (e: any) {
        if (depth < 2 && list.length > 3) { const mid = Math.ceil(list.length / 2); await run(list.slice(0, mid), depth + 1); await run(list.slice(mid), depth + 1); return; }
        ctx.log.warn({ project: p.id, err: e?.message }, 'reddit triage failed');
        logEvent(ctx, p.workspace_id, p.id, 'error', `Could not judge ${list.length} post${list.length === 1 ? '' : 's'} (${e?.message ?? e}). Trying again shortly.`);
      }
    };
    await run(rows, 0);
    if (!done.length) return;
    const iso = now.toISOString();
    const keep = (x: { score: number; intent: string }) => x.score >= Number(p.min_score) - TRIAGE_MARGIN && !['showcase', 'self_promotion'].includes(x.intent);
    ctx.db.tx(() => {
      for (const { row, res } of done) {
        ctx.db.run(`UPDATE reddit_opportunities SET status = ?, score = ?, intent = ?, reason = ?, updated_at = ? WHERE id = ?`,
          [keep(res) ? 'reading' : 'not_relevant', res.score, res.intent, res.reason, iso, row.id]);
      }
    });
    const kept = done.filter((x) => keep(x.res)).length;
    logEvent(ctx, p.workspace_id, p.id, 'triage', `Judged ${done.length} post${done.length === 1 ? '' : 's'}: ${kept ? `${kept} worth reading in full` : 'none look like someone who needs you'}`);
  }
}

/** Start of "today" for caps (UTC). */
const dayStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();

/** Drafts written today that reached the review queue (threads read and judged not worth a reply don't use up the day). */
function draftedToday(ctx: Ctx, projectId: number, now: Date, subreddit?: string): number {
  return ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.drafted_at >= ? AND o.status IN ('new','accepted','posted','rejected') ${subreddit ? 'AND r.subreddit = ?' : ''}`, subreddit ? [projectId, dayStart(now), subreddit] : [projectId, dayStart(now)])!.n;
}

/** Best triaged posts get their thread read, within the project's daily caps. */
function queueReads(ctx: Ctx, p: Row, now: Date) {
  // Reads already under way count against today's cap too.
  const openRead = `EXISTS (SELECT 1 FROM companion_tasks t WHERE t.kind = 'reddit.read_thread' AND t.status IN ('pending','leased') AND json_extract(t.params, '$.postRowId') = o.post_id)`;
  const inFlight = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities o WHERE o.project_id = ? AND (o.status = 'drafting' OR (o.status = 'reading' AND ${openRead}))`, [p.id])!.n;
  let room = Number(p.daily_draft_cap) - draftedToday(ctx, p.id, now) - inFlight;
  if (room <= 0) return;
  const rows = ctx.db.all(`SELECT o.id AS opp_id, o.post_id, r.subreddit, r.permalink, r.thread, r.thread_read_at FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status = 'reading' AND NOT ${openRead} ORDER BY o.score DESC, r.posted_at DESC LIMIT 50`, [p.id]);
  const perSub = new Map<string, number>();
  for (const r of rows) {
    if (room <= 0) break;
    const sub = String(r.subreddit).toLowerCase();
    if (!perSub.has(sub)) {
      const flying = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
        WHERE o.project_id = ? AND r.subreddit = ? AND (o.status = 'drafting' OR (o.status = 'reading' AND ${openRead}))`, [p.id, r.subreddit])!.n;
      perSub.set(sub, draftedToday(ctx, p.id, now, r.subreddit) + flying);
    }
    if (perSub.get(sub)! >= Number(p.per_subreddit_daily_cap)) continue;
    perSub.set(sub, perSub.get(sub)! + 1);
    room--;
    const fresh = r.thread && r.thread_read_at && now.getTime() - Date.parse(r.thread_read_at) < THREAD_FRESH_MS;
    if (fresh) ctx.db.run(`UPDATE reddit_opportunities SET status = 'drafting', updated_at = ? WHERE id = ?`, [now.toISOString(), r.opp_id]);
    else queueThreadRead(ctx, { id: r.post_id, permalink: r.permalink, workspace_id: p.workspace_id }, now);
  }
}

/** Another of our accounts is in the thread, or another project already took it. */
function threadTaken(ctx: Ctx, opp: Row, thread: ReturnType<typeof threadOf>): string | null {
  const ours = ourUsernames(ctx, opp.workspace_id);
  const mine = thread?.comments.find((c) => ours.has(c.author.toLowerCase()));
  if (mine) return `u/${mine.author} (one of your accounts) already replied in this thread`;
  const other = ctx.db.get(`SELECT p.name FROM reddit_opportunities o JOIN reddit_projects p ON p.id = o.project_id
    WHERE o.post_id = ? AND o.id != ? AND o.status IN ('accepted','posted')`, [opp.post_id, opp.id]);
  if (other) return `Project "${other.name}" is already replying in this thread`;
  return null;
}

/** Picks the account to post from: linked to the project, logged in somewhere, under today's cap, with history in the subreddit first. */
export function pickAccount(ctx: Ctx, p: Row, subreddit: string, now: Date): Row | null {
  const linked = ctx.db.all('SELECT account_id FROM reddit_project_accounts WHERE project_id = ?', [p.id]).map((r) => r.account_id as number);
  const accounts = ctx.db.all(`SELECT * FROM reddit_accounts WHERE workspace_id = ? AND active = 1 ${linked.length ? `AND id IN (${linked.map(() => '?').join(',')})` : ''}`, [p.workspace_id, ...linked]);
  const scored = accounts.map((a) => {
    const today = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities WHERE account_id = ? AND status IN ('accepted','posted') AND decided_at >= ?`, [a.id, dayStart(now)])!.n;
    const inSub = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id WHERE o.account_id = ? AND o.status = 'posted' AND r.subreddit = ?`, [a.id, subreddit])!.n;
    return { a, today, inSub, room: Number(a.daily_cap) - today };
  });
  scored.sort((x, y) => Number(y.room > 0) - Number(x.room > 0) || y.inSub - x.inSub || x.today - y.today);
  return scored[0]?.a ?? null;
}

/** Recent drafts of the project (point + opening), newest first. */
function recentDrafts(ctx: Ctx, projectId: number) {
  return ctx.db.all(`SELECT id, angle, draft, mentions_us FROM reddit_opportunities WHERE project_id = ? AND draft IS NOT NULL AND status != 'not_relevant' ORDER BY drafted_at DESC LIMIT 20`, [projectId])
    .map((r) => ({ id: r.id as number, angle: String(r.angle || ''), opening: opening(String(r.draft || '')), closing: closing(String(r.draft || '')), draft: String(r.draft || ''), mentions: !!r.mentions_us }));
}

export async function draftOne(ctx: Ctx, p: Row, oppId: number, now: Date, hint?: string): Promise<Row> {
  const opp = ctx.db.get('SELECT * FROM reddit_opportunities WHERE id = ?', [oppId])!;
  const post = ctx.db.get('SELECT * FROM reddit_posts WHERE id = ?', [opp.post_id])!;
  const thread = threadOf(post);
  const iso = now.toISOString();
  if (!thread) throw new Error('The thread has not been read yet');
  const taken = threadTaken(ctx, opp, thread);
  if (taken) {
    skip(ctx, opp.id, taken, now);
    return ctx.db.get('SELECT * FROM reddit_opportunities WHERE id = ?', [opp.id])!;
  }
  const sub = ctx.db.get('SELECT * FROM reddit_project_subreddits WHERE project_id = ? AND subreddit = ?', [p.id, post.subreddit]);
  const recent = recentDrafts(ctx, p.id).filter((r) => r.id !== opp.id);
  // The 9:1 balance: at most one reply in ten says what we do.
  const badDrafts = ctx.db.all(`SELECT draft, reject_note FROM reddit_opportunities WHERE project_id = ? AND status = 'rejected' AND reject_reason = 'bad_draft' AND draft IS NOT NULL ORDER BY decided_at DESC LIMIT 5`, [p.id])
    .map((r) => ({ draft: String(r.draft), note: String(r.reject_note || '') }));
  const input = {
    brief: briefOf(ctx, p), subreddit: post.subreddit, rules: sub?.rules ?? '', promoPolicy: sub?.promo_policy ?? 'unknown', thread, permalink: post.permalink,
    ourUsernames: [...ourUsernames(ctx, p.workspace_id)], recent, badDrafts, hint, forced: !!opp.forced, model: redditSettings(ctx, p.workspace_id).model,
  };
  let res = await showing(p.id, `Reading "${String(post.title).slice(0, 60)}" in r/${post.subreddit} and writing a reply (${modelName(ctx, p.workspace_id)})`, () => draftReply(ctx.gtm!.settings, input));
  // One redraft when it opens like a recent reply.
  const twinStart = res.relevant ? recent.find((r) => sameOpening(r.draft, res.draft)) : undefined;
  const twinEnd = res.relevant ? recent.find((r) => sameClosing(r.draft, res.draft)) : undefined;
  if (twinStart || twinEnd) {
    const fix = [
      twinStart && `Do not open like "${twinStart.opening}". Start differently, with something specific to this thread.`,
      twinEnd && `Do not end like "${twinEnd.closing}". Keep the offer, but word it differently and tie it to this person's problem.`,
    ].filter(Boolean).join(' ');
    const searched = res.searches;
    res = await showing(p.id, `Rewriting the reply to "${String(post.title).slice(0, 60)}" so it doesn't repeat earlier ones`, () => draftReply(ctx.gtm!.settings, { ...input, hint: [hint, fix].filter(Boolean).join(' ') }));
    res.searches = [...searched, ...res.searches];
  }
  if (res.searches.length) logEvent(ctx, p.workspace_id, p.id, 'search', `Searched the web for "${post.title.slice(0, 60)}": ${res.searches.map((q) => `"${q}"`).join(', ')}`);

  let good = !!res.draft && ((res.relevant && res.score >= Number(p.min_score)) || !!opp.forced);
  // Editing pass: rewrite what reads as AI-written, in the voice of the thread.
  if (good) {
    const replyingTo = res.replyTo === 'post' ? `the post by u/${thread.post.author}` : `u/${thread.comments.find((c) => c.commentId === res.replyTo)?.author}: ${thread.comments.find((c) => c.commentId === res.replyTo)?.body ?? ''}`;
    const edited = await showing(p.id, `Editing the reply to "${String(post.title).slice(0, 60)}" so it reads like a person wrote it`, () => editDraft(ctx.gtm!.settings, {
      draft: res.draft, post: { title: thread.post.title, body: thread.post.body }, sample: voiceSample(thread, [...ourUsernames(ctx, p.workspace_id)]),
      style: briefOf(ctx, p).style, replyingTo, model: redditSettings(ctx, p.workspace_id).model,
    }));
    res.draft = edited.draft;
    good = !!res.draft;
  }
  const target = res.replyTo === 'post' ? null : thread.comments.find((c) => c.commentId === res.replyTo) ?? null;
  const account = good ? (opp.account_id ? ctx.db.get('SELECT * FROM reddit_accounts WHERE id = ?', [opp.account_id]) : pickAccount(ctx, p, post.subreddit, now)) : null;
  ctx.db.update('reddit_opportunities', opp.id, {
    status: good ? 'new' : 'not_relevant', score: res.score, reason: [res.reason, res.whyThisPerson].filter(Boolean).join(' '),
    reply_to: res.replyTo, reply_to_author: target?.author ?? thread.post.author, reply_to_permalink: target?.permalink || post.permalink,
    draft: res.draft || null, angle: res.angle || null, offer_fit: res.offerFit || null, mentions_us: res.mentionsUs ? 1 : 0, account_id: account?.id ?? opp.account_id ?? null, drafted_at: iso, error: null, updated_at: iso,
  });
  logEvent(ctx, p.workspace_id, p.id, good ? 'draft' : 'skip', good
    ? `Drafted a reply to u/${target?.author ?? thread.post.author} in r/${post.subreddit}: "${post.title.slice(0, 80)}"`
    : `Read "${post.title.slice(0, 80)}" in r/${post.subreddit}: not worth a reply (${res.reason.slice(0, 120)})`);
  return ctx.db.get('SELECT * FROM reddit_opportunities WHERE id = ?', [opp.id])!;
}

async function drafts(ctx: Ctx, p: Row, now: Date) {
  const rows = ctx.db.all(`SELECT o.id FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status = 'drafting' AND r.thread IS NOT NULL ORDER BY o.score DESC LIMIT ?`, [p.id, DRAFTS_PER_TICK]);
  for (const r of rows) {
    try {
      await draftOne(ctx, p, r.id, now);
    } catch (e: any) {
      ctx.db.run(`UPDATE reddit_opportunities SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`, [String(e?.message ?? e).slice(0, 300), now.toISOString(), r.id]);
    }
  }
}

/** After a reject: a subreddit the team keeps rejecting is muted for the project (they can unmute it). */
export function maybeMute(ctx: Ctx, projectId: number, subreddit: string) {
  const s = ctx.db.get<{ total: number; rejected: number }>(`SELECT COUNT(*) total, SUM(CASE WHEN o.status = 'rejected' AND o.reject_reason != 'bad_draft' THEN 1 ELSE 0 END) rejected
    FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id WHERE o.project_id = ? AND r.subreddit = ? AND o.status IN ('accepted','posted','rejected')`, [projectId, subreddit])!;
  if (s.total >= 6 && s.rejected / s.total >= 0.85) {
    ctx.db.run(`UPDATE reddit_project_subreddits SET muted_reason = ? WHERE project_id = ? AND subreddit = ? AND muted_reason IS NULL`,
      [`Muted: ${s.rejected} of the last ${s.total} drafts here were rejected`, projectId, subreddit]);
  }
}

// ---- discovery: Kinetic finds the subreddits, remembers them and keeps adding ----

/** Subreddits watched by a project at most (the rest of Reddit is covered by searches). */
export const MAX_WATCHED = 25;
const REPLAN_MS = 7 * 86_400_000;

const watched = (ctx: Ctx, projectId: number) => ctx.db.all('SELECT * FROM reddit_project_subreddits WHERE project_id = ?', [projectId]);

/** New projects get searches and starting subreddits from the model; every week the plan is refreshed with what worked. */
export async function discover(ctx: Ctx, p: Row, now: Date, force = false, retry = false) {
  if (!force && p.discovered_at && now.getTime() - Date.parse(p.discovered_at) < REPLAN_MS) return;
  const rows = watched(ctx, p.id);
  const productive = ctx.db.all(`SELECT r.subreddit, COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status IN ('accepted','posted') GROUP BY lower(r.subreddit) ORDER BY n DESC LIMIT 10`, [p.id]).map((r) => r.subreddit as string);
  let tried: string[] = [];
  try { tried = JSON.parse(p.tried_queries || '[]'); } catch { /* none */ }
  const plan = await showing(p.id, retry ? 'Nothing fit yet: thinking up new searches and more subreddits' : 'Planning where to look: searches and subreddits', () => planDiscovery(ctx.gtm!.settings, briefOf(ctx, p), {
    watching: rows.filter((r) => !r.removed).map((r) => r.subreddit), removed: rows.filter((r) => r.removed).map((r) => r.subreddit), productive,
    tried: retry ? tried.slice(-30) : [],
  }, redditSettings(ctx, p.workspace_id).model));
  const iso = now.toISOString();
  ctx.db.tx(() => {
    if (plan.queries.length) ctx.db.update('reddit_projects', p.id, { search_queries: JSON.stringify(plan.queries) });
    ctx.db.update('reddit_projects', p.id, { discovered_at: iso });
    let room = MAX_WATCHED - rows.filter((r) => !r.removed && r.enabled).length;
    const added: string[] = [];
    for (const sub of plan.subreddits) {
      if (room <= 0) break;
      const r = ctx.db.run(`INSERT OR IGNORE INTO reddit_project_subreddits (project_id, subreddit, source, added_at) VALUES (?, ?, 'suggested', ?)`, [p.id, sub, iso]);
      if (r.changes) { room--; added.push(sub); }
    }
    logEvent(ctx, p.workspace_id, p.id, 'discover', `Planned ${plan.queries.length} searches${added.length ? ` and added ${added.map((x) => `r/${x}`).join(', ')}` : ''}`);
  });
}

/** A subreddit where a project's searches keep finding good posts becomes a watched one. */
export function addFoundSubreddits(ctx: Ctx, p: Row, now: Date) {
  const rows = ctx.db.all(`SELECT r.subreddit, COUNT(*) n FROM reddit_opportunities o JOIN reddit_posts r ON r.id = o.post_id
    WHERE o.project_id = ? AND o.status IN ('reading','drafting','new','accepted','posted')
      AND NOT EXISTS (SELECT 1 FROM reddit_project_subreddits s WHERE s.project_id = o.project_id AND s.subreddit = r.subreddit)
      AND r.subreddit NOT LIKE 'u\_%' ESCAPE '\\'
    GROUP BY lower(r.subreddit) HAVING n >= 2 ORDER BY n DESC`, [p.id]);
  let room = MAX_WATCHED - watched(ctx, p.id).filter((r) => !r.removed && r.enabled).length;
  for (const r of rows) {
    if (room-- <= 0) break;
    const res = ctx.db.run(`INSERT OR IGNORE INTO reddit_project_subreddits (project_id, subreddit, source, added_at) VALUES (?, ?, 'found', ?)`, [p.id, r.subreddit, now.toISOString()]);
    if (res.changes) logEvent(ctx, p.workspace_id, p.id, 'discover', `Now watching r/${r.subreddit}: ${r.n} good posts turned up there`);
  }
}

/** Subreddits Kinetic added that keep producing nothing worth a reply are retired (a person can bring them back). */
export function retireQuietSubreddits(ctx: Ctx, p: Row) {
  // Only posts that have been judged count: a subreddit is not retired while its posts still wait.
  const rows = ctx.db.all(`SELECT s.subreddit, SUM(CASE WHEN o.status NOT IN ('triage') THEN 1 ELSE 0 END) seen,
      SUM(CASE WHEN o.status IN ('reading','drafting','new','accepted','posted') OR o.forced = 1 THEN 1 ELSE 0 END) good
    FROM reddit_project_subreddits s LEFT JOIN reddit_posts r ON r.subreddit = s.subreddit AND r.workspace_id = ?
    LEFT JOIN reddit_opportunities o ON o.post_id = r.id AND o.project_id = s.project_id
    WHERE s.project_id = ? AND s.source != 'you' AND s.removed = 0 AND s.muted_reason IS NULL GROUP BY s.subreddit`, [p.workspace_id, p.id]);
  for (const r of rows) {
    if (r.seen >= 40 && !r.good) {
      ctx.db.run('UPDATE reddit_project_subreddits SET muted_reason = ? WHERE project_id = ? AND subreddit = ?', [`Retired: none of the last ${r.seen} posts fit`, p.id, r.subreddit]);
      logEvent(ctx, p.workspace_id, p.id, 'discover', `Stopped watching r/${r.subreddit}: none of ${r.seen} posts fit`);
    }
  }
}

/**
 * A scan that leaves nothing to review is tried again, like a person who keeps looking:
 * new search wording and more subreddits, up to the workspace's "try again" setting.
 */
export async function retryIfEmpty(ctx: Ctx, p: Row, now: Date) {
  if (!p.last_scan_at) return;
  if (ctx.db.get(`SELECT id FROM reddit_scans WHERE workspace_id = ? AND status = 'running'`, [p.workspace_id])) return;
  const scan = ctx.db.get(`SELECT s.* FROM reddit_scans s, json_each(s.project_ids) j WHERE s.workspace_id = ? AND j.value = ? ORDER BY s.id DESC LIMIT 1`, [p.workspace_id, p.id]);
  if (!scan || scan.status === 'running') return;
  // Wait until everything from that scan has been judged.
  const busy = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities WHERE project_id = ? AND status IN ('triage','reading','drafting')`, [p.id])!.n;
  if (busy) return;
  const found = ctx.db.get<{ n: number }>(`SELECT COUNT(*) n FROM reddit_opportunities WHERE project_id = ? AND drafted_at >= ? AND status IN ('new','accepted','posted')`, [p.id, scan.started_at])!.n;
  if (found) { if (p.empty_attempts) ctx.db.update('reddit_projects', p.id, { empty_attempts: 0 }); return; }
  if (scan.retried) return;
  const max = redditSettings(ctx, p.workspace_id).max_attempts;
  const attempt = Number(p.empty_attempts || 0) + 1;
  // This scan is settled either way: don't look at it again.
  ctx.db.run('UPDATE reddit_scans SET retried = 1 WHERE id = ?', [scan.id]);
  if (attempt >= max) {
    ctx.db.update('reddit_projects', p.id, { empty_attempts: attempt });
    logEvent(ctx, p.workspace_id, p.id, 'retry', `Nothing to review after ${attempt} ${attempt === 1 ? 'try' : 'tries'}. Kinetic looks again at the next scheduled scan.`);
    return;
  }
  let queries: string[] = [];
  let tried: string[] = [];
  try { queries = JSON.parse(p.search_queries || '[]'); tried = JSON.parse(p.tried_queries || '[]'); } catch { /* none */ }
  ctx.db.update('reddit_projects', p.id, { empty_attempts: attempt, tried_queries: JSON.stringify([...new Set([...tried, ...queries])].slice(-60)) });
  logEvent(ctx, p.workspace_id, p.id, 'retry', `Nothing to review yet. Trying again with new searches and more subreddits (try ${attempt + 1} of ${max}).`);
  await discover(ctx, ctx.db.get('SELECT * FROM reddit_projects WHERE id = ?', [p.id])!, now, true, true);
  startScan(ctx, p.workspace_id, now, [p.id]);
}
