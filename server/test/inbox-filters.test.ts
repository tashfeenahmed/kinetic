import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';

const NOW = new Date('2026-10-20T12:00:00.000Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let env: TestEnv;
let uid = 0;

beforeEach(async () => {
  uid = 0;
  env = await makeEnv({ now: NOW });
});

afterEach(() => env.close());

const db = () => env.ctx.db;

function workspaceId(): number {
  return db().get<{ id: number }>('SELECT id FROM workspaces ORDER BY id LIMIT 1')!.id;
}

function insertLead(wsId: number, email: string): number {
  return db().insert('leads', { workspace_id: wsId, email, first_name: email.split('@')[0] });
}

function insertThread(wsId: number, leadId: number | null, subject = 'Re: hello'): number {
  return db().insert('threads', { workspace_id: wsId, lead_id: leadId, subject, last_message_at: NOW.toISOString() });
}

function insertReply(wsId: number, opts: {
  leadId?: number | null;
  threadId?: number | null;
  folder?: 'inbox' | 'spam' | 'bounced';
  fromEmail?: string;
  subject?: string;
  bodyText?: string;
  interested?: 0 | 1;
  automated?: 0 | 1;
  read?: 0 | 1;
  category?: string;
  receivedAt: string;
}): number {
  const n = ++uid;
  return db().insert('replies', {
    workspace_id: wsId,
    lead_id: opts.leadId ?? null,
    thread_id: opts.threadId ?? null,
    folder: opts.folder ?? 'inbox',
    message_id: `msg-${n}@test.local`,
    from_email: opts.fromEmail ?? `lead${n}@acme.test`,
    subject: opts.subject ?? `Subject ${n}`,
    body_text: opts.bodyText ?? `Body ${n}`,
    interested: opts.interested ?? 0,
    automated: opts.automated ?? 0,
    read: opts.read ?? 0,
    category: opts.category ?? (opts.automated ? 'auto_reply' : opts.interested ? 'interested' : 'reply'),
    received_at: opts.receivedAt,
  });
}

describe('inbox deep-link filters (/api/replies & /api/sent-emails)', () => {
  it('filters replies by status and days matching workspace stats definitions', async () => {
    const wsId = workspaceId();
    const l1 = insertLead(wsId, 'a@acme.test');
    const l2 = insertLead(wsId, 'b@acme.test');
    const l3 = insertLead(wsId, 'c@acme.test');
    const l4 = insertLead(wsId, 'd@acme.test');
    const l5 = insertLead(wsId, 'e@acme.test');

    const rInterested2d = insertReply(wsId, { leadId: l1, threadId: insertThread(wsId, l1), interested: 1, automated: 0, receivedAt: daysAgo(2) });
    const rInterested12d = insertReply(wsId, { leadId: l2, threadId: insertThread(wsId, l2), interested: 1, automated: 0, receivedAt: daysAgo(12) });
    const rInterested45d = insertReply(wsId, { leadId: l3, threadId: insertThread(wsId, l3), interested: 1, automated: 0, receivedAt: daysAgo(45) });
    const rHuman5d = insertReply(wsId, { leadId: l4, threadId: insertThread(wsId, l4), interested: 0, automated: 0, receivedAt: daysAgo(5) });
    // Even if an automated message has interested=1, it must be excluded from interested & not_automated (matching stats).
    const rAuto1d = insertReply(wsId, { leadId: l5, threadId: insertThread(wsId, l5), interested: 1, automated: 1, receivedAt: daysAgo(1) });

    const stats7 = (await env.api('GET', '/api/workspaces/v1.1/stats?days=7')).body.data;
    const interested7 = await env.api('GET', '/api/replies?status=interested&days=7');
    expect(interested7.status).toBe(200);
    expect(interested7.body.data.map((r: any) => r.id)).toEqual([rInterested2d]);
    expect(interested7.body.meta.total).toBe(stats7.interested);

    const stats30 = (await env.api('GET', '/api/workspaces/v1.1/stats?days=30')).body.data;
    const interested30 = await env.api('GET', '/api/replies?status=interested&days=30');
    expect(interested30.body.data.map((r: any) => r.id)).toEqual([rInterested2d, rInterested12d]);
    expect(interested30.body.meta.total).toBe(stats30.interested);

    const human30 = await env.api('GET', '/api/replies?status=not_automated&days=30');
    expect(human30.body.data.map((r: any) => r.id)).toEqual([rInterested2d, rHuman5d, rInterested12d]);
    expect(human30.body.meta.total).toBe(stats30.unique_replies);

    // Backwards compatibility: omitting days returns all ages, still excluding automated from interested.
    const interestedAll = await env.api('GET', '/api/replies?status=interested');
    expect(interestedAll.body.data.map((r: any) => r.id)).toEqual([rInterested2d, rInterested12d, rInterested45d]);
    expect(interestedAll.body.data.some((r: any) => r.id === rAuto1d)).toBe(false);

    // Invalid days values are rejected with 422.
    expect((await env.api('GET', '/api/replies?days=0')).status).toBe(422);
    expect((await env.api('GET', '/api/replies?days=366')).status).toBe(422);
    expect((await env.api('GET', '/api/replies?days=abc')).status).toBe(422);
  });

  it('returns the newest matching message per thread and keeps NULL thread_id rows distinct', async () => {
    const wsId = workspaceId();
    const leadId = insertLead(wsId, 'thread@acme.test');
    const threadId = insertThread(wsId, leadId);

    // Earlier interested human reply, followed later in the same thread by an automated OOO reply.
    const rHuman = insertReply(wsId, { leadId, threadId, interested: 1, automated: 0, receivedAt: daysAgo(3) });
    const rAuto = insertReply(wsId, { leadId, threadId, interested: 0, automated: 1, receivedAt: daysAgo(1) });

    // Two standalone replies with NULL thread_id must not collapse together.
    const rNull1 = insertReply(wsId, { threadId: null, interested: 1, automated: 0, receivedAt: daysAgo(4) });
    const rNull2 = insertReply(wsId, { threadId: null, interested: 1, automated: 0, receivedAt: daysAgo(2) });

    const interested = await env.api('GET', '/api/replies?status=interested');
    expect(interested.status).toBe(200);
    expect(interested.body.data.map((r: any) => r.id)).toEqual([rNull2, rHuman, rNull1]);
    expect(interested.body.data[0].thread_count).toBe(1);
    expect(interested.body.data[1].thread_count).toBe(2);
    expect('_rn' in interested.body.data[0]).toBe(false);

    const notAuto = await env.api('GET', '/api/replies?status=not_automated');
    expect(notAuto.body.data.map((r: any) => r.id)).toEqual([rNull2, rHuman, rNull1]);

    const autoOnly = await env.api('GET', '/api/replies?status=automated');
    expect(autoOnly.body.data.map((r: any) => r.id)).toEqual([rAuto]);

    const all = await env.api('GET', '/api/replies');
    expect(all.body.data.map((r: any) => r.id)).toEqual([rAuto, rNull2, rNull1]);
  });

  it('enforces workspace boundaries when filtering replies', async () => {
    const ws1 = workspaceId();
    const ws2 = db().insert('workspaces', { name: 'Other Workspace' });
    const l1 = insertLead(ws1, 'mine@acme.test');
    const l2 = insertLead(ws2, 'theirs@other.test');
    const t1 = insertThread(ws1, l1);

    const r1 = insertReply(ws1, { leadId: l1, threadId: t1, interested: 1, automated: 0, receivedAt: daysAgo(1) });
    insertReply(ws2, { leadId: l2, threadId: t1, interested: 1, automated: 0, receivedAt: daysAgo(1) });
    insertReply(ws2, { leadId: l2, threadId: null, interested: 1, automated: 0, receivedAt: daysAgo(1) });

    const res = await env.api('GET', '/api/replies?status=interested&days=30');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: any) => r.id)).toEqual([r1]);
    expect(res.body.data[0].thread_count).toBe(1);
    expect(res.body.meta.total).toBe(1);
  });

  it('filters sent emails by optional days window without breaking unfiltered requests', async () => {
    const wsId = workspaceId();
    const sRecent = db().insert('sent_emails', {
      workspace_id: wsId, kind: 'manual', message_id: 's1@test.local', to_email: 'a@acme.test',
      subject: 'Recent', body_text: 'Hi', sent_at: daysAgo(3),
    });
    const sOld = db().insert('sent_emails', {
      workspace_id: wsId, kind: 'manual', message_id: 's2@test.local', to_email: 'b@acme.test',
      subject: 'Old', body_text: 'Old hi', sent_at: daysAgo(40),
    });

    const filtered = await env.api('GET', '/api/sent-emails?days=30');
    expect(filtered.status).toBe(200);
    expect(filtered.body.data.map((s: any) => s.id)).toEqual([sRecent]);

    const all = await env.api('GET', '/api/sent-emails');
    expect(all.status).toBe(200);
    expect(all.body.data.map((s: any) => s.id)).toEqual([sRecent, sOld]);
  });
});
