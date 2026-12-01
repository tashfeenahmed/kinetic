/**
 * The two model steps of the Reddit section:
 *  1. triage: many posts at once, title and preview only, "is this someone who needs what we offer?"
 *  2. draft: one thread at a time, full post and comments: who to answer, and the reply itself.
 * Past accepts and rejects are passed as examples, and recent drafts as things not to repeat.
 */
import type { Settings } from '../gtm/settings.ts';
import { agentModel, chat, fnTool } from '../agent/llm.ts';
import { DEFAULT_STYLE, type ThreadSnapshot } from './store.ts';
import { webSearch } from '../gtm/providers/search.ts';
import { EDITOR_BRIEF, REDDIT_VOICE, words } from './voice.ts';

export interface ProjectBrief {
  name: string;
  offers: string;
  keywords: string[];
  style: string;
  /** Titles people accepted / rejected (with reason), newest first. */
  accepted: string[];
  rejected: { title: string; reason: string }[];
}

export interface TriageInput { i: number; subreddit: string; title: string; body: string; ageHours: number; comments: number }
export interface TriageResult { i: number; score: number; intent: string; reason: string }

const INTENTS = ['asking_for_help', 'hiring', 'recommendation', 'discussion', 'showcase', 'self_promotion', 'other'];

function briefText(b: ProjectBrief): string {
  const lines = [`What we offer: ${b.offers || '(not described)'}`];
  if (b.keywords.length) lines.push(`Signals of a need: ${b.keywords.join(', ')}`);
  if (b.accepted.length) lines.push(`Posts the team ACCEPTED before (good fits):\n${b.accepted.slice(0, 10).map((t) => `- ${t}`).join('\n')}`);
  if (b.rejected.length) lines.push(`Posts the team REJECTED before (avoid similar):\n${b.rejected.slice(0, 12).map((r) => `- ${r.title} (${r.reason})`).join('\n')}`);
  return lines.join('\n\n');
}

/** One generous output ceiling: models that think first spend part of it before answering. Length is set in the prompt. */
const MAX_OUTPUT_TOKENS = 100_000;

async function forcedCall(settings: Settings, system: string, user: string, tool: ReturnType<typeof fnTool>, model?: string | null): Promise<any> {
  const r = await chat(settings, {
    model: model || agentModel(settings),
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    tools: [tool],
    tool_choice: { type: 'function', function: { name: tool.function.name } },
    max_tokens: MAX_OUTPUT_TOKENS,
    temperature: 0.4,
  });
  const call = r.message.tool_calls?.find((c) => c.function.name === tool.function.name);
  const raw = call?.function.arguments ?? r.message.content.match(/\{[\s\S]*\}/)?.[0] ?? '';
  try { return JSON.parse(raw); } catch { throw new Error('The model did not return a usable answer'); }
}

const TRIAGE_TOOL = fnTool('submit', 'Score every post.', {
  items: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        i: { type: 'integer' },
        score: { type: 'integer', description: '0-100: how likely this person needs what we offer and would welcome a helpful reply' },
        intent: { type: 'string', enum: INTENTS },
        reason: { type: 'string', description: 'one short sentence' },
      },
      required: ['i', 'score', 'intent', 'reason'],
    },
  },
}, ['items']);

/** Scores a batch of posts on title and preview. */
export async function triagePosts(settings: Settings, brief: ProjectBrief, posts: TriageInput[], model?: string | null): Promise<TriageResult[]> {
  if (!posts.length) return [];
  const list = posts.map((p) => `[${p.i}] r/${p.subreddit} · ${p.ageHours}h old · ${p.comments} comments\nTitle: ${p.title}\n${p.body ? `Text: ${p.body.slice(0, 600)}` : ''}`).join('\n\n');
  const args = await forcedCall(settings,
    'You find Reddit posts where someone has a real, current need that a small services team could help with. High scores (70+) go to people asking for help, advice, a recommendation or someone to hire for work that matches the offer. People asking how to do it themselves ("what is the simplest way to automate X", "how do I build an agent that") are good fits too (60-80): a genuinely helpful answer is how the team earns trust. Low scores go to news, opinions, people showing off their own project, other freelancers or agencies advertising, job seekers, memes, and needs that do not match the offer. Use the team\'s past accepts and rejects to calibrate.',
    `${briefText(brief)}\n\nPOSTS:\n${list}\n\nCall submit with a score for every post.`, TRIAGE_TOOL, model);
  const items: any[] = Array.isArray(args?.items) ? args.items : [];
  return items
    .filter((x) => Number.isInteger(x?.i))
    .map((x) => ({ i: x.i, score: Math.max(0, Math.min(100, Math.round(Number(x.score) || 0))), intent: INTENTS.includes(x.intent) ? x.intent : 'other', reason: String(x.reason ?? '').slice(0, 300) }));
}

