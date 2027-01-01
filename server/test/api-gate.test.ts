import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { routeDocs } from '../src/http.ts';

let env: TestEnv;
beforeAll(async () => { env = await makeEnv(); });
afterAll(() => env.close());

/** The same address as the router reads it, typed in other ways. */
const spellings = (url: string) => [
  url,
  url.replace('/api/', '/%61pi/'),
  url.replace('/api/', '/a%70%69/'),
  url.replace('/api/', '/api%2F'),
  url.replace('/api/', '//api/'),
  url.replace('/api/', '/API/'),
];
const filled = (url: string) => url.replace(/:[a-zA-Z_]+/g, '1').replace('*', 'x');

describe('the API gate', () => {
  it('no route answers without a sign-in, however its address is typed', async () => {
    const closed = [
      ...routeDocs.filter((r) => r.url.startsWith('/api/') && !r.public).map((r) => ({ method: r.method as string, url: r.url })),
      ...['/api/agent/sessions/:id/events', '/api/knowledge/research/:id/events', '/api/gtm/tables/:id/events'].map((url) => ({ method: 'GET', url })),
    ];
    expect(closed.length).toBeGreaterThan(400);
    const open: string[] = [];
    for (const { method, url } of closed) {
      for (const typed of spellings(filled(url))) {
        const res = await env.app.inject({ method: method as any, url: typed, ...(method === 'GET' ? {} : { payload: {} }) });
        // 401 from the gate, or 404 because no such route exists. A page of the web app is fine too.
        const page = String(res.headers['content-type'] ?? '').startsWith('text/html');
        if (res.statusCode !== 401 && res.statusCode !== 404 && !page) open.push(`${method} ${typed} -> ${res.statusCode}`);
      }
      const plain = await env.app.inject({ method: method as any, url: filled(url), ...(method === 'GET' ? {} : { payload: {} }) });
      if (plain.statusCode !== 401) open.push(`${method} ${url} -> ${plain.statusCode}`);
    }
    expect(open).toEqual([]);
  });

  it('signed-in callers and public routes work as before', async () => {
    for (const url of ['/api/gtm/keys', '/api/gtm/catalog', '/api/sources', '/%61pi/gtm/keys']) expect((await env.api('GET', url)).status, url).toBe(200);
    for (const url of ['/healthz', '/robots.txt', '/api/openapi.json', '/%61pi/openapi.json']) expect((await env.app.inject({ url })).statusCode, url).toBe(200);
    expect((await env.app.inject({ url: '/api/no-such-route' })).statusCode).toBe(401);
  });

  it('viewers see which keys are set, but cannot send a test message', async () => {
    env.ctx.db.run("UPDATE workspace_members SET role = 'viewer'");
    try {
      expect((await env.api('GET', '/api/gtm/keys')).status).toBe(200);
      expect((await env.api('POST', '/api/gtm/keys/test/slack', {})).status).toBe(403);
    } finally { env.ctx.db.run("UPDATE workspace_members SET role = 'admin'"); }
  });
});
