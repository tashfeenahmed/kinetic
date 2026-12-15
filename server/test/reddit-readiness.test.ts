import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { advance, openSettings, pairExtension } from './companion-helpers.ts';

describe('Reddit project defaults and readiness states', () => {
  let env: TestEnv;

  beforeEach(async () => {
    env = await makeEnv({ now: new Date('2026-11-30T12:00:00Z') });
    await openSettings(env);
  });

  afterEach(() => env.close());

  it('does not populate agency offer or keywords when a project is created without them, and preserves explicit inputs', async () => {
    const bare = (await env.api('POST', '/api/reddit/projects', { name: 'Studio Project' })).body.data;
    expect(bare.offers).toBe('');
    expect(bare.keywords).toEqual([]);
    expect(bare.style).toMatch(/2 to 5 short sentences/);

    const explicit = (await env.api('POST', '/api/reddit/projects', {
      name: 'Brand Studio',
      offers: 'We design brand identities and marketing websites for B2B startups.',
      keywords: ['brand identity', 'website redesign'],
      auto_scan: false,
    })).body.data;
    expect(explicit.offers).toBe('We design brand identities and marketing websites for B2B startups.');
    expect(explicit.keywords).toEqual(['brand identity', 'website redesign']);
    expect(explicit.auto_scan).toBe(false);

    const ov = (await env.api('GET', '/api/reddit/overview')).body.data;
    expect(ov.defaults.offers).toBe('');
    expect(ov.defaults.keywords).toEqual([]);
    expect(ov.examples.offers).toContain('AI automations');
    expect(ov.examples.keywords.length).toBeGreaterThan(0);

    // Discovery and scan reject a blank-offer project with no subreddits instead of inventing agency searches.
    env.ctx.gtm!.settings.set('OPENROUTER_API_KEY', 'sk-or-test');
    const disc = await env.api('POST', `/api/reddit/projects/${bare.id}/discover`);
    expect(disc.status).toBe(422);
    expect(disc.body.message).toMatch(/what you offer/i);

    const scan = await env.api('POST', `/api/reddit/projects/${bare.id}/scan`);
    expect(scan.status).toBe(422);
    expect(scan.body.message).toMatch(/what you offer/i);
  });

  it('reports honest readiness across missing AI, offline browser, queued, running, failed, complete and stopped states', async () => {
    const p = (await env.api('POST', '/api/reddit/projects', {
      name: 'Studio',
      offers: 'We design brand systems.',
      subreddits: ['design'],
      auto_scan: false,
    })).body.data;
    env.ctx.db.run('UPDATE reddit_projects SET discovered_at = ? WHERE id = ?', [env.ctx.now().toISOString(), p.id]);

    const getProj = async () => (await env.api('GET', '/api/reddit/overview')).body.data.projects.find((x: any) => x.id === p.id);

    // 1. Missing AI and browser
    expect((await getProj()).readiness).toMatchObject({ state: 'missing_ai_and_browser', ai_ready: false, online_browsers: 0, last_completed_at: null, can_scan: false });

    // 2. Missing AI only (browser paired & online)
    const dev = await pairExtension(env, 'Chrome');
    expect((await getProj()).readiness).toMatchObject({ state: 'missing_ai', ai_ready: false, online_browsers: 1, can_scan: false });

    // 3. Browser offline (AI ready, device goes stale)
    env.ctx.gtm!.settings.set('OPENROUTER_API_KEY', 'sk-or-test');
    advance(env, 10 * 60_000);
    expect((await getProj()).readiness).toMatchObject({ state: 'browser_offline', ai_ready: true, paired_browsers: 1, online_browsers: 0, can_scan: false });

    // 4. Ready for first scan (AI ready, browser online, never scanned)
    await dev.ext('POST', '/api/companion/heartbeat', {});
    expect((await getProj()).readiness).toMatchObject({ state: 'ready', ai_ready: true, online_browsers: 1, last_completed_at: null, can_scan: true });

    // 5. Queued (scan started, tasks still pending)
    expect((await env.api('POST', `/api/reddit/projects/${p.id}/scan`)).status).toBe(200);
    expect((await getProj()).readiness).toMatchObject({ state: 'queued', can_scan: false });

    // 6. Running (browser leases the scan task)
    const leased = (await dev.ext('POST', '/api/companion/poll', { sites: ['reddit'], kinds: ['reddit.scan_subreddit'] })).body.task;
    expect(leased.kind).toBe('reddit.scan_subreddit');
    expect((await getProj()).readiness).toMatchObject({ state: 'running', can_scan: false });

    // The companion retries a failed read twice. Queued retries must not look complete.
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (attempt > 1) {
        expect((await getProj()).readiness.state).toBe('queued');
        advance(env, 10 * 60_000);
        const retry = await dev.ext('POST', '/api/companion/poll', { sites: ['reddit'], kinds: ['reddit.scan_subreddit'] });
        expect(retry.body.task.id).toBe(leased.id);
      }
      const failed = await dev.ext('POST', `/api/companion/tasks/${leased.id}/complete`, { status: 'failed', error: 'blocked' });
      expect(failed.status).toBe(200);
    }
    const afterFail = await getProj();
    expect(afterFail.readiness).toMatchObject({ state: 'failed', last_completed_at: null, can_scan: true });
    expect(afterFail.last_scan).toMatchObject({ status: 'failed', phase: 'failed' });

    // 8. Complete (retry scan succeeds -> complete with accurate last_completed_at)
    expect((await env.api('POST', `/api/reddit/projects/${p.id}/scan`)).status).toBe(200);
    const leased2 = (await dev.ext('POST', '/api/companion/poll', { sites: ['reddit'], kinds: ['reddit.scan_subreddit'] })).body.task;
    await dev.ext('POST', `/api/companion/tasks/${leased2.id}/complete`, { status: 'done', result: {} });
    const afterDone = await getProj();
    expect(afterDone.readiness).toMatchObject({ state: 'complete', can_scan: true });
    expect(afterDone.readiness.last_completed_at).toBeTruthy();

    // 9. Stopped
    await env.api('POST', `/api/reddit/projects/${p.id}/stop`);
    expect((await getProj()).readiness).toMatchObject({ state: 'stopped', can_scan: false });
  });
});