const DRAFT_TOOL = fnTool('submit', 'Judge the thread and draft a reply.', {
  relevant: { type: 'boolean', description: 'true when this person (or someone in the thread) has a problem our services could solve for them, so a helpful answer plus an offer could turn into a client. This includes people trying to do it themselves: they are often one bad weekend away from paying someone. false when it is fully solved, locked, nothing we offer fits their problem, or an offer would be unwelcome.' },
  offer_fit: { type: 'string', description: 'one sentence for the reviewer: which of our services fits this person\'s problem and how we would plug in (for example "build the n8n upload flow for them and handle the YouTube OAuth")' },
  score: { type: 'integer', description: '0-100 fit, after reading the whole thread' },
  reason: { type: 'string', description: 'one short sentence for the reviewer: why this is (or is not) worth a reply' },
  reply_to: { type: 'string', description: '"post" to answer the original poster, or the id (t1_...) of the comment to answer' },
  why_this_person: { type: 'string', description: 'one short sentence: why answer this person' },
  draft: { type: 'string', description: 'the reply, ready to post' },
  angle: { type: 'string', description: 'one line: the main point the reply makes' },
  mentions_us: { type: 'boolean', description: 'true when the reply offers our help or says that we build this' },
}, ['relevant', 'score', 'reason', 'offer_fit', 'reply_to', 'draft', 'angle', 'mentions_us']);

const SEARCH_TOOL = fnTool('web_search', 'Search the web for current facts about the problem in the thread: how a tool works today, limits, prices, known fixes, error messages. Returns titles, URLs and snippets.', {
  query: { type: 'string', description: 'a short search query' },
}, ['query']);

/** Up to this many searches per thread before the model must submit. */
const MAX_SEARCHES = 3;

export interface DraftInput {
  brief: ProjectBrief;
  subreddit: string;
  rules: string;
  promoPolicy: string;
  thread: ThreadSnapshot;
  permalink: string;
  ourUsernames: string[];
  /** Recent drafts of this project: {angle, opening}. */
  recent: { angle: string; opening: string; closing?: string }[];
  /** Drafts the team rejected as "not good", with notes. */
  badDrafts: { draft: string; note: string }[];
  /** Extra instruction from a "Redraft" request. */
  hint?: string;
  /** A person asked for a reply even though it looked like a poor fit. */
  forced?: boolean;
  model?: string | null;
  /** Web search used while drafting (tests pass a stub). */
  search?: (settings: Settings, q: string) => Promise<{ title: string; url: string; snippet: string }[]>;
}

const defaultSearch = async (settings: Settings, q: string) => (await webSearch(q, { settings, log: () => {} }, 6)).results;

export interface DraftResult { relevant: boolean; score: number; reason: string; offerFit: string; replyTo: string; whyThisPerson: string; draft: string; angle: string; mentionsUs: boolean; searches: string[] }

const POLICY: Record<string, string> = {
  no_links: 'This subreddit removes links: do not include any URL.',
  no_promotion: 'This subreddit bans self-promotion: do not name a company, a website or a price. You may still close by offering to help them over DM with their specific problem, as one person to another.',
  links_ok: 'Links are allowed here, but only add one if they asked for a tool or resource. Never link our website in a reply: the DM is where that happens.',
  unknown: 'Rules on promotion are unknown: no links, and keep the offer to one short line that invites a DM.',
};

