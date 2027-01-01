import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';
import { setPoliteDelay } from '../src/sourcing/maps.ts';
import { FREE_SOURCES, freeResultMessage, freeSearchBody } from '../../web/src/lib/findSources.ts';

// Every free search on Home must work on a fresh install: no API keys, no AI model.
const answers: [string, unknown][] = [
  ['yc-oss', [{ name: 'Dripos', slug: 'dripos', website: 'https://dripos.example', one_liner: 'Restaurant software, point of sale', long_description: '', industry: 'B2B', tags: [] }]],
  ['nominatim.openstreetmap.org', [{ lat: '53.27', lon: '-9.05', display_name: 'Galway, Ireland', boundingbox: ['53.24', '53.31', '-9.14', '-8.96'] }]],
  ['/api/interpreter', { elements: [{ type: 'node', id: 1, lat: 53.27, lon: -9.05, tags: { name: 'Bay Dental', amenity: 'dentist' } }] }],
  ['boards-api.greenhouse.io', { jobs: [{ id: 1, title: 'Account Executive', absolute_url: 'https://acme.example/jobs/1', location: { name: 'Remote' }, updated_at: '2026-12-01T00:00:00Z' }] }],
  ['/public_members', [{ login: 'octo-dev', html_url: 'https://github.com/octo-dev' }]],
  ['/users/octo-dev', { login: 'octo-dev', name: 'Octo Dev', html_url: 'https://github.com/octo-dev' }],
  ['/members', [{ login: 'octo-dev', html_url: 'https://github.com/octo-dev' }]],
];

let env: TestEnv;
beforeAll(() => setPoliteDelay(0));
beforeEach(async () => {
  env = await makeEnv({
    fetch: (async (url: any) => {
      const hit = answers.find(([part]) => String(url).includes(part));
      return hit ? Response.json(hit[1]) : new Response('not found', { status: 404 });
    }) as any,
  });
});
afterEach(() => env.close());

describe('free searches on Home', () => {
  for (const source of FREE_SOURCES) {
    it(`${source.label}: every example opens a table without a key or an AI model`, async () => {
      expect((await env.api('GET', '/api/agent/config')).body.data.aiReady).toBe(false);
      for (const example of source.examples) {
        const r = await env.api('POST', '/api/gtm/find', freeSearchBody(source.id, example.query, example.place));
        // The stub directory holds one restaurant company, so other startup examples may find nothing.
        if (source.id === 'companies' && r.status === 404) continue;
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.rows).toBeGreaterThan(0);
        expect((await env.api('GET', `/api/gtm/tables/${r.body.id}`)).body.rows).toHaveLength(r.body.rows);
      }
      expect((await env.api('GET', '/api/gtm/tables')).body.length).toBeGreaterThan(0);
    });
  }

  it('waits until every required box has text', () => {
    expect(freeSearchBody('companies', '  ')).toBeNull();
    expect(freeSearchBody('google_maps', 'dentist')).toBeNull();
    expect(freeSearchBody('google_maps', ' dentist ', ' Galway ')).toEqual({ mode: 'google_maps', query: 'dentist', params: { location: 'Galway' }, limit: 50, table_name: 'dentist · Galway' });
    expect(freeSearchBody('jobs', 'acme.example')).toEqual({ mode: 'jobs', query: 'acme.example', limit: 50 });
  });

  it('says how much was found and where', () => {
    expect(freeResultMessage('google_maps', 25, 'OpenStreetMap')).toBe('Found 25 businesses (OpenStreetMap).');
    expect(freeResultMessage('companies', 1, 'YC directory')).toBe('Found 1 company (YC directory).');
  });
});
