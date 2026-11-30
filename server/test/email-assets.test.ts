import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeMail, makeEnv, openAllDay, type TestEnv } from './helpers.ts';
import { dispatch, plan } from '../src/engine/sequencer.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n% one-pager\n');

let env: TestEnv;
let mail: FakeMail;
beforeEach(async () => {
  mail = new FakeMail();
  env = await makeEnv({ mail, now: new Date('2026-10-12T14:00:00Z') });
});
afterEach(() => env.close());

const upload = (kind: string, filename: string, content: Buffer, content_type: string) =>
  env.api('POST', '/api/email-assets', { kind, filename, content_base64: content.toString('base64'), content_type });

describe('email images and attachments', () => {
  it('serves uploaded images publicly and rejects non-images', async () => {
    const r = await upload('image', 'chart.png', PNG, 'image/png');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const path = new URL(r.body.data.url).pathname;
    expect(path).toMatch(/^\/img\/[A-Za-z0-9_-]+\.png$/);
    const pub = await env.app.inject({ method: 'GET', url: path });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers['content-type']).toBe('image/png');
    expect(pub.rawPayload.equals(PNG)).toBe(true);
    expect((await env.app.inject({ method: 'GET', url: '/img/nope12345678.png' })).statusCode).toBe(404);
    // A PDF pretending to be an image is refused.
    expect((await upload('image', 'x.png', PDF, 'image/png')).status).toBe(422);
    // Attachments are never public.
    const att = await upload('attachment', 'one-pager.pdf', PDF, 'application/pdf');
    expect(att.body.data.url).toBeNull();
    const token = env.ctx.db.get('SELECT token FROM email_assets WHERE id = ?', [att.body.data.id])!.token;
    expect((await env.app.inject({ method: 'GET', url: `/img/${token}.png` })).statusCode).toBe(404);
  });

  it('sends step attachments and inline images with campaign emails', async () => {
    const img = (await upload('image', 'chart.png', PNG, 'image/png')).body.data;
    const att = (await upload('attachment', 'one-pager.pdf', PDF, 'application/pdf')).body.data;
    const sender = (await env.api('POST', '/api/sender-emails/imap-smtp', { name: 'Alex Morgan', email: 'alex@bear.test', password: 'pw', provider: 'google', daily_limit: 500 })).body.data;
    const c = (await env.api('POST', '/api/campaigns', { name: 'Files' })).body.data;
    const seq = await env.api('PUT', `/api/campaigns/${c.id}/sequence`, { steps: [
      { email_subject: 'Hi {FIRST_NAME}', email_body: `Hi {FIRST_NAME},\n\n![chart](${img.url})\n\nThe one-pager is attached.`, attachments: [{ id: att.id }] },
    ] });
    expect(seq.status, JSON.stringify(seq.body)).toBe(200);
    expect(seq.body.data.steps[0].attachments).toEqual([{ id: att.id, filename: 'one-pager.pdf', size: PDF.length, content_type: 'application/pdf' }]);

    // Saving without the field keeps the files; an empty list removes them.
    const kept = await env.api('PUT', `/api/campaigns/${c.id}/sequence`, { steps: [{ ...seq.body.data.steps[0], attachments: undefined }] });
    expect(kept.body.data.steps[0].attachments).toHaveLength(1);

    const preview = await env.api('POST', `/api/campaigns/${c.id}/preview`, { email_subject: 'Hi', email_body: 'Hi', attachments: [{ id: att.id }] });
    expect(preview.body.data.attachments).toHaveLength(1);
    expect(preview.body.data.warnings.map((w: any) => w.code)).toContain('attachments');
    // New campaigns send plain text, which leaves images out: say so.
    const plainPreview = await env.api('POST', `/api/campaigns/${c.id}/preview`, { email_subject: 'Hi', email_body: `![chart](${img.url})` });
    expect(plainPreview.body.data.warnings.map((w: any) => w.code)).toContain('plain_text_images');

    await env.api('POST', `/api/campaigns/${c.id}/attach-sender-emails`, { sender_email_ids: [sender.id] });
    const leads = (await env.api('POST', '/api/leads/multiple', { leads: [{ email: 'sam@client.test', first_name: 'Sam' }] })).body.data.lead_ids;
    await env.api('POST', `/api/campaigns/${c.id}/leads/attach-leads`, { lead_ids: leads });
    await env.api('PATCH', `/api/campaigns/${c.id}/update`, { plain_text: false });
    openAllDay(env.ctx, c.id);
    expect((await env.api('POST', `/api/campaigns/${c.id}/launch`)).status).toBe(200);
    plan(env.ctx);
    env.ctx.db.run(`UPDATE scheduled_emails SET scheduled_at = ? WHERE status = 'scheduled'`, [env.ctx.now().toISOString()]);
    await dispatch(env.ctx, 10);

    expect(mail.sent).toHaveLength(1);
    const msg = mail.sent[0]!.msg;
    expect(msg.html).toContain(`<img src="${img.url}"`);
    expect(msg.attachments?.map((a) => a.filename)).toEqual(['one-pager.pdf']);
    expect(msg.attachments?.[0]!.content.equals(PDF)).toBe(true);
    const row = env.ctx.db.get(`SELECT * FROM sent_emails WHERE kind = 'campaign'`)!;
    expect(JSON.parse(row.attachments)[0].filename).toBe('one-pager.pdf');
    // The sent copy's file opens from the conversation.
    const dl = await env.raw('GET', `/api/sent-emails/${row.id}/attachments/0`);
    expect(dl.statusCode).toBe(200);

    // Duplicating the campaign keeps the files.
    const dup = (await env.api('POST', `/api/campaigns/${c.id}/duplicate`)).body.data;
    const dseq = (await env.api('GET', `/api/campaigns/${dup.id}/sequence`)).body.data;
    expect(dseq.steps[0].attachments).toHaveLength(1);
  });

  it('places uploaded images in inbox emails', async () => {
    const img = (await upload('image', 'shot.png', PNG, 'image/png')).body.data;
    const sender = (await env.api('POST', '/api/sender-emails/imap-smtp', { name: 'Alex', email: 'alex@bear.test', password: 'pw', provider: 'google', daily_limit: 50 })).body.data;
    const r = await env.api('POST', '/api/replies/new', { sender_email_id: sender.id, to_emails: ['sam@client.test'], subject: 'Dashboard', message: `Here it is:\n\n![shot](${img.url})` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(mail.sent.at(-1)!.msg.html).toContain(`<img src="${img.url}"`);
  });
});
