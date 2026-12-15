import { afterEach, describe, expect, it } from 'vitest';
import { makeEnv, type TestEnv } from './helpers.ts';

let env: TestEnv | null = null;

afterEach(async () => {
  if (env) {
    await env.close();
    env = null;
  }
});

function workspaceIdOf(e: TestEnv): number {
  return e.ctx.db.get<{ current_workspace_id: number }>('SELECT current_workspace_id FROM users LIMIT 1')!.current_workspace_id;
}

function insertTableChange(
  e: TestEnv,
  opts: {
    tableId: number;
    rowId: number;
    columnId: number;
    from: unknown;
    to: unknown;
    at: string;
  },
) {
  e.ctx.db.insert('gtm_cells', {
    row_id: opts.rowId,
    column_id: opts.columnId,
    prev_value: JSON.stringify(opts.from),
    value: JSON.stringify(opts.to),
    changed_at: opts.at,
    status: 'done',
    updated_at: opts.at,
  });
}

function insertOutreachEvent(
  e: TestEnv,
  opts: {
    workspaceId: number;
    type: 'LEAD_REPLIED' | 'LEAD_INTERESTED' | 'EMAIL_BOUNCED' | 'LEAD_UNSUBSCRIBED' | 'LEAD_FIRST_CONTACTED';
    at: string;
    leadId?: number | null;
    campaignId?: number | null;
    replyId?: number | null;
    data?: Record<string, unknown>;
  },
): number {
  return e.ctx.db.insert('events', {
    workspace_id: opts.workspaceId,
    type: opts.type,
    lead_id: opts.leadId ?? null,
    campaign_id: opts.campaignId ?? null,
    reply_id: opts.replyId ?? null,
    data: JSON.stringify(opts.data ?? {}),
    created_at: opts.at,
  });
}

