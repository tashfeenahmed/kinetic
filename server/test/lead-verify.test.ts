import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeMail, makeEnv, openAllDay, type TestEnv } from './helpers.ts';
import { setRecipientResolver } from '../src/engine/recipientDomain.ts';
import { detectDomainTypo, isRoleAddress, setLeadVerifier, verifyEmailAddress } from '../src/engine/leadVerify.ts';
import { setHttpFetch } from '../src/gtm/lib/http.ts';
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
});