/** Reads one thread and drafts the reply (or says it is not worth one). */
export async function draftReply(settings: Settings, d: DraftInput): Promise<DraftResult> {
  const t = d.thread;
  const comments = t.comments.slice(0, 60).map((c) => `${'  '.repeat(Math.min(c.depth, 4))}[${c.commentId}] u/${c.author}${c.parentId ? ` (reply to ${c.parentId})` : ''}: ${c.body.slice(0, 700)}`).join('\n');
  const recent = d.recent.slice(0, 20).map((r) => `- ${r.angle} | opened with: "${r.opening}" | ended with: "${r.closing ?? ''}"`).join('\n');
  const bad = d.badDrafts.slice(0, 5).map((b) => `- "${b.draft.slice(0, 300)}"${b.note ? ` (team note: ${b.note})` : ''}`).join('\n');
  const user = [
    briefText(d.brief),
    `WRITING STYLE (follow exactly):\n${d.brief.style.trim() || DEFAULT_STYLE}`,
    REDDIT_VOICE,
    `SUBREDDIT r/${d.subreddit}. ${POLICY[d.promoPolicy] ?? POLICY.unknown}${d.rules.trim() ? `\nSubreddit rules and notes: ${d.rules.trim()}` : ''}`,
    `THREAD ${d.permalink}\nPost by u/${t.post.author}${t.post.locked ? ' (LOCKED: replies are not possible)' : ''}\nTitle: ${t.post.title}\n${t.post.body.slice(0, 4000)}\n\nComments:\n${comments || '(none yet)'}`,
    d.ourUsernames.length ? `Our own accounts (never reply to them; if one already commented, set relevant=false): ${d.ourUsernames.map((u) => `u/${u}`).join(', ')}` : '',
    recent ? `Our recent replies elsewhere. Do NOT reuse these points, openings or closing lines; make this one specific to this thread:\n${recent}` : '',
    bad ? `Drafts the team rejected as not good (avoid these patterns):\n${bad}` : '',
    d.forced ? 'The reviewer wants a reply here even if it looks like a weak fit: set relevant=true and write the most useful reply you can.' : '',
    d.hint ? `The reviewer asks for this change: ${d.hint}` : '',
    'Pick who to answer: the original poster, unless a commenter has the clearest unmet need or asked a direct follow-up. Then call submit.',
  ].filter(Boolean).join('\n\n');
  const system = [
    'You win clients for a small services team on Reddit. You read the whole thread, find the person whose problem our services can solve, and write a reply that a practitioner would post: first real help with their exact problem, then one short line that offers to do it for them and invites a DM. The help earns the right to offer; the offer is the goal. Replies are posted by a person, by hand.',
    'Make the help specific and correct. When the answer depends on how a tool, API, price, limit or error works today, call web_search first (up to 3 searches) and use what you find; do not invent facts. Do not paste links from your searches unless the subreddit allows links and they asked for one.',
    'Make the offer fit the thread: name the piece of work we would take off their hands (build the workflow, wire the integration, fix the agent, set up the pipeline), say it is your work, and ask them to DM you. One sentence, no hype, no price, no website. Word it differently from earlier replies.',
  ].join('\n\n');
  const messages: any[] = [{ role: 'system', content: system }, { role: 'user', content: `${user}\n\nSearch the web if the facts matter, then call submit.` }];
  const searches: string[] = [];
  let args: any = null;
  for (let round = 0; round <= MAX_SEARCHES && !args; round++) {
    const last = round === MAX_SEARCHES;
    const r = await chat(settings, {
      model: d.model || agentModel(settings),
      messages,
      tools: last ? [DRAFT_TOOL] : [SEARCH_TOOL, DRAFT_TOOL],
      tool_choice: last ? { type: 'function', function: { name: 'submit' } } : 'required',
      max_tokens: MAX_OUTPUT_TOKENS,
      temperature: 0.4,
    });
    const calls = r.message.tool_calls ?? [];
    const submit = calls.find((c) => c.function.name === 'submit');
    if (submit) { try { args = JSON.parse(submit.function.arguments); } catch { /* retried below */ } break; }
    if (!calls.length) {
      const raw = r.message.content.match(/\{[\s\S]*\}/)?.[0];
      if (raw) { try { args = JSON.parse(raw); } catch { /* fall through */ } }
      if (!args) messages.push({ role: 'assistant', content: r.message.content || '' }, { role: 'user', content: 'Call submit now.' });
      continue;
    }
    messages.push({ role: 'assistant', content: r.message.content || '', tool_calls: calls });
    for (const c of calls) {
      let out = '';
      if (c.function.name === 'web_search') {
        const q = (() => { try { return String(JSON.parse(c.function.arguments).query ?? ''); } catch { return ''; } })().slice(0, 200);
        if (q) searches.push(q);
        try {
          const res = await (d.search ?? defaultSearch)(settings, q);
          out = res.length ? res.map((x) => `${x.title}\n${x.url}\n${x.snippet}`).join('\n\n') : 'No results.';
        } catch (e) { out = `Search failed: ${(e as Error).message}`; }
      } else out = 'Unknown tool.';
      messages.push({ role: 'tool', tool_call_id: c.id, content: out.slice(0, 6000) });
    }
  }
  if (!args) args = await forcedCall(settings, system, user, DRAFT_TOOL, d.model);
  const replyTo = /^t1_[a-z0-9]+$/i.test(String(args.reply_to ?? '')) && t.comments.some((c) => c.commentId === args.reply_to) ? String(args.reply_to) : 'post';
  return {
    relevant: !!args.relevant && !t.post.locked,
    score: Math.max(0, Math.min(100, Math.round(Number(args.score) || 0))),
    reason: String(args.reason ?? '').slice(0, 400),
    offerFit: String(args.offer_fit ?? '').slice(0, 400),
    searches,
    replyTo,
    whyThisPerson: String(args.why_this_person ?? '').slice(0, 300),
    draft: cleanDraft(String(args.draft ?? '')),
    angle: String(args.angle ?? '').slice(0, 200),
    mentionsUs: !!args.mentions_us,
  };
}

