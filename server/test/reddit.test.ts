import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { advance, openSettings, pairExtension } from './companion-helpers.ts';
import { parseListingHtml, parseThreadHtml, isChallengePage } from '../src/companion/parsers/redditHtml.ts';
import { redditTick } from '../src/reddit/pipeline.ts';
import { sameClosing, sameOpening } from '../src/reddit/ai.ts';

// Synthetic pages in the shape www.reddit.com serves (no real posts or users).
const postTag = (id: string, o: { title: string; author: string; sub?: string; at: string; comments?: number }) =>
  `<shreddit-post class="block" permalink="/r/${o.sub ?? 'automation'}/comments/${id}/slug/" content-href="https://www.reddit.com/r/${o.sub ?? 'automation'}/comments/${id}/slug/" comment-count="${o.comments ?? 2}" created-timestamp="${o.at}" domain="self.${o.sub ?? 'automation'}" id="t3_${id}" post-title="${o.title.replace(/&/g, '&amp;')}" post-type="text" score="5" subreddit-prefixed-name="r/${o.sub ?? 'automation'}" author="${o.author}" subreddit-name="${o.sub ?? 'automation'}">
  <shreddit-post-text-body slot="text-body"><a slot="text-body"><div><div id="t3_${id}-post-rtjson-content" class="md"><p>Body of ${id} &amp; more.</p><p>Second line.</p></div></div></a></shreddit-post-text-body></shreddit-post>`;
const listing = (posts: string[], after?: string) => `<html><head><title>r/automation</title></head><body>${posts.join('\n')}
  ${after ? `<faceplate-partial slot="load-after" id="partial-more-posts-x" loading="programmatic" src="/svc/shreddit/community-more-posts/new/?after=${after}&amp;name=automation"></faceplate-partial>` : ''}</body></html>`;
const comment = (id: string, author: string, body: string, parent?: string, depth = 0) =>
  `<shreddit-comment created="2026-11-29T10:00:00.000000+0000" author="${author}" thingId="t1_${id}" depth="${depth}" ${parent ? `parentId="t1_${parent}"` : ''} permalink="/r/automation/comments/abc/comment/${id}/" score="3" postId="t3_abc">
  <div slot="comment" id="t1_${id}-comment-rtjson-content"><div id="t1_${id}-post-rtjson-content"><p>${body}</p></div></div></shreddit-comment>`;

describe('Reddit page parsers', () => {
  it('reads posts, previews and the next page from a feed', () => {
    const r = parseListingHtml(listing([postTag('abc', { title: 'Need help automating invoices & quotes', author: 'pat', at: '2026-11-29T09:00:00.000000+0000' })], 'dDNf'));
    expect(r.posts).toHaveLength(1);
    expect(r.posts[0]).toMatchObject({ postId: 't3_abc', subreddit: 'automation', title: 'Need help automating invoices & quotes', author: 'pat', comments: 2, postedAt: '2026-11-29T09:00:00.000Z' });
    expect(r.posts[0]!.permalink).toBe('https://www.reddit.com/r/automation/comments/abc/slug/');
    expect(r.posts[0]!.body).toBe('Body of abc & more.\n\nSecond line.');
    expect(r.nextUrl).toBe('https://www.reddit.com/svc/shreddit/community-more-posts/new/?after=dDNf&name=automation');
  });

  it('reads a thread with nested comments', () => {
    const html = listing([postTag('abc', { title: 'Q', author: 'pat', at: '2026-11-29T09:00:00.000000+0000' })]) + comment('c1', 'sam', 'Try n8n.') + comment('c2', 'pat', 'Which nodes?', 'c1', 1);
    const t = parseThreadHtml(html);
    expect(t.post?.postId).toBe('t3_abc');
    expect(t.comments).toEqual([
      expect.objectContaining({ commentId: 't1_c1', parentId: null, author: 'sam', depth: 0, body: 'Try n8n.' }),
      expect.objectContaining({ commentId: 't1_c2', parentId: 't1_c1', author: 'pat', depth: 1, body: 'Which nodes?' }),
    ]);
  });

  it('spots the "prove your humanity" page', () => {
    expect(isChallengePage('<html><head><title>Reddit - Prove your humanity</title></head></html>')).toBe(true);
    expect(isChallengePage(listing([postTag('abc', { title: 'Q', author: 'pat', at: '2026-11-29T09:00:00Z' })]))).toBe(false);
    // Logged-in pages carry a hidden reCAPTCHA and a challenge-prompt partial; search pages have no post cards. Not a block.
    expect(isChallengePage('<html><head><title>Search results - Reddit</title><script src="https://www.google.com/recaptcha/enterprise.js"></script></head><body><faceplate-partial name="ChallengePrompt_x" src="/svc/shreddit/partial/x/challenge-prompt"></faceplate-partial></body></html>')).toBe(false);
  });

  it('notices drafts that open the same way', () => {
    expect(sameOpening('Honestly the easiest way is a small n8n flow that watches your inbox', 'honestly, the easiest way is a small Zapier flow')).toBe(true);
    expect(sameOpening('Honestly the easiest way is n8n', 'You could export the CSV nightly and diff it')).toBe(false);
    expect(sameClosing('Use batches. We build this kind of thing for small teams if you want a second set of eyes.', 'Check memory. We build this kind of pipeline for small teams if you want a second pair of eyes.')).toBe(true);
  });
});