describe('GET /api/gtm/signals pagination & filtering', () => {
  it('preserves the legacy array response when paging/filter params are absent', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    env = await makeEnv({ now });
    const wsId = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;

    const tableId = store.createTable(wsId, 'Target accounts');
    store.createColumn(tableId, { name: 'Company', type: 'text' });
    const techCol = store.createColumn(tableId, { name: 'Tech stack', type: 'signal', config: { kind: 'tech_stack' } });
    const [rowId] = store.addRows(tableId, [{ Company: 'Northwind' }], false);

    insertTableChange(env, {
      tableId,
      rowId: rowId!,
      columnId: techCol,
      from: { value: 'WordPress', data: { engine: 'test' } },
      to: { value: 'Webflow', data: { engine: 'test' } },
      at: '2026-12-15T11:30:00.000Z',
    });

    const campId = env.ctx.db.insert('campaigns', { workspace_id: wsId, name: 'Q4 Outreach' });
    const leadId = env.ctx.db.insert('leads', {
      workspace_id: wsId,
      email: 'sam@northwind.example',
      first_name: 'Sam',
      last_name: 'Rivera',
      company: 'Northwind',
    });

    insertOutreachEvent(env, {
      workspaceId: wsId,
      type: 'LEAD_INTERESTED',
      at: '2026-12-15T11:45:00.000Z',
      leadId,
      campaignId: campId,
      data: { subject: 'Interested in demo' },
    });

    insertOutreachEvent(env, {
      workspaceId: wsId,
      type: 'EMAIL_BOUNCED',
      at: '2026-12-15T11:00:00.000Z',
      leadId,
      campaignId: campId,
      data: { diagnostic: 'Mailbox unavailable' },
    });

    const empty = await env.api('GET', '/api/gtm/signals?limit=0');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual([]);
    const full = await env.api('GET', '/api/gtm/signals');
    expect(full.status).toBe(200);
    expect(Array.isArray(full.body)).toBe(true);
    expect(full.body).toHaveLength(3);
    expect(full.body[0]).toMatchObject({
      source: 'outreach',
      event: 'LEAD_INTERESTED',
      label: 'Interested',
      row: 'Sam Rivera · Northwind',
      table: 'Q4 Outreach',
      campaignId: campId,
      leadId,
      to: 'Interested in demo',
    });
    expect(full.body[1]).toMatchObject({
      source: 'table',
      tableId,
      table: 'Target accounts',
      rowId,
      row: 'Northwind',
      column: 'Tech stack',
      type: 'signal',
      from: 'WordPress',
      to: 'Webflow',
    });

    const limited = await env.api('GET', '/api/gtm/signals?limit=2');
    expect(limited.status).toBe(200);
    expect(Array.isArray(limited.body)).toBe(true);
    expect(limited.body).toHaveLength(2);
    expect(limited.body[0].at >= limited.body[1].at).toBe(true);
  });

  it('paginates across >200 combined table and outreach signals without duplicates or omissions', async () => {
    const baseMs = Date.parse('2026-12-15T12:00:00.000Z');
    env = await makeEnv({ now: new Date(baseMs) });
    const wsId = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;

    const tableId = store.createTable(wsId, 'Monitored companies');
    store.createColumn(tableId, { name: 'Company', type: 'text' });
    const hiringCol = store.createColumn(tableId, { name: 'Hiring', type: 'signal', config: { kind: 'hiring' } });
    const campId = env.ctx.db.insert('campaigns', { workspace_id: wsId, name: 'Outbound Wave' });
    const leadId = env.ctx.db.insert('leads', {
      workspace_id: wsId,
      email: 'alex@acme.example',
      first_name: 'Alex',
      last_name: 'Chen',
      company: 'Acme',
    });

    const records = Array.from({ length: 120 }, (_, i) => ({ Company: `Company ${i + 1}` }));
    const rowIds = store.addRows(tableId, records, false);

    env.ctx.db.tx(() => {
      // Interleave 120 table changes and 115 outreach events (235 total > 200).
      for (let i = 0; i < 120; i++) {
        const at = new Date(baseMs - (i * 2 + 1) * 60_000).toISOString();
        insertTableChange(env!, {
          tableId,
          rowId: rowIds[i]!,
          columnId: hiringCol,
          from: i,
          to: i + 1,
          at,
        });
      }
      for (let i = 0; i < 115; i++) {
        const at = new Date(baseMs - (i * 2) * 60_000).toISOString();
        insertOutreachEvent(env!, {
          workspaceId: wsId,
          type: i % 2 === 0 ? 'LEAD_REPLIED' : 'LEAD_FIRST_CONTACTED',
          at,
          leadId,
          campaignId: campId,
          data: { subject: `Thread #${i + 1}` },
        });
      }
    });

    const seen = new Set<string>();
    let prevAt = '9999-99-99T99:99:99.999Z';

    for (let page = 1; page <= 5; page++) {
      const res = await env.api('GET', `/api/gtm/signals?page=${page}&per_page=50`);
      expect(res.status).toBe(200);
      expect(res.body.meta).toEqual({
        current_page: page,
        per_page: 50,
        total: 235,
        last_page: 5,
      });
      expect(res.body.data).toHaveLength(page < 5 ? 50 : 35);

      for (const item of res.body.data) {
        expect(typeof item.id).toBe('string');
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
        expect(item.at <= prevAt).toBe(true);
        prevAt = item.at;
      }
    }

    expect(seen.size).toBe(235);

    // Check 10 and 20 page sizes as well, plus page past the end.
    const p10 = await env.api('GET', '/api/gtm/signals?page=1&per_page=10');
    expect(p10.status).toBe(200);
    expect(p10.body.data).toHaveLength(10);
    expect(p10.body.meta).toEqual({ current_page: 1, per_page: 10, total: 235, last_page: 24 });

    const p20 = await env.api('GET', '/api/gtm/signals?page=12&per_page=20');
    expect(p20.status).toBe(200);
    expect(p20.body.data).toHaveLength(15);
    expect(p20.body.meta).toEqual({ current_page: 12, per_page: 20, total: 235, last_page: 12 });

    const pastEnd = await env.api('GET', '/api/gtm/signals?page=99&per_page=50');
    expect(pastEnd.status).toBe(200);
    expect(pastEnd.body.data).toEqual([]);
    expect(pastEnd.body.meta).toEqual({ current_page: 99, per_page: 50, total: 235, last_page: 5 });
  });

  it('orders timestamp ties deterministically across page boundaries', async () => {
    const tieAt = '2026-12-15T10:00:00.000Z';
    env = await makeEnv({ now: new Date('2026-12-15T12:00:00.000Z') });
    const wsId = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;

    const tableId = store.createTable(wsId, 'Tie Table');
    store.createColumn(tableId, { name: 'Company', type: 'text' });
    const colA = store.createColumn(tableId, { name: 'News', type: 'signal', config: { kind: 'news' } });
    const colB = store.createColumn(tableId, { name: 'Tech', type: 'signal', config: { kind: 'tech_stack' } });
    const [row1, row2] = store.addRows(tableId, [{ Company: 'Alpha' }, { Company: 'Beta' }], false);

    insertTableChange(env, { tableId, rowId: row1!, columnId: colA, from: 'a0', to: 'a1', at: tieAt });
    insertTableChange(env, { tableId, rowId: row1!, columnId: colB, from: 'b0', to: 'b1', at: tieAt });
    insertTableChange(env, { tableId, rowId: row2!, columnId: colA, from: 'c0', to: 'c1', at: tieAt });

    const ev1 = insertOutreachEvent(env, { workspaceId: wsId, type: 'LEAD_REPLIED', at: tieAt, data: { subject: 'One' } });
    const ev2 = insertOutreachEvent(env, { workspaceId: wsId, type: 'LEAD_INTERESTED', at: tieAt, data: { subject: 'Two' } });
    const ev3 = insertOutreachEvent(env, { workspaceId: wsId, type: 'EMAIL_BOUNCED', at: tieAt, data: { diagnostic: 'Three' } });

    const expectedOrder = [
      `outreach:${ev3}`,
      `outreach:${ev2}`,
      `outreach:${ev1}`,
      `table:${row2}:${colA}`,
      `table:${row1}:${colB}`,
      `table:${row1}:${colA}`,
    ];

    const collected: string[] = [];
    for (let page = 1; page <= 3; page++) {
      const res = await env.api('GET', `/api/gtm/signals?page=${page}&per_page=2`);
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(6);
      expect(res.body.data).toHaveLength(2);
      collected.push(...res.body.data.map((x: { id: string }) => x.id));
    }

    expect(collected).toEqual(expectedOrder);

    // Repeating page 2 returns the exact same slice.
    const repeat = await env.api('GET', '/api/gtm/signals?page=2&per_page=2');
    expect(repeat.body.data.map((x: { id: string }) => x.id)).toEqual(expectedOrder.slice(2, 4));
  });

  it('filters by source, time range (days), and search with LIKE wildcard escaping', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    env = await makeEnv({ now });
    const wsId = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;

    const tableId = store.createTable(wsId, 'Dublin studios');
    store.createColumn(tableId, { name: 'Company', type: 'text' });
    const techCol = store.createColumn(tableId, { name: 'Tech stack', type: 'signal', config: { kind: 'tech_stack' } });
    const roleCol = store.createColumn(tableId, { name: 'Role', type: 'enrich', config: { kind: 'job_change' } });
    const [r1, r2] = store.addRows(tableId, [{ Company: 'Kindred' }, { Company: 'Metric_100% Corp' }], false);

    // 2 hours ago (within 1d, 7d, 30d)
    insertTableChange(env, {
      tableId,
      rowId: r1!,
      columnId: techCol,
      from: { value: 'WordPress' },
      to: { value: 'Webflow' },
      at: '2026-12-15T10:00:00.000Z',
    });
    // 10 days ago (outside 1d and 7d, inside 30d)
    insertTableChange(env, {
      tableId,
      rowId: r2!,
      columnId: roleCol,
      from: 'Design lead',
      to: 'Creative director',
      at: '2026-12-05T12:00:00.000Z',
    });

    const campId = env.ctx.db.insert('campaigns', { workspace_id: wsId, name: 'Design partners' });
    const leadId = env.ctx.db.insert('leads', {
      workspace_id: wsId,
      email: 'maeve@kite.example',
      first_name: 'Maeve',
      last_name: 'Bell',
      company: 'Kite Studio',
    });

    // 3 days ago (outside 1d, inside 7d and 30d)
    insertOutreachEvent(env, {
      workspaceId: wsId,
      type: 'LEAD_INTERESTED',
      at: '2026-12-12T12:00:00.000Z',
      leadId,
      campaignId: campId,
      data: { subject: 'Asked for a project overview' },
    });
    // 45 days ago (outside 30d)
    insertOutreachEvent(env, {
      workspaceId: wsId,
      type: 'EMAIL_BOUNCED',
      at: '2026-10-31T12:00:00.000Z',
      leadId,
      campaignId: campId,
      data: { diagnostic: 'Mailbox unavailable' },
    });

    // Source filtering
    const onlyOutreach = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&source=outreach');
    expect(onlyOutreach.status).toBe(200);
    expect(onlyOutreach.body.meta.total).toBe(2);
    expect(onlyOutreach.body.data.every((x: { source: string }) => x.source === 'outreach')).toBe(true);

    const onlyTable = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&source=table');
    expect(onlyTable.status).toBe(200);
    expect(onlyTable.body.meta.total).toBe(2);
    expect(onlyTable.body.data.every((x: { source: string }) => x.source === 'table')).toBe(true);
    expect(onlyTable.body.data[0].kind).toBe('tech_stack');

    // Time range filtering
    const last1d = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&days=1');
    expect(last1d.body.meta.total).toBe(1);
    expect(last1d.body.data[0].row).toBe('Kindred');

    const last7d = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&days=7');
    expect(last7d.body.meta.total).toBe(2);

    const last30d = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&days=30');
    expect(last30d.body.meta.total).toBe(3);

    // Search across table prev/curr values, outreach lead/company/subject/label
    const byPrevVal = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&search=wordpress');
    expect(byPrevVal.body.meta.total).toBe(1);
    expect(byPrevVal.body.data[0].to).toBe('Webflow');

    const byOutreachActivity = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&search=project+overview');
    expect(byOutreachActivity.body.meta.total).toBe(1);
    expect(byOutreachActivity.body.data[0].name).toBe('Maeve Bell');
    expect(byOutreachActivity.body.data[0].company).toBe('Kite Studio');

    const byEventLabel = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&search=bounced');
    expect(byEventLabel.body.meta.total).toBe(1);
    expect(byEventLabel.body.data[0].event).toBe('EMAIL_BOUNCED');

    // Wildcard escaping: '%' and '_' must match literally, not act as SQL wildcards.
    const literalPercent = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&search=100%25');
    expect(literalPercent.status).toBe(200);
    expect(literalPercent.body.meta.total).toBe(1);
    expect(literalPercent.body.data[0].row).toBe('Metric_100% Corp');

    const bareWildcard = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&search=%25');
    expect(bareWildcard.status).toBe(200);
    expect(bareWildcard.body.meta.total).toBe(1);
    expect(bareWildcard.body.data[0].row).toBe('Metric_100% Corp');

    // Combined filters
    const combined = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&source=table&days=7&search=webflow');
    expect(combined.status).toBe(200);
    expect(combined.body.meta.total).toBe(1);
    expect(combined.body.data[0].row).toBe('Kindred');

    const combinedEmpty = await env.api('GET', '/api/gtm/signals?page=1&per_page=10&source=outreach&days=7&search=webflow');
    expect(combinedEmpty.status).toBe(200);
    expect(combinedEmpty.body.meta).toEqual({ current_page: 1, per_page: 10, total: 0, last_page: 1 });
    expect(combinedEmpty.body.data).toEqual([]);
  });

  it('enforces strict workspace isolation across legacy and paginated queries', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    env = await makeEnv({ now });
    const ws1 = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;

    // Mint an api-user token pinned to workspace 1.
    const tok1Res = await env.api('POST', '/api/api-tokens', { name: 'ws1-token', type: 'api-user' });
    expect(tok1Res.status).toBe(200);
    const ws1Token = tok1Res.body.data.plain_text_token as string;

    // Create workspace 2, switch to it, and mint an api-user token pinned to workspace 2.
    const ws2Res = await env.api('POST', '/api/workspaces', { name: 'Workspace Beta' });
    expect(ws2Res.status).toBe(200);
    const ws2 = ws2Res.body.data.id as number;
    await env.api('POST', '/api/workspaces/switch-workspace', { team_id: ws2 });
    const tok2Res = await env.api('POST', '/api/api-tokens', { name: 'ws2-token', type: 'api-user' });
    expect(tok2Res.status).toBe(200);
    const ws2Token = tok2Res.body.data.plain_text_token as string;

    // Seed workspace 1 data
    const t1 = store.createTable(ws1, 'WS1 Accounts');
    store.createColumn(t1, { name: 'Company', type: 'text' });
    const c1 = store.createColumn(t1, { name: 'News', type: 'signal', config: { kind: 'news' } });
    const [r1] = store.addRows(t1, [{ Company: 'Alpha Secret Co' }], false);
    insertTableChange(env, { tableId: t1, rowId: r1!, columnId: c1, from: 'old-a', to: 'new-a', at: '2026-12-15T11:00:00.000Z' });
    insertOutreachEvent(env, { workspaceId: ws1, type: 'LEAD_REPLIED', at: '2026-12-15T11:05:00.000Z', data: { subject: 'WS1 Private Reply' } });

    // Seed workspace 2 data
    const t2 = store.createTable(ws2, 'WS2 Accounts');
    store.createColumn(t2, { name: 'Company', type: 'text' });
    const c2 = store.createColumn(t2, { name: 'News', type: 'signal', config: { kind: 'news' } });
    const [r2] = store.addRows(t2, [{ Company: 'Beta Secret Co' }], false);
    insertTableChange(env, { tableId: t2, rowId: r2!, columnId: c2, from: 'old-b', to: 'new-b', at: '2026-12-15T11:10:00.000Z' });
    insertOutreachEvent(env, { workspaceId: ws2, type: 'LEAD_INTERESTED', at: '2026-12-15T11:15:00.000Z', data: { subject: 'WS2 Private Interest' } });

    const asToken = async (token: string, url: string) => {
      const res = await env!.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${token}` } });
      return { status: res.statusCode, body: res.json() };
    };

    const ws1Paged = await asToken(ws1Token, '/api/gtm/signals?page=1&per_page=20');
    expect(ws1Paged.status).toBe(200);
    expect(ws1Paged.body.meta.total).toBe(2);
    expect(JSON.stringify(ws1Paged.body.data)).not.toContain('Beta Secret Co');
    expect(JSON.stringify(ws1Paged.body.data)).not.toContain('WS2 Private');

    const ws1SearchOther = await asToken(ws1Token, '/api/gtm/signals?page=1&per_page=20&search=Beta+Secret');
    expect(ws1SearchOther.status).toBe(200);
    expect(ws1SearchOther.body.meta.total).toBe(0);
    expect(ws1SearchOther.body.data).toEqual([]);

    const ws2Paged = await asToken(ws2Token, '/api/gtm/signals?page=1&per_page=20');
    expect(ws2Paged.status).toBe(200);
    expect(ws2Paged.body.meta.total).toBe(2);
    expect(JSON.stringify(ws2Paged.body.data)).not.toContain('Alpha Secret Co');
    expect(JSON.stringify(ws2Paged.body.data)).not.toContain('WS1 Private');

    const ws2Legacy = await asToken(ws2Token, '/api/gtm/signals?limit=50');
    expect(ws2Legacy.status).toBe(200);
    expect(Array.isArray(ws2Legacy.body)).toBe(true);
    expect(ws2Legacy.body).toHaveLength(2);
    expect(JSON.stringify(ws2Legacy.body)).not.toContain('Alpha Secret Co');
  });

  it('applies intent filters before paging and deep-links to the latest observation in the workspace', async () => {
    const now = new Date('2026-12-15T12:00:00Z');
    env = await makeEnv({ now });
    const ws = workspaceIdOf(env);
    const store = env.ctx.gtm!.store;
    const tableId = store.createTable(ws, 'Accounts');
    store.createColumn(tableId, { name: 'Company', type: 'text' });
    const columnId = store.createColumn(tableId, { name: 'Enquiry options', type: 'signal', config: { kind: 'enquiry_paths' } });
    const rows = store.addRows(tableId, ['One', 'Two', 'Three', 'Four'].map((Company) => ({ Company })), false);
    for (const [i, rowId] of rows.entries()) {
      insertTableChange(env, { tableId, rowId, columnId, from: { value: [] },
        to: { value: [i === 0 ? 'Pricing' : 'Book a viewing'], data: { url: 'https://example.test/', secret: 'UNRELATED' } },
        at: new Date(now.getTime() - (i === 3 ? 30 : i) * 86_400_000).toISOString() });
    }
    insertOutreachEvent(env, { workspaceId: ws, at: now.toISOString(), type: 'LEAD_INTERESTED' });
    const url = '/api/gtm/signals?intent=act&per_page=1&page=2';
    const res = await env.api('GET', url);
    expect(res.status).toBe(200);
    expect(res.body.meta).toMatchObject({ total: 2, last_page: 2 });
    expect(res.body.data[0]).toMatchObject({ row: 'Three', intent: { level: 'act', url: 'https://example.test/' } });
    expect(res.body.data[0].intent.opener).toContain('Book a viewing');
    expect(JSON.stringify(res.body)).not.toContain('UNRELATED');
    const detail = await env.api('GET', `/api/gtm/signals?row_id=${rows[3]}&column_id=${columnId}`);
    expect(detail.body.data).toHaveLength(1);
    expect(detail.body.data[0].intent.level).toBe('watch');
    expect(detail.body.data[0].intent.opener).toBeUndefined();
    expect((await env.api('GET', url + '&source=outreach')).body.meta.total).toBe(0);
    expect((await env.api('GET', '/api/gtm/signals?intent=research&search=One&days=7')).body.meta.total).toBe(1);
    expect((await env.api('GET', '/api/gtm/signals?limit=6')).body.find((r: any) => r.source === 'table')).not.toHaveProperty('intent');
  });

  it('validates query parameters and rejects unauthenticated requests', async () => {
    env = await makeEnv();

    const unauth = await env.app.inject({ method: 'GET', url: '/api/gtm/signals?page=1&per_page=10' });
    expect(unauth.statusCode).toBe(401);

    for (const badUrl of [
      '/api/gtm/signals?page=0',
      '/api/gtm/signals?page=-2',
      '/api/gtm/signals?per_page=0',
      '/api/gtm/signals?per_page=500',
      '/api/gtm/signals?source=invalid',
      '/api/gtm/signals?intent=invalid',
      '/api/gtm/signals?row_id=-5',
      '/api/gtm/signals?column_id=oops',
      '/api/gtm/signals?days=0',
      '/api/gtm/signals?days=-7',
      '/api/gtm/signals?limit=-1',
      '/api/gtm/signals?limit=1000',
    ]) {
      const res = await env.api('GET', badUrl);
      expect(res.status, `Expected 422 for ${badUrl}`).toBe(422);
      expect(res.body.error).toBe('validation_error');
    }
  });
});
