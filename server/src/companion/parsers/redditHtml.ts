/**
 * Reddit page parsers for the HTML that www.reddit.com serves to a browser (the `shreddit-*`
 * web components). Pure string work, no DOM, so the extension and the server tests share it.
 * Public JSON and RSS no longer answer outside a logged-in browser, so pages are the source.
 */

const BASE = 'https://www.reddit.com';

export interface RedditPost {
  postId: string;          // t3_...
  subreddit: string;
  title: string;
  author: string;
  permalink: string;       // absolute
  link: string;            // outbound link for link posts, '' for text posts
  postedAt: string | null; // ISO
  comments: number;
  score: number;
  postType: string;
  body: string;            // text (a preview on listing pages, the full text on a thread page)
  flair: string;
  locked: boolean;
}

export interface RedditComment {
  commentId: string;       // t1_...
  parentId: string | null; // t1_... for replies, null for top-level comments
  author: string;
  depth: number;
  permalink: string;
  postedAt: string | null;
  score: number;
  body: string;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#x27': "'", '#x2F': '/' };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (ENTITIES[e] !== undefined) return ENTITIES[e]!;
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return m;
  });
}

/** Attributes of one opening tag. Valueless attributes map to ''. */
export function tagAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const body = tag.replace(/^<[\w-]+/, '').replace(/\/?>$/, '');
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (let m: RegExpExecArray | null; (m = re.exec(body)); ) out[m[1]!.toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

/** Rich text HTML (paragraphs, lists, links, code) to readable plain text. */
export function richText(html: string): string {
  return decodeEntities(html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|blockquote|pre|ul|ol|h\d)>/gi, '\n\n')
    .replace(/<\/(div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

const abs = (u: string) => (!u ? '' : /^https?:\/\//.test(u) ? u : `${BASE}${u.startsWith('/') ? '' : '/'}${u}`);
const int = (v: string | undefined) => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : 0; };
const iso = (v: string | undefined) => {
  if (!v) return null;
  const t = Date.parse(v.replace(/\+0000$/, 'Z'));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** The rich text inside the element whose id is `${thingId}-${suffix}` (post body or comment body). */
function richById(html: string, thingId: string, suffix: 'post-rtjson-content' | 'comment-rtjson-content'): string {
  const at = html.indexOf(`id="${thingId}-${suffix}"`);
  if (at < 0) return '';
  const start = html.indexOf('>', at) + 1;
  // Rich text holds paragraphs, lists, quotes and code but no nested divs, so the first </div> ends it.
  const end = html.indexOf('</div>', start);
  return richText(html.slice(start, end < 0 ? undefined : end));
}

function postFrom(tag: string, html: string): RedditPost | null {
  const a = tagAttrs(tag);
  const postId = a.id || '';
  if (!/^t3_/.test(postId) || !a.permalink) return null;
  const permalink = abs(a.permalink);
  const contentHref = a['content-href'] || '';
  const isText = (a['post-type'] || '') === 'text' || /^self\./.test(a.domain || '');
  return {
    postId,
    subreddit: (a['subreddit-name'] || (a['subreddit-prefixed-name'] || '').replace(/^r\//, '')).trim(),
    title: (a['post-title'] || '').trim(),
    author: a.author || '',
    permalink,
    link: !isText && contentHref && contentHref !== permalink ? contentHref : '',
    postedAt: iso(a['created-timestamp']),
    comments: int(a['comment-count']),
    score: int(a.score),
    postType: a['post-type'] || '',
    body: richById(html, postId, 'post-rtjson-content'),
    flair: '',
    locked: 'locked' in a || 'is-locked' in a || 'archived' in a || 'is-archived' in a,
  };
}

/** A subreddit feed page (or a "more posts" partial): its posts and the URL of the next page. */
export function parseListingHtml(html: string): { posts: RedditPost[]; nextUrl: string | null } {
  const posts: RedditPost[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<shreddit-post\s[^>]*>/g)) {
    const p = postFrom(m[0], html);
    if (p && !seen.has(p.postId)) { seen.add(p.postId); posts.push(p); }
  }
  let nextUrl: string | null = null;
  for (const m of html.matchAll(/<faceplate-partial\s[^>]*>/g)) {
    const a = tagAttrs(m[0]);
    if (a.slot === 'load-after' && a.src && /more-posts/.test(a.src)) { nextUrl = abs(a.src); break; }
  }
  return { posts, nextUrl };
}

/** A thread page: the post with its full text, and the comments that the page rendered. */
export function parseThreadHtml(html: string): { post: RedditPost | null; comments: RedditComment[] } {
  const tag = /<shreddit-post\s[^>]*>/.exec(html)?.[0];
  const post = tag ? postFrom(tag, html) : null;
  const comments: RedditComment[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<shreddit-comment\s[^>]*>/g)) {
    const a = tagAttrs(m[0]);
    const commentId = a.thingid || '';
    if (!/^t1_/.test(commentId) || seen.has(commentId)) continue;
    seen.add(commentId);
    comments.push({
      commentId,
      parentId: /^t1_/.test(a.parentid || '') ? a.parentid! : null,
      author: a.author || '',
      depth: int(a.depth),
      permalink: abs(a.permalink || ''),
      postedAt: iso(a.created),
      score: int(a.score),
      body: richById(html, commentId, 'comment-rtjson-content'),
    });
  }
  return { post, comments };
}

/** Reddit's "Prove your humanity" / blocked page instead of content. */
export function isChallengePage(html: string): boolean {
  // Only the page title counts: normal pages carry a hidden reCAPTCHA and a challenge-prompt
  // partial for logged-in users, and search pages have no post cards, so anything looser
  // stops (and stays stuck on) pages that are perfectly fine.
  return /<title>[^<]*(Prove your humanity|Blocked|whoa there)[^<]*<\/title>/i.test(html.slice(0, 20_000));
}

/** A thread URL or post id to the canonical `/comments/<id>/` URL. */
export function threadUrl(input: string): string {
  const id = /\/comments\/([a-z0-9]+)/i.exec(input)?.[1] ?? /^t3_([a-z0-9]+)$/i.exec(input)?.[1];
  return id ? `${BASE}/comments/${id}/` : input;
}

/**
 * Reddit search results (www.reddit.com/search/?q=…&type=posts&sort=new): each result carries
 * a tracking JSON with the post id, title, author and subreddit; the link, time and counts follow it.
 */
export function parseSearchHtml(html: string): RedditPost[] {
  const out: RedditPost[] = [];
  const seen = new Set<string>();
  // Each result has several tracking marks; group them by post and read the HTML up to the next post.
  const marks: { at: number; ctx: any }[] = [];
  for (const m of html.matchAll(/data-faceplate-tracking-context="([^"]*)"[^>]*click-events="search\/click\/post"/g)) {
    try { marks.push({ at: m.index!, ctx: JSON.parse(decodeEntities(m[1]!)) }); } catch { /* skip */ }
  }
  const firsts = marks.filter((m, i) => String(m.ctx?.post?.id ?? '') && marks.findIndex((x) => x.ctx?.post?.id === m.ctx?.post?.id) === i);
  firsts.forEach((m, i) => {
    const ctx = m.ctx;
    const postId = String(ctx?.post?.id ?? '');
    if (!/^t3_/.test(postId) || seen.has(postId) || ctx?.post?.nsfw) return;
    seen.add(postId);
    const seg = html.slice(m.at, firsts[i + 1]?.at ?? m.at + 12000);
    const href = /data-testid="post-title"[^>]*href="([^"]+)"|href="([^"]+)"[^>]*data-testid="post-title"/.exec(seg);
    const nums = [...seg.matchAll(/<faceplate-number[^>]*number="(\d+)"/g)].map((x) => int(x[1]));
    out.push({
      postId,
      subreddit: String(ctx?.subreddit?.name ?? ''),
      title: decodeEntities(String(ctx?.post?.title ?? '')).trim(),
      author: String(ctx?.profile?.name ?? ''),
      permalink: abs(decodeEntities(href?.[1] ?? href?.[2] ?? '')),
      link: '',
      postedAt: iso(/<faceplate-timeago[^>]*ts="([^"]+)"/.exec(seg)?.[1]),
      score: nums[0] ?? 0,
      comments: nums[1] ?? 0,
      postType: '',
      body: '',
      flair: '',
      locked: false,
    });
  });
  // Posts on personal profiles (u_name) are not community conversations.
  return out.filter((p) => p.permalink && p.subreddit && !/^u_/i.test(p.subreddit));
}