describe('Reddit section', () => {
  let env: TestEnv;
  let answers: string[];
  let aiBodies: any[];
  beforeEach(async () => {
    answers = [];
    aiBodies = [];
    env = await makeEnv({
      now: new Date('2026-11-30T12:00:00Z'),
      fetch: (async (url: any, init: any) => {
        if (String(url).endsWith('/chat/completions')) {
          const body = JSON.parse(init.body);
          aiBodies.push(body);
          // The editing pass keeps the draft as it is, unless a test queued "EDIT {...}".
          if (String(body.messages[0].content).startsWith('You edit Reddit replies')) {
            if (answers[0]?.startsWith('EDIT ')) return new Response(JSON.stringify({ choices: [{ message: { content: answers.shift()!.slice(5) } }], usage: {} }), { status: 200 });
            const draft = String(body.messages[1].content).match(/to edit:\n([\s\S]*?)\n\nCall submit/)?.[1] ?? '';
            return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ tells: [], draft }) } }], usage: {} }), { status: 200 });
          }
          const next = answers.shift();
          if (!next) return new Response(JSON.stringify({ error: { message: 'no answer queued' } }), { status: 500 });
          // "CALL web_search <query>" makes the model ask for a search.
          if (next.startsWith('CALL web_search ')) return new Response(JSON.stringify({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'web_search', arguments: JSON.stringify({ query: next.slice(16) }) } }] } }], usage: {} }), { status: 200 });
          return new Response(JSON.stringify({ choices: [{ message: { content: next } }], usage: {} }), { status: 200 });
        }
        return new Response('ok', { status: 200 });
      }) as any,
    });
    env.ctx.gtm!.settings.set('OPENROUTER_API_KEY', 'sk-or-test');
    await openSettings(env);
  });
  afterEach(() => env.close());

  const post = (id: string, title: string, author: string, hoursAgo: number, sub = 'automation') => ({
    type: 'post', postId: `t3_${id}`, subreddit: sub, title, author, permalink: `https://www.reddit.com/r/${sub}/comments/${id}/slug/`, link: '',
    postedAt: new Date(env.ctx.now().getTime() - hoursAgo * 3_600_000).toISOString(), comments: 2, score: 4, postType: 'text', body: `Details for ${id}`, flair: '', locked: false,
  });

  /** Marks every project as already planned (these tests are not about discovery). */
  const planned = () => env.ctx.db.run(`UPDATE reddit_projects SET discovered_at = ?`, [env.ctx.now().toISOString()]);

  /** Polls as the browser, expects a task of `kind`, posts `records`, completes it. */
  /** Polls as the browser, answering "who are you logged in as" checks along the way. */
  async function pollTask(ext: any, user: string | null = 'kinetic_helper') {
    for (;;) {
      const poll = (await ext('POST', '/api/companion/poll', { sites: ['reddit'] })).body;
      if (poll.task?.kind !== 'reddit.whoami') return poll;
      await ext('POST', `/api/companion/tasks/${poll.task.id}/complete`, { status: 'done', result: { redditUser: user } });
    }
  }

  async function runTask(ext: any, kind: string, records: any[], result: Record<string, unknown> = {}) {
    const poll = await pollTask(ext, (result.redditUser as string | undefined) ?? null);
    expect(poll.task?.kind, JSON.stringify(poll)).toBe(kind);
    if (records.length) expect((await ext('POST', `/api/companion/tasks/${poll.task.id}/results`, { records })).status).toBe(200);
    expect((await ext('POST', `/api/companion/tasks/${poll.task.id}/complete`, { status: 'done', result })).status).toBe(200);
    return poll.task;
  }

  it('scans in the browser, triages, reads the thread, drafts, and fills the reply in the right browser', async () => {
    const a = await pairExtension(env, 'Chrome: helper account');
    const b = await pairExtension(env, 'Chrome: other');
    const proj = (await env.api('POST', '/api/reddit/projects', { name: 'Agency', subreddits: ['r/automation', 'https://www.reddit.com/r/smallbusiness/'], auto_scan: false })).body.data;
    expect(proj.subreddits.map((s: any) => s.subreddit)).toEqual(['automation', 'smallbusiness']);
    expect(proj.style).toMatch(/2 to 5 short sentences/);
    expect(proj.auto_scan).toBe(false);
    planned();

    // With automatic scans off, nothing reads Reddit until a person starts the first scan.
    await redditTick(env.ctx);
    expect((await env.api('GET', '/api/reddit/overview')).body.data.scan).toBeNull();
    // Only a light "which account is this browser logged in to" check runs, in each browser.
    const who = (await a.ext('POST', '/api/companion/poll', { sites: ['reddit'] })).body.task;
    expect(who).toMatchObject({ kind: 'reddit.whoami', site: 'reddit' });
    await a.ext('POST', `/api/companion/tasks/${who.id}/complete`, { status: 'done', result: { redditUser: 'kinetic_helper' } });
    expect((await pollTask(b.ext, null)).task).toBeNull();
    const before = (await env.api('GET', '/api/reddit/overview')).body.data;
    expect(before.accounts.map((x: any) => x.username)).toEqual(['kinetic_helper']);
    expect(before.devices.map((x: any) => [x.name, x.reddit_user, x.checked])).toEqual([['Chrome (u/kinetic_helper)', 'kinetic_helper', true], ['Chrome: other', null, true]]);
    expect((await env.api('GET', `/api/reddit/projects/${proj.id}/activity`)).body.data.waiting)
      .toContain('Not scanned yet. Click Scan now to start (automatic scans are off in Offer & style).');
    expect((await env.api('POST', `/api/reddit/projects/${proj.id}/scan`)).status).toBe(200);
    const scan = (await env.api('GET', '/api/reddit/overview')).body.data.scan;
    expect(scan).toMatchObject({ status: 'running', subreddits: ['automation', 'smallbusiness'] });
    // Later scans run on the schedule once automatic scans are on.
    expect((await env.api('PATCH', `/api/reddit/projects/${proj.id}`, { auto_scan: true })).body.data.auto_scan).toBe(true);

    const t1 = await runTask(a.ext, 'reddit.scan_subreddit', [
      post('p1', 'Looking for someone to automate our quoting with AI', 'pat', 5),
      post('p2', 'I built a cool dashboard (showcase)', 'lee', 3),
      post('p3', 'Ancient question', 'old', 24 * 9),
      post('p4', 'Gone', '[deleted]', 2),
    ], { redditUser: 'kinetic_helper' });
    expect(t1.params).toMatchObject({ subreddit: 'automation', maxPages: 8 });
    // The same person asks the same thing in another subreddit: shown once.
    await runTask(b.ext, 'reddit.scan_subreddit', [post('p5', 'Looking for someone to automate our quoting with AI', 'pat', 4, 'smallbusiness')], { redditUser: null });

    const ov = (await env.api('GET', '/api/reddit/overview')).body.data;
    expect(ov.scan).toMatchObject({ status: 'done', posts_new: 5 });
    expect(ov.accounts.map((x: any) => x.username)).toEqual(['kinetic_helper']);
    expect(ov.accounts[0].device.name).toBe('Chrome (u/kinetic_helper)');

    // Triage: likely requests first ("looking for", "automate" in the title), so p1 before p2 (p4 is skipped, p5 is a repeat).
    answers.push(JSON.stringify({ items: [{ i: 0, score: 88, intent: 'hiring', reason: 'Wants someone to build an AI quoting flow.' }, { i: 1, score: 12, intent: 'showcase', reason: 'Showing their own work.' }] }));
    await redditTick(env.ctx);
    const working = (await env.api('GET', `/api/reddit/projects/${proj.id}/opportunities?status=working,skipped,not_relevant&per_page=50`)).body.data;
    const by = (id: string) => working.find((o: any) => o.post.permalink.includes(`/${id}/`));
    expect(by('p1').status).toBe('reading');
    expect(by('p2').status).toBe('not_relevant');
    expect(by('p3')).toBeUndefined(); // older than the 7-day lookback: never queued
    expect(by('p4')).toMatchObject({ status: 'skipped', skip_reason: 'The author deleted their account' });
    expect(by('p5')).toMatchObject({ status: 'skipped', skip_reason: 'Same question as one already in the queue' });
    expect(aiBodies[0].messages[1].content).toContain('Looking for someone to automate our quoting with AI');

    // Thread read in a browser, then the draft.
    await runTask(a.ext, 'reddit.read_thread', [{ type: 'thread', post: { title: 'Looking for someone to automate our quoting with AI', body: 'We quote by hand from emails.', author: 'pat', locked: false, comments: 1 },
      comments: [{ commentId: 't1_c1', parentId: null, author: 'sam', depth: 0, permalink: 'https://www.reddit.com/r/automation/comments/p1/comment/c1/', postedAt: null, score: 2, body: 'Same problem here, how many quotes a day?' }] }]);
    answers.push('CALL web_search parse quote emails with an LLM');
    answers.push(JSON.stringify({ relevant: true, score: 84, reason: 'Clear need, nobody answered with a plan.', offer_fit: 'Build the email-to-quote flow for them.', reply_to: 'post', why_this_person: 'The poster owns the problem.', draft: 'Parse the quote emails first — then the pricing step is easy.', angle: 'Start from parsing the emails', mentions_us: false }));
    answers.push(`EDIT ${JSON.stringify({ tells: ['dash'], draft: 'Parse the quote emails first — then pricing is easy. I build these, DM me if you want it done.' })}`);
    await redditTick(env.ctx);
    const queue = (await env.api('GET', `/api/reddit/projects/${proj.id}/opportunities`)).body.data;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ status: 'new', score: 84, reply_to: 'post', reply_to_author: 'pat', account: { username: 'kinetic_helper' } });
    expect(queue[0].draft).toBe('Parse the quote emails first, then pricing is easy. I build these, DM me if you want it done.');
    const editCall = aiBodies.find((b) => String(b.messages[0].content).startsWith('You edit Reddit replies'))!;
    expect(editCall.messages[1].content).toContain('Same problem here, how many quotes a day?'); // the thread is the voice sample
    expect(queue[0].offer_fit).toBe('Build the email-to-quote flow for them.');
    // The model searched first; the result went back to it as a tool message, and Activity says so.
    expect(aiBodies[2].messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'c1' });
    expect(aiBodies[1].tool_choice).toBe('required');
    const acts = (await env.api('GET', `/api/reddit/projects/${proj.id}/activity`)).body.data.events.map((e: any) => e.message);
    expect(acts).toContain('Searched the web for "Looking for someone to automate our quoting with AI": "parse quote emails with an LLM"');
    const draftPrompt = aiBodies[1].messages[1].content as string;
    expect(aiBodies[1].messages[0].content).toContain('invites a DM');
    expect(draftPrompt).toContain('u/kinetic_helper');
    expect(draftPrompt).toContain('no links, and keep the offer to one short line that invites a DM');

    // Open & fill goes only to the browser logged in as the account, even outside working hours.
    await env.api('PUT', '/api/automations/settings', { working_hours: { enabled: true, days: ['monday'], start: '09:00', end: '10:00', timezone: 'UTC' } });
    const fill = await env.api('POST', `/api/reddit/opportunities/${queue[0].id}/fill`);
    expect(fill.status, JSON.stringify(fill.body)).toBe(200);
    expect(fill.body.data).toMatchObject({ status: 'accepted' });
    expect((await pollTask(b.ext, null)).task).toBeNull();
    // A browser busy with background work asks only for what a person started: the fill comes
    // straight through and doesn't replace the browser's current task.
    const devBefore = env.ctx.db.get('SELECT current_task_id FROM companion_devices ORDER BY last_seen_at DESC LIMIT 1');
    const ft = (await a.ext('POST', '/api/companion/poll', { sites: ['reddit'], kinds: ['reddit.fill_reply'] })).body.task;
    expect(env.ctx.db.get('SELECT current_task_id FROM companion_devices ORDER BY last_seen_at DESC LIMIT 1')).toEqual(devBefore);
    expect(ft).toMatchObject({ kind: 'reddit.fill_reply', target: { url: 'https://www.reddit.com/r/automation/comments/p1/slug/' }, params: { replyTo: 'post', username: 'kinetic_helper' } });
    expect(ft.params.text).toBe('Parse the quote emails first, then pricing is easy. I build these, DM me if you want it done.');
    await a.ext('POST', `/api/companion/tasks/${ft.id}/complete`, { status: 'done', result: { redditUser: 'kinetic_helper', filled: true, postedUrl: 'https://www.reddit.com/r/automation/comments/p1/comment/mine/' } });
    const posted = (await env.api('GET', `/api/reddit/projects/${proj.id}/opportunities?status=posted`)).body.data;
    expect(posted[0]).toMatchObject({ status: 'posted', posted_url: 'https://www.reddit.com/r/automation/comments/p1/comment/mine/' });

    // A later scan that sees the same posts adds nothing new.
    advance(env, 25 * 3_600_000);
    await a.ext('POST', '/api/companion/heartbeat', {});
    await env.api('PUT', '/api/automations/settings', { working_hours: { enabled: false } });
    await redditTick(env.ctx);
    await runTask(a.ext, 'reddit.scan_subreddit', [post('p1', 'Looking for someone to automate our quoting with AI', 'pat', 12)], { redditUser: 'kinetic_helper' });
    const counts = (await env.api('GET', '/api/reddit/overview')).body.data.projects[0].counts;
    expect(Object.values(counts).reduce((n: number, v: any) => n + v, 0)).toBe(4);
  });

  it('starts the first scan on its own once the project is planned and a browser is online', async () => {
    const proj = (await env.api('POST', '/api/reddit/projects', { name: 'Auto', subreddits: ['automation'] })).body.data;
    expect(proj.auto_scan).toBe(true);
    const waiting = async () => (await env.api('GET', `/api/reddit/projects/${proj.id}/activity`)).body.data.waiting as string[];
    env.ctx.db.run(`UPDATE reddit_projects SET active = 0`); // keep discovery out of this test
    env.ctx.db.run(`UPDATE reddit_projects SET active = 1`);
    expect(await waiting()).toContain('Planning searches and subreddits. The first scan starts on its own after that.');
    planned();
    expect(await waiting()).toContain('The first scan starts on its own when a browser with the Companion is online.');
    const { scheduleScans } = await import('../src/reddit/scan.ts');
    expect(scheduleScans(env.ctx, env.ctx.now())).toEqual([]); // no browser yet
    const a = await pairExtension(env, 'Chrome');
    await a.ext('POST', '/api/companion/heartbeat', {});
    expect(await waiting()).toContain('The first scan starts on its own in a minute.');
    expect(scheduleScans(env.ctx, env.ctx.now())).toHaveLength(1);
    expect((await env.api('GET', '/api/reddit/overview')).body.data.scan).toMatchObject({ status: 'running', subreddits: ['automation'] });
  });

  it('finishes a scan whose last task the browser dropped, and closes scans stuck for hours', async () => {
    const { recoverLeases } = await import('../src/companion/queue.ts');
    const { closeStaleScans } = await import('../src/reddit/scan.ts');
    const a = await pairExtension(env, 'Chrome');
    const proj = (await env.api('POST', '/api/reddit/projects', { name: 'Drop', subreddits: ['automation'], auto_scan: false })).body.data;
    planned();
    expect((await env.api('POST', `/api/reddit/projects/${proj.id}/scan`)).status).toBe(200);
    // The browser takes the task and goes silent, three times over.
    for (let i = 0; i < 3; i++) {
      const poll = await pollTask(a.ext);
      expect(poll.task?.kind).toBe('reddit.scan_subreddit');
      advance(env, 60 * 60_000);
      recoverLeases(env.ctx, env.ctx.now());
      await a.ext('POST', '/api/companion/heartbeat', {});
    }
    const scan = (await env.api('GET', '/api/reddit/overview')).body.data.scan;
    expect(scan.status).toBe('failed');
    // A new scan can start again.
    expect((await env.api('POST', `/api/reddit/projects/${proj.id}/scan`)).status).toBe(200);

    // A scan left "running" (e.g. by an older version) is closed after six hours.
    advance(env, 7 * 3_600_000);
    expect(closeStaleScans(env.ctx, env.ctx.now())).toBe(1);
    expect(env.ctx.db.get(`SELECT COUNT(*) n FROM reddit_scans WHERE status = 'running'`).n).toBe(0);
    expect(env.ctx.db.get(`SELECT COUNT(*) n FROM companion_tasks WHERE kind = 'reddit.scan_subreddit' AND status = 'pending'`).n).toBe(0);
  });

  it('keeps our accounts out of threads they are already in, and never puts two projects in one thread', async () => {
    const a = await pairExtension(env);
    const one = (await env.api('POST', '/api/reddit/projects', { name: 'One', subreddits: ['automation'] })).body.data;
    const two = (await env.api('POST', '/api/reddit/projects', { name: 'Two', subreddits: ['automation'] })).body.data;
    planned();
    await env.api('POST', `/api/reddit/projects/${one.id}/scan`);
    await runTask(a.ext, 'reddit.scan_subreddit', [post('q1', 'Need an AI agent for support tickets', 'kim', 3), post('q2', 'Workflow for CRM sync?', 'jo', 2)], { redditUser: 'helper_one' });
    // Both projects triage both posts as worth reading (q2 is newest).
    for (let i = 0; i < 2; i++) answers.push(JSON.stringify({ items: [{ i: 0, score: 80, intent: 'asking_for_help', reason: 'r' }, { i: 1, score: 80, intent: 'asking_for_help', reason: 'r' }] }));
    await redditTick(env.ctx);
    // q2's thread already has a comment from our own account.
    const reads = env.ctx.db.all(`SELECT * FROM companion_tasks WHERE kind = 'reddit.read_thread' AND status = 'pending'`);
    expect(reads).toHaveLength(2);
    const thread = (author: string) => ({ type: 'thread', post: { title: 't', body: 'b', author: 'x', locked: false, comments: 1 }, comments: [{ commentId: 't1_z', parentId: null, author, depth: 0, permalink: '', postedAt: null, score: 1, body: 'hi' }] });
    for (let i = 0; i < 2; i++) {
      const poll = (await pollTask(a.ext)).task;
      const isQ2 = String(poll.target.url).includes('/q2/');
      await a.ext('POST', `/api/companion/tasks/${poll.id}/results`, { records: [thread(isQ2 ? 'Helper_One' : 'someone')] });
      await a.ext('POST', `/api/companion/tasks/${poll.id}/complete`, { status: 'done' });
    }
    const draft = (text: string) => JSON.stringify({ relevant: true, score: 80, reason: 'r', reply_to: 'post', draft: text, angle: 'a', mentions_us: true });
    answers.push(draft('First project reply about ticket routing.'), draft('Second project reply about triage rules.'));
    await redditTick(env.ctx);

    const q = (pid: number) => env.api('GET', `/api/reddit/projects/${pid}/opportunities?status=new,skipped&per_page=50`).then((r) => r.body.data);
    const oneItems = await q(one.id);
    expect(oneItems.find((o: any) => o.post.title.startsWith('Workflow'))).toMatchObject({ status: 'skipped', skip_reason: 'u/Helper_One (one of your accounts) already replied in this thread' });
    const oneQ1 = oneItems.find((o: any) => o.post.title.startsWith('Need'));
    const twoQ1 = (await q(two.id)).find((o: any) => o.post.title.startsWith('Need'));
    expect(oneQ1.status).toBe('new');
    expect(twoQ1.status).toBe('new');

    expect((await env.api('POST', `/api/reddit/opportunities/${oneQ1.id}/accept`)).status).toBe(200);
    const twoAfter = (await q(two.id)).find((o: any) => o.id === twoQ1.id);
    expect(twoAfter).toMatchObject({ status: 'skipped', skip_reason: 'Project "One" is replying in this thread' });
    const refused = await env.api('POST', `/api/reddit/opportunities/${twoQ1.id}/accept`);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/Only one of your accounts should reply in a thread/);
  });

  it('learns from rejects and mutes a subreddit the team keeps rejecting', async () => {
    const a = await pairExtension(env);
    const p = (await env.api('POST', '/api/reddit/projects', { name: 'P', subreddits: ['memes'], daily_draft_cap: 20, per_subreddit_daily_cap: 20 })).body.data;
    planned();
    await env.api('POST', `/api/reddit/projects/${p.id}/scan`);
    await runTask(a.ext, 'reddit.scan_subreddit', Array.from({ length: 6 }, (_, i) => post(`m${i}`, `Automation meme ${i}`, `u${i}`, i + 1, 'memes')), { redditUser: 'acct' });
    // Seed six drafted items directly, then reject them all.
    env.ctx.db.run(`UPDATE reddit_opportunities SET status = 'new', draft = 'x', score = 70 WHERE project_id = ?`, [p.id]);
    const items = (await env.api('GET', `/api/reddit/projects/${p.id}/opportunities?per_page=50`)).body.data;
    for (const o of items) expect((await env.api('POST', `/api/reddit/opportunities/${o.id}/reject`, { reason: 'not_relevant', note: 'jokes, not needs' })).status).toBe(200);
    const sub = (await env.api('GET', '/api/reddit/overview')).body.data.projects[0].subreddits[0];
    expect(sub.muted_reason).toBe('Muted: 6 of the last 6 drafts here were rejected');
    expect(sub.stats).toMatchObject({ seen: 6, rejected: 6 });
    // Muted subreddits are not scanned; the rejects reach the next triage prompt as examples.
    advance(env, 25 * 3_600_000);
    await a.ext('POST', '/api/companion/heartbeat', {});
    await redditTick(env.ctx);
    expect((await env.api('GET', '/api/reddit/overview')).body.data.scan.status).toBe('done');
    await env.api('PUT', `/api/reddit/projects/${p.id}/subreddits`, { subreddits: [{ subreddit: 'memes', muted: false }, { subreddit: 'automation' }] });
    await redditTick(env.ctx);
    await runTask(a.ext, 'reddit.scan_subreddit', [post('n1', 'Looking for a Zapier expert', 'zz', 1)], {});
    answers.push(JSON.stringify({ items: [{ i: 0, score: 75, intent: 'hiring', reason: 'r' }] }));
    await runTask(a.ext, 'reddit.scan_subreddit', [], {});
    await redditTick(env.ctx);
    expect(aiBodies.at(-1).messages[1].content).toContain('Automation meme 0 (Not what we offer: jokes, not needs)');
  });

  it('discovers subreddits and searches by itself, adds where good posts turn up, and never re-adds removed ones', async () => {
    const a = await pairExtension(env);
    const p = (await env.api('POST', '/api/reddit/projects', { name: 'Agency', offers: 'We build AI agents and n8n workflows for small teams' })).body.data;
    expect(p.subreddits).toEqual([]);
    answers.push(JSON.stringify({ queries: ['automate invoices', 'looking for n8n developer'], subreddits: ['r/n8n', 'automation', 'smallbusiness'] }));
    await redditTick(env.ctx);
    let proj = (await env.api('GET', '/api/reddit/overview')).body.data.projects[0];
    expect(proj.search_queries).toEqual(['automate invoices', 'looking for n8n developer']);
    expect(proj.subreddits.map((x: any) => [x.subreddit, x.source])).toEqual([['automation', 'suggested'], ['n8n', 'suggested'], ['smallbusiness', 'suggested']]);
    expect(aiBodies[0].messages[1].content).toContain('We build AI agents and n8n workflows');
    // Automatic scans are on by default: once planned, the first scan starts with a browser online.
    expect((await env.api('GET', '/api/reddit/overview')).body.data.scan).toMatchObject({ status: 'running' });

    // The scan reads the subreddits and runs both searches across Reddit.
    const kinds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const task = (await pollTask(a.ext)).task;
      kinds.push(task.kind);
      const records = task.kind === 'reddit.search_posts' && task.params.query === 'automate invoices'
        ? [post('s1', 'Need to automate invoices from email', 'ana', 3, 'Bookkeeping'), post('s2', 'Any way to automate invoices into Xero?', 'ben', 5, 'Bookkeeping')] : [];
      if (records.length) await a.ext('POST', `/api/companion/tasks/${task.id}/results`, { records });
      await a.ext('POST', `/api/companion/tasks/${task.id}/complete`, { status: 'done', result: {} });
    }
    expect(kinds.filter((k) => k === 'reddit.search_posts')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'reddit.scan_subreddit')).toHaveLength(3);
    // Search finds go to the project even though r/Bookkeeping is not watched; two good ones there add it.
    answers.push(JSON.stringify({ items: [{ i: 0, score: 82, intent: 'asking_for_help', reason: 'r' }, { i: 1, score: 80, intent: 'asking_for_help', reason: 'r' }] }));
    await redditTick(env.ctx);
    await redditTick(env.ctx);
    proj = (await env.api('GET', '/api/reddit/overview')).body.data.projects[0];
    expect(proj.subreddits.find((x: any) => x.subreddit === 'Bookkeeping')).toMatchObject({ source: 'found', enabled: true });

    // Removing a subreddit is remembered: the next plan is told, and it is not added back.
    const keep = proj.subreddits.filter((x: any) => x.subreddit !== 'smallbusiness').map((x: any) => ({ subreddit: x.subreddit }));
    proj = (await env.api('PUT', `/api/reddit/projects/${p.id}/subreddits`, { subreddits: keep })).body.data;
    expect(proj.subreddits.map((x: any) => x.subreddit)).not.toContain('smallbusiness');
    answers.push(JSON.stringify({ queries: ['automate invoices'], subreddits: ['smallbusiness', 'Accounting'] }));
    const re = await env.api('POST', `/api/reddit/projects/${p.id}/discover`);
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect(aiBodies.at(-1).messages[1].content).toContain('The team removed these, never suggest them: smallbusiness');
    expect(re.body.data.subreddits.map((x: any) => x.subreddit)).toContain('Accounting');
    expect(re.body.data.subreddits.map((x: any) => x.subreddit)).not.toContain('smallbusiness');
  });

  it('asks the person when Reddit shows a captcha, and carries on once it is solved', async () => {
    const a = await pairExtension(env, 'Chrome: maria');
    const p = (await env.api('POST', '/api/reddit/projects', { name: 'P', subreddits: ['automation'] })).body.data;
    planned();
    await env.api('POST', `/api/reddit/projects/${p.id}/scan`);
    const task = (await pollTask(a.ext, 'maria')).task;
    expect(task.kind).toBe('reddit.scan_subreddit');
    const stop = await a.ext('POST', `/api/companion/tasks/${task.id}/error`, { kind: 'challenge', message: 'Reddit asked this browser to prove it is human.', url: 'https://www.reddit.com/r/automation/new/' });
    expect(stop.status).toBe(200);
    let dev = (await env.api('GET', '/api/reddit/overview')).body.data.devices[0];
    expect(dev.needs_you).toMatchObject({ message: 'Reddit asked this browser to prove it is human.' });
    expect(dev.reddit_paused_until).toBeTruthy();
    expect((await pollTask(a.ext)).task).toBeNull();
    // The extension saw the check solved: the pause lifts here and the held-back read runs.
    expect((await a.ext('POST', '/api/companion/solved', { site: 'reddit' })).status).toBe(200);
    dev = (await env.api('GET', '/api/reddit/overview')).body.data.devices[0];
    expect(dev).toMatchObject({ needs_you: null, reddit_paused_until: null });
    expect((await pollTask(a.ext)).task).toMatchObject({ id: task.id, kind: 'reddit.scan_subreddit' });
  });

  it('tries again with new searches when a scan finds nothing, logs what it did, and drafts anyway on request', async () => {
    const a = await pairExtension(env, 'Chrome: maria');
    const p = (await env.api('POST', '/api/reddit/projects', { name: 'P', offers: 'We automate quoting' })).body.data;
    expect((await env.api('PUT', '/api/reddit/settings', { model: 'anthropic/claude-sonnet-5.5', max_attempts: 2 })).body.data).toMatchObject({ model: 'anthropic/claude-sonnet-5.5', max_attempts: 2 });
    answers.push(JSON.stringify({ queries: ['automate quotes'], subreddits: ['smallbusiness'] }));
    await redditTick(env.ctx);
    expect(aiBodies.at(-1).model).toBe('anthropic/claude-sonnet-5.5');
    await env.api('POST', `/api/reddit/projects/${p.id}/scan`);
    await runTask(a.ext, 'reddit.search_posts', [post('z1', 'My cat learned a trick', 'cat', 2, 'cats')], { redditUser: 'maria' });
    await runTask(a.ext, 'reddit.scan_subreddit', [], { redditUser: 'maria' });
    // Nothing fits, so Kinetic plans new searches (told what was tried) and scans again.
    answers.push(JSON.stringify({ items: [{ i: 0, score: 3, intent: 'other', reason: 'A cat.' }] }));
    answers.push(JSON.stringify({ queries: ['quote takes hours'], subreddits: ['Entrepreneur'] }));
    await redditTick(env.ctx);
    expect(aiBodies.at(-1).messages[1].content).toContain('These searches found nothing worth a reply');
    expect(aiBodies.at(-1).messages[1].content).toContain('automate quotes');
    const ov = (await env.api('GET', '/api/reddit/overview')).body.data;
    expect(ov.scan).toMatchObject({ status: 'running' });
    expect(ov.projects[0].search_queries).toEqual(['quote takes hours']);
    // The second try also finds nothing: with 2 tries allowed, it stops and says so.
    await runTask(a.ext, 'reddit.search_posts', [], { redditUser: 'maria' });
    for (let i = 0; i < 2; i++) { const t = (await pollTask(a.ext, 'maria')).task; if (t) await a.ext('POST', `/api/companion/tasks/${t.id}/complete`, { status: 'done', result: { redditUser: 'maria' } }); }
    await redditTick(env.ctx);
    const act = (await env.api('GET', `/api/reddit/projects/${p.id}/activity`)).body.data;
    const lines = act.events.map((e: any) => e.message);
    expect(lines).toContain('Nothing to review yet. Trying again with new searches and more subreddits (try 2 of 2).');
    expect(lines).toContain('Nothing to review after 2 tries. Kinetic looks again at the next scheduled scan.');
    expect(lines.some((l: string) => l.startsWith('Searched Reddit for "automate quotes": 1 recent post'))).toBe(true);
    expect(lines.some((l: string) => l.startsWith('Judged 1 post: none look like someone who needs you'))).toBe(true);

    // The person disagrees with the model about the cat post: it gets a draft anyway.
    const passed = (await env.api('GET', `/api/reddit/projects/${p.id}/opportunities?status=not_relevant`)).body.data[0];
    const any = await env.api('POST', `/api/reddit/opportunities/${passed.id}/draft-anyway`);
    expect(any.body.data.status).toBe('reading');
    await runTask(a.ext, 'reddit.read_thread', [{ type: 'thread', post: { title: 'My cat learned a trick', body: 'b', author: 'cat', locked: false, comments: 0 }, comments: [] }]);
    answers.push(JSON.stringify({ relevant: false, score: 20, reason: 'Weak fit.', reply_to: 'post', draft: 'Nice trick. If you ever need quotes automated, happy to help.', angle: 'a', mentions_us: true }));
    await redditTick(env.ctx);
    expect(aiBodies.filter((b) => !String(b.messages[0].content).startsWith('You edit Reddit replies')).at(-1).messages[1].content).toContain('The reviewer wants a reply here even if it looks like a weak fit');
    const queue = (await env.api('GET', `/api/reddit/projects/${p.id}/opportunities?status=new`)).body.data;
    expect(queue.map((o: any) => o.post.title)).toEqual(['My cat learned a trick']);
  });

  it('pairing the same browser again keeps one entry (new token, old one revoked)', async () => {
    const pair = async () => {
      const code = (await env.api('POST', '/api/companion/pairing-code')).body.data.code;
      return (await env.app.inject({ method: 'POST', url: '/api/companion/pair', payload: { code, name: 'Chrome on macOS', version: '0.2.4', install_id: 'abc-123' } })).json();
    };
    const first = await pair();
    const second = await pair();
    expect(second.device_id).toBe(first.device_id);
    expect(env.ctx.db.all('SELECT id FROM companion_devices')).toHaveLength(1);
    const call = (token: string) => env.app.inject({ method: 'POST', url: '/api/companion/heartbeat', headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect((await call(second.token)).statusCode).toBe(200);
    expect((await call(first.token)).statusCode).toBe(401);
  });

  it('talks to any OpenAI-compatible provider with its own key and lists that provider\'s models', async () => {
    const calls: { url: string; headers: any; body: any }[] = [];
    const env2 = await makeEnv({
      fetch: (async (url: any, init: any) => {
        calls.push({ url: String(url), headers: init?.headers, body: init?.body ? JSON.parse(init.body) : null });
        if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', category: 'chat', pricing: { prompt: '0.0000000836', completion: '0.000000418' }, supported_parameters: ['tools'] }, { id: 'auto', name: 'Auto', pricing: { dynamic: true } }] }), { status: 200 });
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ queries: ['q'], subreddits: ['n8n'] }) } }] }), { status: 200 });
      }) as any,
    });
    try {
      env2.ctx.gtm!.settings.set('AI_BASE_URL', 'https://gateway.example/api/v1/');
      env2.ctx.gtm!.settings.set('AI_API_KEY', 'sk-live-test');
      const models = (await env2.api('GET', '/api/reddit/settings')).body.data.models;
      expect(models.map((m: any) => m.id)).toEqual(['auto', 'claude-haiku-5.5']);
      expect(models.find((m: any) => m.id === 'claude-haiku-5.5').label).toBe('Claude Haiku 5.5 ($0.08 / $0.42 per M)');
      await env2.api('PUT', '/api/reddit/settings', { model: 'claude-haiku-5.5' });
      await env2.api('POST', '/api/reddit/projects', { name: 'P', offers: 'x' });
      await redditTick(env2.ctx);
      const chat = calls.find((c) => c.url === 'https://gateway.example/api/v1/chat/completions')!;
      expect(chat.headers.authorization).toBe('Bearer sk-live-test');
      expect(chat.body.model).toBe('claude-haiku-5.5');
      expect(chat.body.usage).toBeUndefined();
    } finally { await env2.close(); }
  });

  it('stops a project at once and resumes it', async () => {
    const a = await pairExtension(env);
    const p = (await env.api('POST', '/api/reddit/projects', { name: 'P', subreddits: ['automation'] })).body.data;
    planned();
    await env.api('POST', `/api/reddit/projects/${p.id}/scan`);
    await runTask(a.ext, 'reddit.scan_subreddit', [post('s1', 'Need help automating invoices', 'kim', 2), post('s2', 'Looking for a Zapier expert', 'jo', 3)], { redditUser: 'x' });
    answers.push(JSON.stringify({ items: [{ i: 0, score: 80, intent: 'asking_for_help', reason: 'r' }, { i: 1, score: 80, intent: 'hiring', reason: 'r' }] }));
    await redditTick(env.ctx);
    expect(env.ctx.db.all(`SELECT id FROM companion_tasks WHERE kind = 'reddit.read_thread' AND status = 'pending'`)).toHaveLength(2);
    const stopped = await env.api('POST', `/api/reddit/projects/${p.id}/stop`);
    expect(stopped.body.data).toMatchObject({ active: false, cancelledReads: 2 });
    expect((await pollTask(a.ext)).task).toBeNull();
    const act = (await env.api('GET', `/api/reddit/projects/${p.id}/activity`)).body.data;
    expect(act.waiting).toEqual(['Stopped. Nothing new is read, judged or written until you click Resume.']);
    expect(act.events[0].message).toBe('Stopped by you: 2 queued thread reads cancelled. Click Resume to carry on.');
    // Resume: the reads are queued again on the next pass.
    await env.api('POST', `/api/reddit/projects/${p.id}/resume`);
    await redditTick(env.ctx);
    expect((await pollTask(a.ext)).task?.kind).toBe('reddit.read_thread');
  });
});
