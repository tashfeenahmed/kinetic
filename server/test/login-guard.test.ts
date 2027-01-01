import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { jobs } from '../src/engine/worker.ts';
import { createLoginGuard, networkOf } from '../src/lib/loginGuard.ts';

describe('login guard', () => {
  const DAY = 86_400_000;
  it('locks after 5 failures inside the window and frees the budget when it passes', () => {
    const g = createLoginGuard();
    const t0 = Date.now();
    for (let i = 0; i < 5; i++) expect(g.check('k', t0)).toBe(0), g.failure('k', t0);
    expect(g.check('k', t0)).toBeGreaterThan(0);
    // After the window elapses, attempts are allowed again.
    expect(g.check('k', t0 + 15 * 60_000 + 1)).toBe(0);
    expect(g.check('k', t0 + DAY)).toBe(0);
  });

  it('a success clears the budget', () => {
    const g = createLoginGuard();
    const t0 = Date.now();
    for (let i = 0; i < 4; i++) g.failure('k', t0);
    g.clear('k');
    expect(g.check('k', t0)).toBe(0);
  });

  it('the failure counter window restarts from the first failure of a new window', () => {
    const g = createLoginGuard();
    const t0 = Date.now();
    g.failure('k', t0);
    // Old entry expired: this failure opens a fresh window, not a 2-failure one.
    g.failure('k', t0 + 15 * 60_000 + 1);
    expect(g.check('k', t0 + 15 * 60_000 + 1)).toBe(0);
  });

  it('counts an IPv6 /64 as one network', () => {
    expect(networkOf('10.0.0.1')).toBe('10.0.0.1');
    expect(networkOf('::ffff:10.0.0.1')).toBe('10.0.0.1');
    expect(networkOf('2001:db8:1:2:3::9')).toBe(networkOf('2001:db8:1:2:ffff::1'));
    expect(networkOf('2001:db8:1:3::9')).not.toBe(networkOf('2001:db8:1:2::9'));
  });
});

describe('POST /api/auth/login rate limit', () => {
  let env: TestEnv;
  beforeEach(async () => { env = await makeEnv(); });
  afterEach(() => env.close());

  const tryLogin = (password: string) =>
    env.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'admin@bear.test', password } });

  it('blocks the 6th wrong password in 15 minutes with a 429 and retry-after', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await tryLogin('wrong');
      expect(r.statusCode).toBe(422);
    }
    const blocked = await tryLogin('wrong');
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error).toBe('too_many_attempts');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    // Even the RIGHT password is refused while locked: the budget exists to stop oracles.
    const right = await tryLogin('password123');
    expect(right.statusCode).toBe(429);
  });

  it('a good login before the cap clears nothing for other accounts', async () => {
    for (let i = 0; i < 3; i++) await tryLogin('wrong');
    const ok = await tryLogin('password123');
    expect(ok.statusCode).toBe(200);
  });

  it('a script with a new address for every guess gets ten an hour, and the owner goes on', async () => {
    let n = 0;
    const login = (email: string, password: string, ip = `198.51.100.${++n}`, cookies: Record<string, string> = {}) =>
      env.app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password }, headers: { 'x-forwarded-for': ip }, cookies });
    const first = await login('admin@bear.test', 'password123', '203.0.113.5');
    expect(first.statusCode).toBe(200);
    const browser = first.cookies.find((c) => c.name === 'k_browser')!;
    expect(browser.httpOnly).toBe(true);
    // The same answers with and without an account.
    for (const email of ['admin@bear.test', 'nobody@bear.test']) {
      const codes: number[] = [];
      for (let i = 0; i < 12; i++) codes.push((await login(email, `guess ${i}`)).statusCode);
      expect(codes).toEqual([...Array(10).fill(422), 429, 429]);
    }
    expect((await login('admin@bear.test', 'password123')).statusCode).toBe(429);
    // The known network, and the known browser on a new network.
    expect((await login('admin@bear.test', 'typo', '203.0.113.5')).statusCode).toBe(422);
    expect((await login('admin@bear.test', 'password123', '203.0.113.5')).statusCode).toBe(200);
    expect((await login('admin@bear.test', 'password123', '203.0.113.99', { k_browser: browser.value })).statusCode).toBe(200);
    // A made-up browser cookie does not help.
    expect((await login('admin@bear.test', 'password123', undefined, { k_browser: 'a'.repeat(43) })).statusCode).toBe(429);
  });

  it('forgets a place after 90 days, also when nobody signs in', async () => {
    const places = () => env.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM login_known')!.n;
    const start = env.clock.now.getTime();
    const later = async (days: number) => {
      env.clock.now = new Date(start + days * 86_400_000);
      await jobs(env.ctx).find((j) => j.name === 'login-places')!.run(env.ctx);
    };
    await tryLogin('password123');
    const before = places();
    expect(before).toBeGreaterThan(0);
    await later(89);
    expect(places()).toBe(before);
    await later(91);
    expect(places()).toBe(0);
  });
});
