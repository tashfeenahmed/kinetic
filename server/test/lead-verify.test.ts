import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeMail, makeEnv, openAllDay, type TestEnv } from './helpers.ts';
import { setRecipientResolver } from '../src/engine/recipientDomain.ts';
import { detectDomainTypo, isRoleAddress, setLeadVerifier, verifyEmailAddress } from '../src/engine/leadVerify.ts';
import { setHttpFetch } from '../src/gtm/lib/http.ts';
import { budgetBlock, setBudgets, useCredits, usedToday } from '../src/gtm/providers/credits.ts';
import { plan } from '../src/engine/sequencer.ts';
import { _resetSmtpState } from '../src/gtm/lib/smtp.ts';

const NOW = new Date('2026-10-12T14:00:00Z');
const err = (code: string) => Object.assign(new Error(code), { code });
let env: TestEnv;

beforeEach(async () => {
  _resetSmtpState();
  setLeadVerifier(null);
  env = await makeEnv({ mail: new FakeMail(), now: NOW });
  setRecipientResolver({
    async resolveMx(d) {
      if (d === 'live.test' || d === 'mailinator.com' || d === 'gmail.com') return [{ exchange: `mx.${d}`, priority: 10 }];
      if (d === 'nomx.test') throw err('ENODATA');
      throw err('ENOTFOUND');
    },
    async resolve4(d) {
      if (d.startsWith('mx.')) return ['192.0.2.7'];
      throw err('ENODATA');
    },
    async resolve6() { throw err('ENODATA'); },
  });
});

afterEach(async () => {
  setLeadVerifier(null);
  setHttpFetch(globalThis.fetch);
  await env.close();
});

