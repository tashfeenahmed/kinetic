/**
 * Reddit content script. Reddit only serves its pages to real browsers now (public JSON, RSS and
 * the API are closed to servers), so this reads the same HTML the page itself loads, from the
 * logged-in tab, at the server's page pace. It never posts: "Open & fill" types a reply into the
 * box and a person clicks Comment.
 */
import type { Rec } from '../../../server/src/companion/protocol.ts';
import { isChallengePage, parseListingHtml, parseSearchHtml, parseThreadHtml, type RedditPost } from '../../../server/src/companion/parsers/redditHtml.ts';
import { humanClick, showBanner, waitFor } from '../lib/dom.ts';
import { humanDelay, humanScroll, sleep } from '../lib/pacing.ts';
import { registerSite, type Handler, type TaskCtx } from '../lib/runner.ts';
import { SafetyError } from '../lib/safety.ts';

const BASE = 'https://www.reddit.com';
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const subName = (s: string) => s.replace(/^https?:\/\/[^/]*reddit\.com/i, '').replace(/^\/?r\//i, '').replace(/[/?#].*$/, '').trim();

/** Who this browser is logged in as (null when logged out). /user/me/ redirects to the profile. */
async function whoAmI(): Promise<string | null> {
  try {
    const res = await fetch(`${BASE}/user/me/`, { credentials: 'include', redirect: 'follow' });
    const m = /\/user\/([A-Za-z0-9_-]{3,30})\/?/.exec(res.url);
    return m && m[1]!.toLowerCase() !== 'me' ? m[1]! : null;
  } catch { return null; }
}

/** A Reddit page as HTML, from this logged-in tab. Captchas and rate limits stop the task safely. */
async function page(path: string): Promise<{ status: number; html: string }> {
  const url = path.startsWith('http') ? path : BASE + path;
  const res = await fetch(url, { credentials: 'include', headers: { accept: 'text/html' } });
  if (res.status === 429) throw new SafetyError('rate_limited', 'Reddit asked this browser to slow down (HTTP 429).', url);
  const html = await res.text();
  if (isChallengePage(html)) throw new SafetyError('challenge', 'Reddit asked this browser to prove it is human. Open reddit.com in this browser, solve it, then resume.', url);
  if (res.redirected && /\/login/.test(res.url)) throw new SafetyError('logged_out', 'You are not logged in to Reddit in this browser.', url);
  return { status: res.status, html };
}

/** Old record shape of the Reddit phantoms (tables, watchers). */
const postRecord = (p: RedditPost): Rec => ({
  title: p.title, author: p.author, authorUrl: p.author ? `${BASE}/user/${p.author}/` : '', subreddit: p.subreddit, postUrl: p.permalink,
  url: p.link, score: p.score, comments: p.comments, flair: p.flair, text: p.body, createdAt: p.postedAt,
});

/** The page this tab is showing, once Reddit has rendered it (like a person opening it). */
async function shownPage(selector: string): Promise<string> {
  await waitFor(selector, 15_000);
  await sleep(humanDelay([900, 1800]));
  // Look around a little, like a person reading the page (only when it is on screen: a hidden tab doesn't render).
  if (!document.hidden) await humanScroll({ steps: 2 + Math.floor(Math.random() * 3) });
  return document.documentElement.outerHTML;
}

/** Why a page showed nothing, for the activity feed. */
const emptyNote = () => `the page showed no posts (title: "${document.title.slice(0, 80)}")`;

/**
 * Reads a feed page after page until `onPage` says enough. The first page is the one open in
 * this tab; further pages are the "more posts" the page itself loads when you scroll.
 */
async function readFeed(ctx: TaskCtx, startUrl: string, maxPages: number, onPage: (posts: RedditPost[]) => Promise<boolean>, firstHtml?: string) {
  let url: string | null = startUrl;
  for (let n = 0; url && n < maxPages; n++) {
    const { status, html } = n === 0 && firstHtml ? { status: 200, html: firstHtml } : await page(url);
    if (n > 0 && !document.hidden) await humanScroll({ steps: 2 + Math.floor(Math.random() * 3) });
    if (status === 404 || status === 403) throw new Error(`Reddit would not show ${startUrl} (HTTP ${status}). The subreddit may be private, banned or misspelt.`);
    const { posts, nextUrl } = parseListingHtml(html);
    const more = await onPage(posts);
    await ctx.progress(`Read ${n + 1} page${n ? 's' : ''}`, ctx.collected);
    if (!more || !posts.length) return;
    url = nextUrl;
    if (url) await ctx.pageWait();
  }
}

const handlers: Record<string, Handler> = {
  /** Kinetic's Reddit section: new posts of one subreddit since a date. */
  'reddit.scan_subreddit': async (ctx) => {
    const sub = subName(str(ctx.task.params.subreddit));
    if (!sub) throw new Error('No subreddit given');
    const since = Date.parse(str(ctx.task.params.since)) || Date.now() - 7 * 86_400_000;
    const redditUser = await whoAmI();
    // The worker opened /r/<sub>/new/ in this tab: read what is on screen first.
    const onIt = location.pathname.toLowerCase().startsWith(`/r/${sub.toLowerCase()}/`);
    const first = onIt ? await shownPage('shreddit-post, faceplate-partial[slot="load-after"]') : undefined;
    let seen = 0;
    await readFeed(ctx, `/r/${encodeURIComponent(sub)}/new/`, Number(ctx.task.params.maxPages ?? 8), async (posts) => {
      seen += posts.length;
      const fresh = posts.filter((p) => !p.postedAt || Date.parse(p.postedAt) >= since);
      if (fresh.length) await ctx.results(fresh.map((p) => ({ type: 'post', ...p })));
      // Newest first: once a page reaches back past `since`, the rest is older.
      return fresh.length === posts.length;
    }, first);
    await ctx.complete({ status: 'done', result: { redditUser, ...(seen ? {} : { note: onIt ? emptyNote() : 'no posts' }) } });
  },

  /** Kinetic's Reddit section: a search across all of Reddit for a phrase people use when they need the offer. */
  'reddit.search_posts': async (ctx) => {
    const q = str(ctx.task.params.query);
    if (!q) throw new Error('No search phrase given');
    const since = Date.parse(str(ctx.task.params.since)) || Date.now() - 7 * 86_400_000;
    // The worker opened the search in this tab (most relevant of the past week): read the results on screen.
    const onIt = location.pathname.startsWith('/search');
    let html: string;
    if (onIt) html = await shownPage('[data-testid="post-title"], [data-testid="search-no-results"], search-telemetry-tracker');
    else {
      const r = await page(`/search/?q=${encodeURIComponent(q)}&type=posts&sort=relevance&t=week`);
      if (r.status >= 400) throw new Error(`Reddit search failed (HTTP ${r.status})`);
      html = r.html;
    }
    const posts = parseSearchHtml(html).filter((p) => !p.postedAt || Date.parse(p.postedAt) >= since);
    if (posts.length) await ctx.results(posts.map((p) => ({ type: 'post', ...p })));
    await ctx.complete({ status: 'done', result: { redditUser: await whoAmI() } });
  },

  /** Kinetic's Reddit section: a thread with its comments, to decide who to answer. */
  'reddit.read_thread': async (ctx) => {
    const url = str(ctx.task.target.url);
    // The worker opened the thread in this tab: read it as shown, scrolling through the comments.
    const id = /\/comments\/([a-z0-9]+)/i.exec(url)?.[1];
    const onIt = !!id && location.pathname.includes(`/comments/${id}`);
    let html: string;
    if (onIt) html = await shownPage('shreddit-post');
    else {
      const r = await page(url);
      if (r.status === 404) throw new Error('The thread no longer exists');
      html = r.html;
    }
    const { post, comments } = parseThreadHtml(html);
    if (!post) throw new Error('Could not read the thread (the page layout may have changed)');
    await ctx.results([{ type: 'thread', post, comments }]);
    await ctx.complete({ status: 'done', result: { redditUser: await whoAmI() } });
  },

  /** Which Reddit account this browser is logged in to (Accounts in Kinetic). */
  'reddit.whoami': async (ctx) => {
    await ctx.complete({ status: 'done', result: { redditUser: await whoAmI() } });
  },

  /** Open & fill: types the approved reply into the right box. The person checks it and clicks Comment. */
  'reddit.fill_reply': fillReply,

  // ---- automations (tables) ----
  'reddit.subreddit_posts': async (ctx) => {
    const sub = subName(str(ctx.task.params.subreddit));
    if (!sub) throw new Error('Give a subreddit, e.g. "sales"');
    const sort = ['new', 'hot', 'top', 'rising'].includes(str(ctx.task.params.sort)) ? str(ctx.task.params.sort) : 'new';
    const t = sort === 'top' ? `?t=${encodeURIComponent(str(ctx.task.params.time) || 'week')}` : '';
    await readFeed(ctx, `/r/${encodeURIComponent(sub)}/${sort}/${t}`, 60, async (posts) => (await ctx.results(posts.map(postRecord))).keepGoing);
    await ctx.complete({ status: 'done' });
  },

  'reddit.post_commenters': async (ctx) => {
    const url = str(ctx.task.target.url);
    const { html } = await page(url);
    const { post, comments } = parseThreadHtml(html);
    const postUrl = post?.permalink ?? url;
    await ctx.results(comments.filter((c) => c.author && c.author !== '[deleted]').map((c) => ({
      author: c.author, authorUrl: `${BASE}/user/${c.author}/`, text: c.body, score: c.score, permalink: c.permalink, postUrl, createdAt: c.postedAt,
    })));
    await ctx.complete({ status: 'done' });
  },
};

// ---- Open & fill ------------------------------------------------------------------

/** querySelector that also looks inside open shadow roots (Reddit's web components). */
function deepQuery<T extends Element>(selector: string, root: ParentNode = document): T | null {
  const direct = root.querySelector<T>(selector);
  if (direct) return direct;
  for (const el of root.querySelectorAll('*')) {
    const sr = (el as HTMLElement).shadowRoot;
    if (sr) { const hit = deepQuery<T>(selector, sr); if (hit) return hit; }
  }
  return null;
}

const banner = showBanner;

/** The editable reply box that is open on the page (Reddit's composer is a contenteditable editor). */
const editor = (root: ParentNode = document) =>
  deepQuery<HTMLElement>('shreddit-composer [contenteditable="true"], [contenteditable="true"][role="textbox"], div[contenteditable="true"][data-lexical-editor="true"]', root);

async function openComposer(replyTo: string): Promise<HTMLElement | null> {
  if (/^t1_/.test(replyTo)) {
    const comment = await waitFor<HTMLElement>(`shreddit-comment[thingid="${replyTo}"]`, 15_000);
    if (!comment) return null;
    comment.scrollIntoView({ block: 'center', behavior: 'smooth' });
    await sleep(humanDelay([700, 1400]));
    const actions = comment.querySelector<HTMLElement>('[slot="actionRow"]') ?? comment;
    const btn = [...actions.querySelectorAll<HTMLElement>('button, faceplate-tracker button')]
      .find((b) => /^\s*reply\s*$/i.test(b.innerText || b.getAttribute('aria-label') || '')) ?? deepQuery<HTMLElement>('button[aria-label="Reply" i]', actions);
    if (!btn) return null;
    await humanClick(btn);
    return waitFor(() => editor(comment) ?? editor(), 10_000);
  }
  // Reply to the post: the "Join the conversation" box at the top of the comments.
  const trigger = await waitFor<HTMLElement>(() => deepQuery('comment-composer-host faceplate-textarea-input, comment-composer-host [placeholder], [data-testid="trigger-button"], faceplate-textarea-input[placeholder*="conversation" i]'), 15_000);
  if (trigger) { trigger.scrollIntoView({ block: 'center', behavior: 'smooth' }); await sleep(humanDelay([500, 1000])); await humanClick(trigger); }
  return waitFor(() => editor(), 10_000);
}

function typeInto(el: HTMLElement, text: string): boolean {
  el.focus();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.forEach((line, i) => {
    if (i > 0) document.execCommand('insertParagraph');
    if (line) document.execCommand('insertText', false, line);
  });
  const got = (el.innerText || el.textContent || '').replace(/\s+/g, ' ');
  return got.includes(text.replace(/\s+/g, ' ').slice(0, 40));
}

async function fillReply(ctx: TaskCtx) {
  const text = str(ctx.task.params.text);
  const replyTo = str(ctx.task.params.replyTo) || 'post';
  const want = str(ctx.task.params.username);
  await waitFor('shreddit-post, shreddit-comment', 20_000);
  await sleep(humanDelay([1200, 2200]));
  const me = await whoAmI();
  if (!me) throw new SafetyError('logged_out', 'You are not logged in to Reddit in this browser.', location.href);
  if (want && me.toLowerCase() !== want.toLowerCase()) {
    banner(`Kinetic did not fill the reply: this browser is logged in as u/${me}, but the reply is meant for u/${want}.`, 'warn', text);
    throw new Error(`This browser is logged in as u/${me}, not u/${want}`);
  }
  const before = new Set([...document.querySelectorAll('shreddit-comment')].map((c) => c.getAttribute('thingid')));
  const box = await openComposer(replyTo);
  const filled = !!box && typeInto(box, text);
  if (filled) banner(`Kinetic filled your reply as u/${me}. Read it, edit if you like, then click Comment.`, 'info');
  else banner('Kinetic could not open the reply box on this page. Copy the reply and paste it yourself.', 'warn', text);

  // Watch for the person posting it, to mark it posted in Kinetic.
  const until = Date.now() + 6 * 60_000;
  while (Date.now() < until && !ctx.aborted) {
    await sleep(4000);
    const mine = [...document.querySelectorAll('shreddit-comment')].find((c) => (c.getAttribute('author') || '').toLowerCase() === me.toLowerCase() && !before.has(c.getAttribute('thingid')));
    if (mine) {
      const link = mine.getAttribute('permalink') || '';
      await ctx.complete({ status: 'done', result: { redditUser: me, filled, postedUrl: link ? new URL(link, BASE).href : location.href } });
      return;
    }
    if (Math.random() < 0.15) await ctx.progress(filled ? 'Waiting for you to click Comment' : 'Waiting for you to paste the reply');
  }
  await ctx.complete({ status: 'done', result: { redditUser: me, filled } });
}

/** Reddit's check shows on the pages we read, not necessarily on the tab itself: fetch one and look. */
async function stillBlocked(url?: string): Promise<boolean> {
  try {
    const res = await fetch(url && url.startsWith(BASE) ? url : `${BASE}/`, { credentials: 'include', headers: { accept: 'text/html' } });
    if (res.status === 429 || res.status === 403) return true;
    return isChallengePage(await res.text()) || /prove your humanity/i.test(document.title);
  } catch { return true; }
}

registerSite('reddit', handlers, { stillBlocked });
