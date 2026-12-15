import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';

let env: TestEnv;

beforeEach(async () => {
  env = await makeEnv({ now: new Date('2026-10-12T14:00:00Z') });
});
afterEach(() => env.close());

async function tableEmails(tableId: number): Promise<string[]> {
  const res = await env.api('GET', `/api/gtm/tables/${tableId}/rows?limit=500`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (res.body.rows as { values: Record<string, unknown> }[]).map((r) => String(r.values.Email));
}

describe('POST /api/gtm/tables/from-leads', () => {
  it('creates a table from only the 1 filtered match out of 4 workspace leads', async () => {
    await env.api('POST', '/api/leads/multiple', {
      leads: [
        { email: 'ada@kite.test', first_name: 'Ada', company: 'Kite', custom_variables: { tier: 'enterprise' } },
        { email: 'bob@acme.test', first_name: 'Bob', company: 'Acme' },
        { email: 'cara@globex.test', first_name: 'Cara', company: 'Globex' },
        { email: 'dan@initech.test', first_name: 'Dan', company: 'Initech' },
      ],
    });

    const created = await env.api('POST', '/api/gtm/tables/from-leads', { filters: { search: 'Kite' } });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.rows).toBe(1);
    expect(await tableEmails(created.body.id)).toEqual(['ada@kite.test']);

    const t = (await env.api('GET', `/api/gtm/tables/${created.body.id}`)).body;
    expect(t.table.name).toBe('Leads · Kite (1)');
    const tierCol = t.columns.find((c: any) => c.name === 'tier');
    expect(tierCol).toBeTruthy();
    expect(t.rows[0].cells[tierCol.id].value).toBe('enterprise');
  });

  it('supports list, tag, status, email-stat, and combined filters using the same logic as GET /api/leads', async () => {
    const listA = (await env.api('POST', '/api/lead-lists', { name: 'Founders' })).body.data.id as number;
    const listB = (await env.api('POST', '/api/lead-lists', { name: 'Engineers' })).body.data.id as number;
    const tagHot = (await env.api('POST', '/api/tags', { name: 'Hot' })).body.data.id as number;

    const l1 = (await env.api('POST', '/api/leads', { email: 'f1@kite.test', company: 'Kite', lead_list_id: listA })).body.data.id as number;
    const l2 = (await env.api('POST', '/api/leads', { email: 'f2@acme.test', company: 'Acme', lead_list_id: listA })).body.data.id as number;
    const l3 = (await env.api('POST', '/api/leads', { email: 'e1@kite.test', company: 'Kite', lead_list_id: listB })).body.data.id as number;

    await env.api('PATCH', `/api/leads/${l1}/update-status`, { status: 'verified' });
    await env.api('PATCH', `/api/leads/${l2}/update-status`, { status: 'verified' });
    await env.api('POST', '/api/tags/attach-to-leads', { tag_ids: [tagHot], lead_ids: [l1, l3] });

    env.ctx.db.insert('sent_emails', {
      workspace_id: 1, kind: 'campaign', lead_id: l1, message_id: 'm1@x', to_email: 'f1@kite.test',
      subject: 'hi', opens: 4, clicks: 1, bounced: 0, sent_at: '2026-10-10T10:00:00Z', tracking_token: 'tok1',
    });

    // List-only filter via filters object
    const byList = await env.api('POST', '/api/gtm/tables/from-leads', { filters: { lead_list_id: listA } });
    expect(byList.status, JSON.stringify(byList.body)).toBe(200);
    expect((await tableEmails(byList.body.id)).sort()).toEqual(['f1@kite.test', 'f2@acme.test']);
    const listTable = (await env.api('GET', `/api/gtm/tables/${byList.body.id}`)).body;
    expect(listTable.table.name).toBe('Leads · Founders');

    // Combined list + tag + status + stat filter matches GET /api/leads exactly
    const combo = { lead_list_id: String(listA), tag_id: String(tagHot), status: 'verified', opens_min: '3' };
    const listRes = await env.api('GET', `/api/leads?lead_list_id=${listA}&tag_id=${tagHot}&status=verified&opens_min=3`);
    const tableRes = await env.api('POST', '/api/gtm/tables/from-leads', { filters: combo });
    expect(tableRes.status, JSON.stringify(tableRes.body)).toBe(200);
    expect(await tableEmails(tableRes.body.id)).toEqual(listRes.body.data.map((x: any) => x.email));
    expect(tableRes.body.rows).toBe(1);
  });

  it('selects all filtered matches across multiple pages with no page truncation', async () => {
    const matching = Array.from({ length: 65 }, (_, i) => ({
      email: `match${i}@kite.test`,
      first_name: `Match${i}`,
      company: 'Kite MultiPage',
    }));
    const others = Array.from({ length: 15 }, (_, i) => ({
      email: `other${i}@globex.test`,
      first_name: `Other${i}`,
      company: 'Globex',
    }));
    await env.api('POST', '/api/leads/multiple', { leads: [...matching, ...others] });

    // Confirm the filter spans more than one 50-row page in GET /api/leads.
    const page1 = await env.api('GET', '/api/leads?search=Kite+MultiPage&per_page=50&page=1');
    expect(page1.body.data).toHaveLength(50);
    expect(page1.body.meta.total).toBe(65);
    expect(page1.body.meta.last_page).toBe(2);

    const created = await env.api('POST', '/api/gtm/tables/from-leads', { filters: { search: 'Kite MultiPage' } });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.rows).toBe(65);
    const emails = await tableEmails(created.body.id);
    expect(emails).toHaveLength(65);
    expect(emails.every((e) => e.endsWith('@kite.test'))).toBe(true);
  });

  it('supports explicit lead_ids, campaign_id, list_id, and all: true selections', async () => {
    const listId = (await env.api('POST', '/api/lead-lists', { name: 'VIP' })).body.data.id as number;
    const campId = (await env.api('POST', '/api/campaigns', { name: 'Spring' })).body.data.id as number;
    const bulk = await env.api('POST', '/api/leads/multiple', {
      leads: [
        { email: 'a@one.test', first_name: 'A' },
        { email: 'b@two.test', first_name: 'B' },
        { email: 'c@three.test', first_name: 'C' },
      ],
      lead_list_id: listId,
    });
    const ids = bulk.body.data.lead_ids as number[];
    await env.api('POST', `/api/campaigns/${campId}/leads/attach-leads`, { lead_ids: [ids[0]!] });

    const byIds = await env.api('POST', '/api/gtm/tables/from-leads', { lead_ids: [ids[1]!] });
    expect(byIds.status).toBe(200);
    expect(await tableEmails(byIds.body.id)).toEqual(['b@two.test']);

    const byCamp = await env.api('POST', '/api/gtm/tables/from-leads', { campaign_id: campId });
    expect(byCamp.status).toBe(200);
    expect(await tableEmails(byCamp.body.id)).toEqual(['a@one.test']);

    const byList = await env.api('POST', '/api/gtm/tables/from-leads', { list_id: listId });
    expect(byList.status).toBe(200);
    expect(byList.body.rows).toBe(3);

    const byAll = await env.api('POST', '/api/gtm/tables/from-leads', { all: true });
    expect(byAll.status).toBe(200);
    expect(byAll.body.rows).toBe(3);

    // Existing integrations can send more than one legacy selector. IDs take precedence.
    const legacy = await env.api('POST', '/api/gtm/tables/from-leads', { lead_ids: [ids[1]!], list_id: listId, all: true });
    expect(legacy.status).toBe(200);
    expect(await tableEmails(legacy.body.id)).toEqual(['b@two.test']);
    const empty = await env.api('POST', '/api/lead-lists', { name: 'New list' });
    const emptyTable = await env.api('POST', '/api/gtm/tables/from-leads', { list_id: empty.body.data.id });
    expect(emptyTable.status).toBe(200);
    expect(emptyTable.body.rows).toBe(0);
  });

  it('rejects empty, unknown, malformed, conflicting, or zero-match filters without creating a table', async () => {
    await env.api('POST', '/api/leads/multiple', {
      leads: [
        { email: 'a@kite.test', company: 'Kite' },
        { email: 'b@acme.test', company: 'Acme' },
      ],
    });

    const badPayloads: [string, Record<string, unknown>, number[]][] = [
      ['no selector', {}, [400]],
      ['all: false only', { all: false }, [400]],
      ['empty lead_ids', { lead_ids: [] }, [422]],
      ['empty filters object', { filters: {} }, [400]],
      ['empty search string', { filters: { search: '' } }, [400]],
      ['whitespace-only search', { filters: { search: '   ' } }, [400]],
      ['sort-only filter', { filters: { sort: 'opens' } }, [400]],
      ['without_campaign false only', { filters: { without_campaign: false } }, [400]],
      ['unknown filter key', { filters: { bogus: '1' } }, [400]],
      ['invalid numeric filter', { filters: { opens_min: 'many' } }, [422]],
      ['zero lead_list_id', { filters: { lead_list_id: 0 } }, [400]],
      ['invalid idCsv', { filters: { in_campaign_ids: 'abc' } }, [400]],
      ['conflicting selectors', { filters: { search: 'Kite' }, all: true }, [400]],
      ['valid filter with no matches', { filters: { search: 'DoesNotExist' } }, [400]],
    ];

    for (const [label, payload, statuses] of badPayloads) {
      const r = await env.api('POST', '/api/gtm/tables/from-leads', payload);
      expect(statuses, `${label}: got ${r.status} ${JSON.stringify(r.body)}`).toContain(r.status);
    }

    // Confirm none of the rejected requests created a stray table.
    const tables = await env.api('GET', '/api/gtm/tables');
    expect(tables.body).toEqual([]);
  });

  it('scopes filtered table creation strictly to the caller workspace', async () => {
    await env.api('POST', '/api/leads', { email: 'ws1@kite.test', company: 'Kite' });
    const ws2 = (await env.api('POST', '/api/workspaces', { name: 'Workspace 2' })).body.data;
    await env.api('POST', '/api/workspaces/switch-workspace', { team_id: ws2.id });
    await env.api('POST', '/api/leads', { email: 'ws2@kite.test', company: 'Kite' });

    const created = await env.api('POST', '/api/gtm/tables/from-leads', { filters: { search: 'Kite' } });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(created.body.rows).toBe(1);
    expect(await tableEmails(created.body.id)).toEqual(['ws2@kite.test']);
  });

  it('rejects viewers with 403', async () => {
    await env.api('POST', '/api/leads', { email: 'ada@kite.test', company: 'Kite' });
    const created = await env.api('POST', '/api/workspaces/v1.1/users', {
      name: 'Viewer User', email: 'viewer@bear.test', password: 'password123', role: 'viewer',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    env.ctx.db.update('users', created.body.data.id, { must_change_password: 0 });
    const login = await env.app.inject({
      method: 'POST', url: '/api/auth/login', payload: { email: 'viewer@bear.test', password: 'password123' },
    });
    const cookie = String(login.headers['set-cookie']).split(';')[0]!;

    const res = await env.app.inject({
      method: 'POST',
      url: '/api/gtm/tables/from-leads',
      headers: { cookie },
      payload: { filters: { search: 'Kite' } },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().message).toMatch(/Viewers cannot change data/);
  });
});
