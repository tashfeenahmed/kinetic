import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { Resolver } from 'node:dns/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.ts';
import type { Config } from '../src/config.ts';
import { silentLogger, type Ctx } from '../src/context.ts';
import { Db } from '../src/db/db.ts';
import { DemoMail } from '../src/demo/mail.ts';
import { DEMO_LOGIN, isDemo } from '../src/demo/mode.ts';
import { seedDemo } from '../src/demo/seed.ts';
import { checkDomain } from '../src/lib/dns.ts';
import { syncSender } from '../src/engine/inbox.ts';
import { makeEnv } from './helpers.ts';

let dir: string;
let config: Config;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'kinetic-demo-'));
  config = { port: 0, host: '127.0.0.1', dataDir: dir, dbPath: join(dir, 'kinetic.db'), publicUrl: 'http://localhost', appKey: randomBytes(32), workers: false, logLevel: 'silent', tickScale: 1, trustProxy: () => true };
});
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

describe('demo data', () => {
  it('runs real campaigns, replies, a bounce and warmup without touching the network', async () => {
    const connect = vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(() => { throw new Error('the demo opened a connection'); });
    const web = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('the demo made a request'));
    await seedDemo(config);
    expect(connect).not.toHaveBeenCalled();
    expect(web).not.toHaveBeenCalled();

    const db = new Db(config.dbPath);
    const n = (sql: string) => db.get<{ n: number }>(`SELECT COUNT(*) n FROM ${sql}`)!.n;
    expect(isDemo(db)).toBe(true);
    expect(n(`sent_emails WHERE kind = 'campaign'`)).toBeGreaterThan(24); // follow-ups went out too
    expect(n(`replies WHERE category = 'interested' OR interested = 1`)).toBeGreaterThan(0);
    expect(n(`replies WHERE category = 'unsubscribe'`)).toBe(1);
    expect(n(`leads WHERE status = 'bounced'`)).toBe(1);
    expect(n(`warmup_emails WHERE landed_folder = 'inbox'`)).toBeGreaterThan(50);
    expect(n('gtm_rows')).toBe(24);
    expect(n(`leads WHERE email NOT LIKE '%.test'`)).toBe(0);
    expect(n(`sender_emails WHERE status != 'Connected'`)).toBe(0);

    const ctx: Ctx = { db, config, log: silentLogger, mail: new DemoMail(db), now: () => new Date(), fetch: globalThis.fetch };
    const app = await buildApp(ctx);
    expect((await app.inject('/api/auth/status')).json().data.demo).toEqual(DEMO_LOGIN);
    expect((await app.inject({ method: 'POST', url: '/api/auth/login', payload: DEMO_LOGIN })).statusCode).toBe(200);
    for (const nameServer of [undefined, new Resolver()]) expect((await checkDomain('getbearmail.test', nameServer)).ok).toBe(true); // the UI's DNS labels
    await app.close();
    db.close();
    await expect(seedDemo(config)).rejects.toThrow(/already has users/); // never writes over an existing install
  });
});

describe('demo mail', () => {
  it('delivers between connected mailboxes and drops everything else', async () => {
    const env = await makeEnv({ mail: (db) => new DemoMail(db) });
    const mail = env.ctx.mail as DemoMail;
    const add = async (email: string) => (await env.api('POST', '/api/sender-emails/imap-smtp', { name: 'Demo', email, password: 'x', imap_server: 'imap.demo.test', imap_port: 993, smtp_server: 'smtp.demo.test', smtp_port: 465 })).body.data;
    const a = await add('a@demo.test');
    await add('b@demo.test');
    const row = (email: string) => env.ctx.db.get('SELECT * FROM sender_emails WHERE email = ?', [email])!;
    const msg = { from: { name: 'Demo', email: a.email }, subject: 'Hello', text: 'Hi' };
    await mail.send(row('a@demo.test'), { ...msg, to: 'b@demo.test, someone@real.example', messageId: 'one@demo.test' });
    expect(mail.deliver('someone@real.example', 'Subject: x\r\n\r\nx')).toBe(false);
    expect(await syncSender(env.ctx, row('b@demo.test'))).toBe(1);
    expect(env.ctx.db.get('SELECT subject FROM replies')).toEqual({ subject: 'Hello' });
    expect(await syncSender(env.ctx, row('b@demo.test'))).toBe(0); // nothing new the second time
    expect(await syncSender(env.ctx, row('a@demo.test'))).toBe(0);
    await env.close();
  });

  it('a normal install is not a demo', async () => {
    const env = await makeEnv();
    expect((await env.api('GET', '/api/auth/status')).body.data.demo).toBeNull();
    await env.close();
  });
});