const EDIT_TOOL = fnTool('submit', 'The edited reply.', {
  tells: { type: 'array', items: { type: 'string' }, description: 'the AI tells you found in the draft, a few words each' },
  draft: { type: 'string', description: 'the rewritten reply, ready to post' },
}, ['tells', 'draft']);

/** The thread's own comments that best show how people write there (short, upvoted, not ours). */
export function voiceSample(t: ThreadSnapshot, ours: string[]): string[] {
  const mine = new Set(ours.map((u) => u.toLowerCase()));
  return t.comments
    .filter((c) => c.body && c.body.length >= 30 && c.body.length <= 600 && !mine.has(c.author.toLowerCase()) && c.author !== 'AutoModerator')
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 6)
    .map((c) => c.body.replace(/\s+/g, ' ').trim());
}

/**
 * Second pass on a draft: an editor marks what reads as AI-written and rewrites it in the voice
 * of the thread (see voice.ts for the sources). Returns the draft unchanged when the edit fails.
 */
export async function editDraft(settings: Settings, x: { draft: string; post: { title: string; body: string }; sample: string[]; style: string; replyingTo: string; model?: string | null }): Promise<{ draft: string; tells: string[] }> {
  try {
    const user = [
      `THE POST they are replying under:\nTitle: ${x.post.title}\n${x.post.body.slice(0, 1500)}`,
      `REPLYING TO: ${x.replyingTo.slice(0, 800)}`,
      x.sample.length ? `HOW PEOPLE WRITE IN THIS THREAD (voice sample):\n${x.sample.map((c) => `- ${c.slice(0, 400)}`).join('\n')}` : 'No comments yet: write like a casual, experienced redditor.',
      `THE TEAM'S STYLE NOTES:\n${x.style.trim() || DEFAULT_STYLE}`,
      REDDIT_VOICE,
      `DRAFT (${words(x.draft)} words) to edit:\n${x.draft}`,
      'Call submit with the tells you found and the edited reply.',
    ].join('\n\n');
    const args = await forcedCall(settings, EDITOR_BRIEF, user, EDIT_TOOL, x.model);
    const out = cleanDraft(String(args?.draft ?? ''));
    if (!out || words(out) < 8) return { draft: x.draft, tells: [] };
    return { draft: out, tells: (Array.isArray(args?.tells) ? args.tells : []).map((t: unknown) => String(t).slice(0, 80)).slice(0, 12) };
  } catch {
    return { draft: x.draft, tells: [] };
  }
}

