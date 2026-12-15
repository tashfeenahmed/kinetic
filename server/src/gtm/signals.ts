import { z } from 'zod';
import type { Db } from '../db/db.ts';
import { contains, LIKE_ESCAPE } from '../lib/like.ts';
import { unwrap } from './lib/template.ts';
import { assessChange } from './recommendation.ts';

const labels: Record<string, string> = {
  LEAD_REPLIED: 'Replied', LEAD_INTERESTED: 'Interested', EMAIL_BOUNCED: 'Bounced',
  LEAD_UNSUBSCRIBED: 'Unsubscribed', LEAD_FIRST_CONTACTED: 'First contacted',
};

export const signalsQuery = z.object({
  limit: z.coerce.number().int().min(0).max(500).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(),
  per_page: z.coerce.number().int().min(1).max(200).optional(),
  source: z.enum(['all', 'outreach', 'table']).optional(),
  intent: z.enum(['act', 'research', 'watch']).optional(),
  row_id: z.coerce.number().int().positive().optional(),
  column_id: z.coerce.number().int().positive().optional(),
  days: z.coerce.number().int().min(1).max(3650).optional(),
  search: z.string().trim().max(200).optional(),
});

const rowLabel = `(SELECT lc.value FROM gtm_cells lc JOIN gtm_columns label ON label.id = lc.column_id
  WHERE lc.row_id = c.row_id AND label.table_id = t.id AND label.type = 'text'
    AND lc.value IS NOT NULL AND lc.value != '""' ORDER BY label.position, label.id LIMIT 1)`;

const outreachJoins = `LEFT JOIN leads l ON l.id = e.lead_id AND l.workspace_id = e.workspace_id
  LEFT JOIN campaigns camp ON camp.id = e.campaign_id AND camp.workspace_id = e.workspace_id`;

// Search only displayed fields. In particular, do not match arbitrary event data or cell metadata.
const eventLabel = `CASE e.type ${Object.entries(labels).map(([type, label]) => `WHEN '${type}' THEN '${label}'`).join(' ')} END`;
const contact = `coalesce(nullif(trim(coalesce(l.first_name,'') || ' ' || coalesce(l.last_name,'')), ''),
  nullif(l.email, ''), json_extract(e.data, '$.from_email'), json_extract(e.data, '$.lead_email'), 'Unknown')`;
const activity = `coalesce(json_extract(e.data, '$.subject'), json_extract(e.data, '$.diagnostic'), camp.name, '')`;
const valueOf = (field: string) => `CASE WHEN json_type(${field}, '$.value') IS NULL
  THEN json_extract(${field}, '$') ELSE json_extract(${field}, '$.value') END`;

type Query = z.infer<typeof signalsQuery>;

// Only filtered requests need to classify rows outside the visible page.
// Run the same rules as the drawer before COUNT and LIMIT to keep totals exact.
const registered = new WeakSet<Db>();
function registerIntentFilter(db: Db) {
  if (registered.has(db)) return;
  db.raw.function('kinetic_intent', (kind, name, before, after, at, now) => {
    const change = {
      type: 'signal' as const, name: String(name), kind: String(kind),
      from: JSON.parse(String(before)), to: JSON.parse(String(after)),
    };
    return assessChange(change, new Date(Number(now)), String(at))?.level ?? null;
  });
  registered.add(db);
}

function signalKeys(workspaceId: number, q: Query, now: Date) {
  const params: (number | string)[] = [];
  const parts: string[] = [];
  const since = q.days && new Date(now.getTime() - q.days * 86_400_000).toISOString();
  const after = (date: string) => {
    if (!since) return '';
    params.push(since);
    return ` AND ${date} >= ?`;
  };
  const search = (...columns: string[]) => {
    if (!q.search) return '';
    params.push(...columns.map(() => contains(q.search!)));
    return ` AND (${columns.map((column) => `${column} LIKE ? ${LIKE_ESCAPE}`).join(' OR ')})`;
  };

  const tableOnly = !!(q.intent || q.row_id || q.column_id);
  if (q.source !== 'outreach') {
    params.push(workspaceId);
    if (q.row_id) params.push(q.row_id);
    if (q.column_id) params.push(q.column_id);
    if (q.intent) params.push(now.getTime(), q.intent);
    parts.push(`SELECT 'table' AS source, c.changed_at AS at, c.row_id AS id, c.column_id AS col_id
      FROM gtm_cells c JOIN gtm_columns col ON col.id = c.column_id JOIN gtm_tables t ON t.id = col.table_id
      WHERE t.workspace_id = ? AND c.prev_value IS NOT NULL AND c.changed_at IS NOT NULL
        ${q.row_id ? 'AND c.row_id = ?' : ''}
        ${q.column_id ? 'AND c.column_id = ?' : ''}
        ${q.intent ? `AND col.type = 'signal' AND kinetic_intent(json_extract(col.config, '$.kind'),
          col.name, c.prev_value, c.value, c.changed_at, ?) = ?` : ''}
        AND col.type IN ('signal', 'enrich', 'ai', 'http')${after('c.changed_at')}
        ${search(`coalesce(json_extract(${rowLabel}, '$'), 'Row ' || c.row_id)`, 't.name', 'col.name', valueOf('c.prev_value'), valueOf('c.value'))}`);
  }
  if (q.source !== 'table' && !tableOnly) {
    const types = Object.keys(labels);
    params.push(workspaceId, ...types);
    parts.push(`SELECT 'outreach' AS source, e.created_at AS at, e.id, 0 AS col_id
      FROM events e ${q.search ? outreachJoins : ''}
      WHERE e.workspace_id = ? AND e.type IN (${types.map(() => '?').join(',')})${after('e.created_at')}
        ${search(`${contact} || coalesce(' · ' || l.company, '')`, 'l.email', "coalesce(camp.name, 'Outreach')", eventLabel, activity)}`);
  }
  return { sql: parts.join(' UNION ALL ') || 'SELECT NULL AS source, NULL AS at, 0 AS id, 0 AS col_id WHERE 0', params };
}