describe('lead email verification helpers', () => {
  it('detects common domain typos and role-based addresses', () => {
    expect(detectDomainTypo('gmial.com')).toBe('gmail.com');
    expect(detectDomainTypo('outlok.com')).toBe('outlook.com');
    expect(detectDomainTypo('acme.com')).toBeNull();
    expect(isRoleAddress('info@acme.com')).toBe(true);
    expect(isRoleAddress('jobs+hiring@acme.com')).toBe(true);
    expect(isRoleAddress('jane@acme.com')).toBe(false);
  });

  it('catches typos, dead domains, and disposable domains for free without calling paid verifiers', async () => {
    let apiCalls = 0;
    env.ctx.gtm!.settings.set('MILLIONVERIFIER_API_KEY', 'mv-test');
    setHttpFetch(async () => { apiCalls++; return Response.json({ result: 'ok' }); });

    const typo = await verifyEmailAddress(env.ctx, 'jane@gmial.com', { skipSmtp: true });
    expect(typo).toMatchObject({ verdict: 'invalid', provider: 'syntax' });
    expect(typo.reason).toContain('gmail.com');

    const dead = await verifyEmailAddress(env.ctx, 'jane@nomx.test', { skipSmtp: true });
    expect(dead).toMatchObject({ verdict: 'invalid', provider: 'dns', reason: 'domain has no MX record' });

    const disp = await verifyEmailAddress(env.ctx, 'temp@mailinator.com', { skipSmtp: true });
    expect(disp).toMatchObject({ verdict: 'invalid', provider: 'disposable' });

    expect(apiCalls).toBe(0);
  });

  it('uses configured paid verifiers (MillionVerifier) and caches results for 7 days', async () => {
    let apiCalls = 0;
    env.ctx.gtm!.settings.set('MILLIONVERIFIER_API_KEY', 'mv-test');
    setHttpFetch(async (url) => {
      apiCalls++;
      const u = new URL(String(url));
      const email = u.searchParams.get('email');
      if (email === 'good@live.test') return Response.json({ result: 'ok' });
      if (email === 'bad@live.test') return Response.json({ result: 'invalid', sub_status: 'mailbox_not_found' });
      return Response.json({ result: 'catch_all' });
    });

    const r1 = await verifyEmailAddress(env.ctx, 'good@live.test', { skipSmtp: true });
    expect(r1).toMatchObject({ verdict: 'valid', provider: 'millionverifier' });

    // Second call hits cache without spending another API call.
    const r2 = await verifyEmailAddress(env.ctx, 'good@live.test', { skipSmtp: true });
    expect(r2).toMatchObject({ verdict: 'valid', provider: 'millionverifier', cached: true });
    expect(apiCalls).toBe(1);

    const r3 = await verifyEmailAddress(env.ctx, 'bad@live.test', { skipSmtp: true });
    expect(r3).toMatchObject({ verdict: 'invalid', provider: 'millionverifier' });

    const r4 = await verifyEmailAddress(env.ctx, 'info@live.test', { skipSmtp: true });
    expect(r4).toMatchObject({ verdict: 'catch_all', provider: 'millionverifier', role_based: true });
  });

  it('rotates automatically across QuickEmailVerification, Verifalia, and Reoon when daily quotas hit', async () => {
    const called: string[] = [];
    let qevExhausted = false;
    let verifaliaExhausted = false;
    let verifaliaPolls = 0;

    env.ctx.gtm!.settings.set('QUICKEMAILVERIFICATION_API_KEY', 'qev-key');
    env.ctx.gtm!.settings.set('VERIFALIA_USERNAME', 'v-user');
    env.ctx.gtm!.settings.set('VERIFALIA_PASSWORD', 'v-pass');
    env.ctx.gtm!.settings.set('REOON_API_KEY', 'reoon-key');

    setHttpFetch(async (url, init) => {
      const u = new URL(String(url));
      called.push(u.host + u.pathname);
      if (u.host === 'api.quickemailverification.com') {
        if (qevExhausted) return Response.json({ success: 'false', message: 'Daily credit limit reached' }, { status: 429 });
        const email = u.searchParams.get('email');
        // QuickEmailVerification returns string booleans ("true"/"false") in live responses.
        return Response.json({
          result: 'valid',
          accept_all: email === 'ca@live.test' ? 'true' : 'false',
          disposable: 'false',
          success: 'true',
        });
      }
      if (u.host === 'api.verifalia.com') {
        expect(init?.headers && (init.headers as any).authorization).toMatch(/^Basic /);
        if (verifaliaExhausted) return Response.json({ message: 'Out of daily free credits' }, { status: 402 });
        if (u.pathname === '/v2.6/email-validations') {
          return Response.json({ overview: { id: 'job-1', status: 'InProgress' } }, { status: 202 });
        }
        verifaliaPolls++;
        return Response.json({ overview: { id: 'job-1', status: 'Completed' }, entries: { data: [{ classification: 'Deliverable', status: 'Success' }] } });
      }
      if (u.host === 'emailverifier.reoon.com') {
        if (u.pathname.includes('check-account-balance')) {
          return Response.json({ status: 'success', remaining_daily_credits: 18, remaining_instant_credits: 100 });
        }
        const email = u.searchParams.get('email');
        if (email === 'unk@live.test') return Response.json({ status: 'unknown' });
        return Response.json({ status: 'safe', is_safe_to_send: true, is_catch_all: false, is_disposable: false });
      }
      return new Response('not found', { status: 404 });
    });

    // 1. Uses QuickEmailVerification first (string booleans "false"/"true" handled properly).
    const r0 = await verifyEmailAddress(env.ctx, 'ok@live.test', { skipSmtp: true });
    expect(r0).toMatchObject({ verdict: 'valid', provider: 'quickemailverification' });
    const r1 = await verifyEmailAddress(env.ctx, 'ca@live.test', { skipSmtp: true });
    expect(r1).toMatchObject({ verdict: 'catch_all', provider: 'quickemailverification' });
    expect(usedToday(env.ctx.db, 'quickemailverification').credits).toBe(2);

    // 2. QuickEmailVerification returns 429 -> marks daily exhausted and auto-rotates to Verifalia (with 202 poll).
    qevExhausted = true;
    const r2 = await verifyEmailAddress(env.ctx, 'v2@live.test', { skipSmtp: true });
    expect(r2).toMatchObject({ verdict: 'valid', provider: 'verifalia' });
    expect(verifaliaPolls).toBe(1);
    expect(budgetBlock(env.ctx.db, 'quickemailverification')).toMatch(/daily quota reached/);

    // 3. Verifalia returns 402 -> marks daily exhausted and auto-rotates to Reoon (QEV is skipped without calling).
    verifaliaExhausted = true;
    const beforeCalls = called.length;
    const r3 = await verifyEmailAddress(env.ctx, 'r3@live.test', { skipSmtp: true });
    expect(r3).toMatchObject({ verdict: 'valid', provider: 'reoon' });
    expect(called.slice(beforeCalls)).not.toContain('api.quickemailverification.com/v1/verify');
    expect(budgetBlock(env.ctx.db, 'verifalia')).toMatch(/daily quota reached/);

    // 4. Reoon unknown result does not consume daily credits.
    const reoonBefore = usedToday(env.ctx.db, 'reoon').credits;
    const r4 = await verifyEmailAddress(env.ctx, 'unk@live.test', { skipSmtp: true });
    expect(r4.verdict).toBe('unknown');
    expect(usedToday(env.ctx.db, 'reoon').credits).toBe(reoonBefore);

    // 5. Credits overview exposes daily usage and Reoon live balance.
    const credits = (await env.api('GET', '/api/gtm/credits')).body.data;
    expect(credits.find((c: any) => c.id === 'quickemailverification')).toMatchObject({ connected: true, daily_used: 2, free_daily: 100 });
    expect(credits.find((c: any) => c.id === 'reoon')).toMatchObject({ connected: true, free_daily: 20, live: { remaining: 118 } });
  });

  it('resets daily free quotas at UTC midnight and lifts the daily cap when monthly budget is raised for paid plans', () => {
    const day1 = new Date('2026-11-28T18:00:00Z');
    const day2 = new Date('2026-11-29T00:05:00Z');
    useCredits(env.ctx.db, 'verifalia', 25, day1);
    expect(budgetBlock(env.ctx.db, 'verifalia', day1)).toMatch(/daily free quota reached \(25\/25/);
    // Midnight UTC resets the daily quota automatically.
    expect(budgetBlock(env.ctx.db, 'verifalia', day2)).toBeNull();
    // Raising the monthly budget above the free tier (750) lifts the local free-daily cap.
    setBudgets(env.ctx.db, { verifalia: 5000 });
    expect(budgetBlock(env.ctx.db, 'verifalia', day1)).toBeNull();
  });
});

describe('lead & campaign verify API routes', () => {
  it('verifies leads in bulk, updates statuses, and cancels pending campaign slots for invalid emails', async () => {
    setLeadVerifier(async (_ctx, email) => {
      const checked_at = NOW.toISOString();
      if (email === 'valid@live.test') return { verdict: 'valid', provider: 'millionverifier', reason: 'ok', role_based: false, checked_at };
      if (email === 'bad@live.test') return { verdict: 'invalid', provider: 'millionverifier', reason: 'mailbox_not_found', role_based: false, checked_at };
      return { verdict: 'catch_all', provider: 'millionverifier', reason: 'accept_all', role_based: true, checked_at };
    });

    const sid = (await env.api('POST', '/api/sender-emails/imap-smtp', { name: 'Alex', email: 'alex@north.test', password: 'pw', provider: 'google', daily_limit: 30 })).body.data.id;
    const c = (await env.api('POST', '/api/campaigns', { name: 'Verify Campaign' })).body.data;
    await env.api('PUT', `/api/campaigns/${c.id}/sequence`, { steps: [{ email_subject: 'Hi', email_body: 'Hello there' }] });
    await env.api('POST', `/api/campaigns/${c.id}/attach-sender-emails`, { sender_email_ids: [sid] });

    const created = (await env.api('POST', '/api/leads/multiple', {
      leads: [
        { email: 'valid@live.test', first_name: 'Val' },
        { email: 'bad@live.test', first_name: 'Bad' },
        { email: 'info@live.test', first_name: 'Info' },
      ],
    })).body.data;
    const [validId, badId, riskyId] = created.lead_ids as number[];
    await env.api('POST', `/api/campaigns/${c.id}/leads/attach-leads`, { lead_ids: created.lead_ids });
    openAllDay(env.ctx, c.id);
    await env.api('POST', `/api/campaigns/${c.id}/launch`);
    expect(plan(env.ctx).planned).toBe(3);

    const res = await env.api('POST', `/api/campaigns/${c.id}/leads/verify`, { mode: 'unverified' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ checked: 3, verified: 1, invalid: 1, risky: 1, unknown: 0, skipped: 0 });

    const goodLead = (await env.api('GET', `/api/leads/${validId}`)).body.data;
    expect(goodLead.status).toBe('verified');
    expect(goodLead.source_detail.verification).toMatchObject({ verdict: 'valid', provider: 'millionverifier' });

    const badLead = (await env.api('GET', `/api/leads/${badId}`)).body.data;
    expect(badLead.status).toBe('bounced');
    expect(env.ctx.db.get('SELECT status FROM campaign_leads WHERE lead_id = ?', [badId])!.status).toBe('bounced');
    expect(env.ctx.db.get('SELECT status, error FROM scheduled_emails WHERE lead_id = ?', [badId])).toMatchObject({
      status: 'cancelled',
      error: expect.stringMatching(/verification failed/),
    });

    const riskyLead = (await env.api('GET', `/api/leads/${riskyId}`)).body.data;
    expect(riskyLead.status).toBe('risky');
    expect(riskyLead.source_detail.verification.role_based).toBe(true);

    // Re-running with mode=unverified skips already-verified and bounced leads.
    const second = await env.api('POST', `/api/campaigns/${c.id}/leads/verify`, { mode: 'unverified' });
    expect(second.body.data).toMatchObject({ checked: 1, skipped: 1 });
  });

  it('supports single-lead verification and bulk list verification via /api/leads', async () => {
    setLeadVerifier(async (_ctx, email) => ({
      verdict: email.startsWith('good') ? 'valid' : 'invalid',
      provider: 'hunter',
      reason: email.startsWith('good') ? 'deliverable' : 'undeliverable',
      role_based: false,
      checked_at: NOW.toISOString(),
    }));

    const list = (await env.api('POST', '/api/lead-lists', { name: 'CSV List' })).body.data;
    const created = (await env.api('POST', '/api/leads/multiple', {
      leads: [{ email: 'good@live.test' }, { email: 'gone@live.test' }],
      lead_list_id: list.id,
    })).body.data;

    const single = await env.api('POST', `/api/leads/${created.lead_ids[0]}/verify`, {});
    expect(single.status).toBe(200);
    expect(single.body.data.lead.status).toBe('verified');

    const byList = await env.api('POST', '/api/leads/verify', { lead_list_id: list.id, mode: 'unverified' });
    expect(byList.status).toBe(200);
    expect(byList.body.data).toMatchObject({ checked: 1, invalid: 1, skipped: 1 });
  });

  it('reports unverified and risky leads in campaign launch-check without auto-verifying them', async () => {
    let verifierCalls = 0;
    setLeadVerifier(async (_ctx, email) => {
      verifierCalls++;
      return {
        verdict: email.startsWith('bad') ? 'invalid' : 'valid',
        provider: 'quickemailverification',
        reason: email.startsWith('bad') ? 'invalid' : 'valid',
        role_based: false,
        checked_at: NOW.toISOString(),
      };
    });

    const sid = (await env.api('POST', '/api/sender-emails/imap-smtp', { name: 'Alex', email: 'alex@north.test', password: 'pw', provider: 'google', daily_limit: 30 })).body.data.id;
    const c = (await env.api('POST', '/api/campaigns', { name: 'Launch Check Campaign' })).body.data;
    await env.api('PUT', `/api/campaigns/${c.id}/sequence`, { steps: [{ email_subject: 'Hi', email_body: 'Hello there' }] });
    await env.api('POST', `/api/campaigns/${c.id}/attach-sender-emails`, { sender_email_ids: [sid] });
    const created = (await env.api('POST', '/api/leads/multiple', {
      leads: [
        { email: 'ok1@live.test', first_name: 'One' },
        { email: 'ok2@live.test', first_name: 'Two' },
        { email: 'bad@live.test', first_name: 'Bad' },
      ],
    })).body.data;
    await env.api('POST', `/api/campaigns/${c.id}/leads/attach-leads`, { lead_ids: created.lead_ids });

    // Before verification: launch-check flags 3 of 3 unverified and makes zero external verifier calls.
    const before = (await env.api('GET', `/api/campaigns/${c.id}/launch-check`)).body.data;
    expect(before.problems).toEqual([]);
    expect(before.lead_verification).toEqual({ total: 3, verified: 0, unverified: 3, risky: 0 });
    expect(before.warnings.some((w: string) => /3 of 3 leads are not verified/.test(w))).toBe(true);
    expect(verifierCalls).toBe(0);

    // Explicit user verification clears the warning and removes invalid leads from sendable counts.
    await env.api('POST', `/api/campaigns/${c.id}/leads/verify`, { mode: 'unverified' });
    expect(verifierCalls).toBe(3);

    const after = (await env.api('GET', `/api/campaigns/${c.id}/launch-check`)).body.data;
    expect(after.lead_verification).toEqual({ total: 2, verified: 2, unverified: 0, risky: 0 });
    expect(after.warnings.some((w: string) => /not verified/.test(w))).toBe(false);
  });

  it('checks stored verification status without calling verifiers and supports on-demand verify-emails', async () => {
    let verifierCalls = 0;
    setLeadVerifier(async (_ctx, email) => {
      verifierCalls++;
      return {
        verdict: email === 'good@live.test' ? 'valid' : 'invalid',
        provider: 'quickemailverification',
        reason: email === 'good@live.test' ? 'valid' : 'invalid',
        role_based: false,
        checked_at: NOW.toISOString(),
      };
    });

    await env.api('POST', '/api/leads/multiple', { leads: [{ email: 'good@live.test' }] });

    // Read-only lookup: zero verifier calls.
    const lookup1 = (await env.api('POST', '/api/leads/verification-status', { emails: ['good@live.test', 'stranger@live.test'] })).body.data.results;
    expect(verifierCalls).toBe(0);
    expect(lookup1).toEqual([
      { email: 'good@live.test', status: 'unverified', lead_id: expect.any(Number), in_leads: true },
      { email: 'stranger@live.test', status: 'unverified', lead_id: null, in_leads: false },
    ]);

    // Explicit on-demand verification updates lead row and returns verdict.
    const verified = (await env.api('POST', '/api/leads/verify-emails', { emails: ['good@live.test', 'stranger@live.test'] })).body.data.results;
    expect(verifierCalls).toBe(2);
    expect(verified[0]).toMatchObject({ email: 'good@live.test', status: 'verified', verdict: 'valid' });
    expect(verified[1]).toMatchObject({ email: 'stranger@live.test', status: 'bounced', verdict: 'invalid' });

    const lookup2 = (await env.api('POST', '/api/leads/verification-status', { emails: ['good@live.test'] })).body.data.results;
    expect(lookup2[0].status).toBe('verified');
  });

  it('surfaces clear quota warnings when configured verification providers have exhausted their daily quota', async () => {
    env.ctx.gtm!.settings.set('QUICKEMAILVERIFICATION_API_KEY', 'qev-key');
    useCredits(env.ctx.db, 'quickemailverification', 100);

    // Direct waterfall check (skipSmtp avoids real DNS/port-25 in tests)
    const direct = await verifyEmailAddress(env.ctx, 'quota@live.test', { skipSmtp: true, force: true });
    expect(direct.verdict).toBe('unknown');
    expect(direct.issues?.some((w) => /QuickEmailVerification.*daily free quota reached/i.test(w))).toBe(true);

    // Route plumbing propagates issues into top-level warnings for UI toasts
    setLeadVerifier(async () => direct);
    const created = (await env.api('POST', '/api/leads/multiple', { leads: [{ email: 'quota@live.test' }] })).body.data;
    const single = await env.api('POST', `/api/leads/${created.lead_ids[0]}/verify`, { force: true });
    expect(single.status).toBe(200);
    expect(single.body.data.warnings.some((w: string) => /QuickEmailVerification.*daily free quota reached/i.test(w))).toBe(true);

    const adhoc = await env.api('POST', '/api/leads/verify-emails', { emails: ['quota@live.test'] });
    expect(adhoc.status).toBe(200);
    expect(adhoc.body.data.warnings.some((w: string) => /QuickEmailVerification.*daily free quota reached/i.test(w))).toBe(true);
  });
});