/** House style the model sometimes slips on: em dashes and wrapping quotes. */
export function cleanDraft(s: string): string {
  return s.trim().replace(/^["“](.*)["”]$/s, '$1').replace(/\s*—\s*/g, ', ').replace(/\s*–\s*/g, ', ').trim();
}

/** Last words of a draft, for "don't end the same way" checks. */
export const closing = (draft: string) => { const w = draft.replace(/\s+/g, ' ').trim().split(' '); return w.slice(-10).join(' '); };

/** First words of a draft, for "don't open the same way" checks. */
export const opening = (draft: string) => draft.replace(/\s+/g, ' ').trim().split(' ').slice(0, 10).join(' ');

/** Near-duplicate openings (word overlap), used to ask for one redraft. */
export function sameOpening(a: string, b: string): boolean {
  return overlap(opening(a), opening(b));
}

/** Near-duplicate endings (the pitch line is where drafts repeat most). */
export function sameClosing(a: string, b: string): boolean {
  return overlap(closing(a), closing(b));
}

function overlap(x: string, y: string): boolean {
  const wa = new Set(x.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean));
  const wb = new Set(y.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter(Boolean));
  if (!wa.size || !wb.size) return false;
  let both = 0;
  for (const w of wa) if (wb.has(w)) both++;
  return both / Math.min(wa.size, wb.size) >= 0.7;
}

const DISCOVER_TOOL = fnTool('submit', 'Plan where and how to find people who need the offer on Reddit.', {
  queries: { type: 'array', items: { type: 'string' }, description: '6-10 short search phrases (2-6 words) that people write in a Reddit post when they NEED this, in their words, not ours: e.g. "automate invoices", "looking for n8n developer", "hire someone to build". No brand names unless the offer is about them.' },
  subreddits: { type: 'array', items: { type: 'string' }, description: '8-15 active subreddits (names only, no r/) where these people ask for help or recommendations. Mix niche communities with business ones. No NSFW, no meme subreddits.' },
}, ['queries', 'subreddits']);

/** Plans discovery: the searches to run across Reddit and the subreddits to start watching. */
export async function planDiscovery(settings: Settings, brief: ProjectBrief, current: { watching: string[]; removed: string[]; productive: string[]; tried?: string[] }, model?: string | null): Promise<{ queries: string[]; subreddits: string[] }> {
  const args = await forcedCall(settings,
    'You know Reddit well. You plan where a small services team should look for people who need what they offer, and what those people type when they ask.',
    [
      briefText(brief),
      current.productive.length ? `Subreddits that produced good posts so far: ${current.productive.join(', ')}` : '',
      current.watching.length ? `Already watching: ${current.watching.join(', ')}` : '',
      current.removed.length ? `The team removed these, never suggest them: ${current.removed.join(', ')}` : '',
      current.tried?.length ? `These searches found nothing worth a reply. Use different wording, the way people actually phrase the problem (the pain, tool names, "how do I", "anyone know"), and suggest other communities: ${current.tried.join(' | ')}` : '',
      'Call submit.',
    ].filter(Boolean).join('\n\n'), DISCOVER_TOOL, model);
  const clean = (s: unknown) => String(s ?? '').trim();
  const queries = [...new Set((Array.isArray(args?.queries) ? args.queries : []).map(clean).filter((q: string) => q.length >= 3 && q.length <= 80))].slice(0, 10) as string[];
  const subreddits = [...new Set((Array.isArray(args?.subreddits) ? args.subreddits : []).map((x: unknown) => clean(x).replace(/^\/?r\//i, '').replace(/[^A-Za-z0-9_]/g, '')).filter((x: string) => x.length >= 2 && x.length <= 30))].slice(0, 15) as string[];
  return { queries, subreddits };
}
