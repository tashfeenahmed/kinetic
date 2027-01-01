import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { parseTrustProxy } from '../src/lib/proxy.ts';

let env: TestEnv | undefined;
afterEach(async () => { await env?.close(); env = undefined; });

/** Tries a wrong password on twelve accounts and returns the answers. */
async function spray(remoteAddress: string, forwarded: (n: number) => string) {
  const codes: number[] = [];
  for (let n = 1; n <= 12; n++) {
    const r = await env!.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress, headers: { 'x-forwarded-for': forwarded(n) }, payload: { email: `person${n}@bear.test`, password: 'wrong' } });
    codes.push(r.statusCode);
  }
  return codes;
}
const BLOCKED_AFTER_5 = [...Array(5).fill(422), ...Array(7).fill(429)];
const NEVER_BLOCKED = Array(12).fill(422);

describe('TRUST_PROXY', () => {
  it('a made-up address does not help a script that connects directly', async () => {
    env = await makeEnv();
    expect(await spray('198.51.100.7', (n) => `203.0.113.${n}`)).toEqual(BLOCKED_AFTER_5);
  });

  it('a made-up address does not help behind a proxy that adds the real one', async () => {
    env = await makeEnv();
    expect(await spray('127.0.0.1', (n) => `203.0.113.${n}, 198.51.100.7`)).toEqual(BLOCKED_AFTER_5);
  });

  it('visitors behind a trusted proxy have their own limits', async () => {
    env = await makeEnv({ trustProxy: 'loopback, 192.0.2.0/24' });
    expect(await spray('192.0.2.10', (n) => `203.0.113.${n}`)).toEqual(NEVER_BLOCKED);
    expect(await spray('192.168.1.20', (n) => `203.0.113.${n}`)).toEqual(BLOCKED_AFTER_5); // not on the list
  });

  it('visitor tracking takes the address from a header only behind a trusted proxy', async () => {
    env = await makeEnv({ trustProxy: 'loopback' });
    const site = (await env.api('POST', '/api/visitors/sites', { domain: 'mysite.com' })).body;
    const key = site.site_key ?? site.data.site_key;
    const visit = (remoteAddress: string, sid: string) => env!.app.inject({
      method: 'POST', url: '/api/v/collect', remoteAddress,
      headers: { 'content-type': 'text/plain', origin: 'https://mysite.com', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'cf-connecting-ip': '203.0.113.9' },
      payload: JSON.stringify({ k: key, t: 'pv', sid, vid: sid, u: 'https://mysite.com/' }),
    });
    expect((await visit('127.0.0.1', 'tunnel')).statusCode).toBe(204);
    expect((await visit('198.51.100.7', 'direct')).statusCode).toBe(204);
    expect(env.ctx.db.all('SELECT ip FROM visitor_sessions ORDER BY id').map((r) => r.ip)).toEqual(['203.0.113.9', '198.51.100.7']);
  });

  it('reads names, addresses and ranges, and refuses anything else', () => {
    const trusted = (setting: string, ...addresses: string[]) => addresses.map(parseTrustProxy(setting));
    expect(trusted('private', '127.0.0.1', '::1', '::ffff:172.18.0.1', '192.168.1.5', 'fe80::1%en0', 'fd00::1')).toEqual(Array(6).fill(true));
    expect(trusted('private', '172.32.0.1', '203.0.113.1', '::ffff:203.0.113.1', '2001:db8::1', '', 'unix')).toEqual(Array(6).fill(false));
    expect(trusted('loopback', '127.0.0.1', '192.168.1.5')).toEqual([true, false]);
    expect(trusted('none', '127.0.0.1')).toEqual([false]);
    expect(trusted('all', '203.0.113.1')).toEqual([true]);
    expect(trusted('Loopback, 203.0.113.0/24, 2001:db8::/32, 198.51.100.7', '203.0.113.200', '2001:db8::5', '198.51.100.7', '198.51.100.8')).toEqual([true, true, true, false]);
    for (const wrong of ['true', 'cloudflare', '203.0.113.0/33', '203.0.113.0/', '0.0.0.0/0', '1.2.3.4/8/9', 'private, all']) expect(() => parseTrustProxy(wrong), wrong).toThrow(/TRUST_PROXY/);
  });
});