/** Page short identifiers before fetching any potentially large values. The remaining
 * order keys break ties when several columns or events share the same timestamp. */
export function listSignals(db: Db, workspaceId: number, q: Query, now: Date) {
  // Existing integrations (including Home) request only a limit and expect an array.
  const legacy = Object.keys(q).every((key) => key === 'limit');
  const page = q.page ?? 1;
  const size = legacy ? q.limit ?? 100 : q.per_page ?? 20;
  if (q.intent) registerIntentFilter(db);
  const { sql, params } = signalKeys(workspaceId, q, now);

  const items = db.all(`WITH slice AS (
      SELECT * FROM (${sql}) ORDER BY at DESC, source, id DESC, col_id DESC LIMIT ? OFFSET ?
    )
    SELECT s.*, t.id AS table_id, t.name AS table_name, col.name AS column_name, col.type AS column_type,
      col.config, c.prev_value, c.value, CASE WHEN s.source = 'table' THEN ${rowLabel} END AS row_label,
      e.type AS event, e.campaign_id, e.lead_id, e.reply_id, camp.name AS campaign,
      ${contact} AS name, l.company, ${activity} AS activity,
      coalesce(nullif(l.email,''), json_extract(e.data,'$.from_email'), json_extract(e.data,'$.lead_email')) AS email
    FROM slice s
    LEFT JOIN gtm_cells c ON s.source = 'table' AND c.row_id = s.id AND c.column_id = s.col_id
    LEFT JOIN gtm_columns col ON col.id = c.column_id LEFT JOIN gtm_tables t ON t.id = col.table_id
    LEFT JOIN events e ON s.source = 'outreach' AND e.id = s.id ${outreachJoins}
    ORDER BY s.at DESC, s.source, s.id DESC, s.col_id DESC`, [...params, size, (page - 1) * size]);
  const data = items.map((r) => {
    if (r.source === 'table') {
      const from = JSON.parse(r.prev_value), to = JSON.parse(r.value);
      const kind = legacy ? null : JSON.parse(r.config)?.kind ?? null;
      const intent = kind && r.column_type === 'signal'
        ? assessChange({ type: 'signal', name: r.column_name, kind, from, to }, now, r.at)
        : undefined;
      return {
        source: 'table', tableId: r.table_id, table: r.table_name, rowId: r.id,
        row: r.row_label ? JSON.parse(r.row_label) : `Row ${r.id}`, column: r.column_name, type: r.column_type,
        from: unwrap(from), to: unwrap(to), at: r.at,
        ...(!legacy && { id: `table:${r.id}:${r.col_id}`, columnId: r.col_id, kind, intent }),
      };
    }
    const label = labels[r.event];
    return {
      source: 'outreach', type: 'outreach', event: r.event, label, column: label,
      row: r.company ? `${r.name} · ${r.company}` : r.name, table: r.campaign ?? 'Outreach',
      campaignId: r.campaign_id, leadId: r.lead_id, replyId: r.reply_id, from: null, to: r.activity, at: r.at,
      ...(!legacy && { id: `outreach:${r.id}`, eventId: r.id, name: r.name, company: r.company, email: r.email }),
    };
  });
  if (legacy) return data;
  const total = db.get<{ n: number }>(`SELECT count(*) AS n FROM (${sql})`, params)!.n;
  return { data, meta: { current_page: page, per_page: size, total, last_page: Math.max(1, Math.ceil(total / size)) } };
}
