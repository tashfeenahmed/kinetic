import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, display } from '../lib/api';
import { useGtmTables } from '../lib/queries';
import { Icon } from '../components/Icon';

const OUTREACH_TONE: Record<string, string> = { LEAD_INTERESTED: 'ty-action', LEAD_REPLIED: 'ty-enrich', EMAIL_BOUNCED: 'ty-ai', LEAD_UNSUBSCRIBED: 'ty-text', LEAD_FIRST_CONTACTED: 'ty-http' };

export function Signals() {
  const [items, setItems] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const hasItemsRef = useRef(false);
  const tables = useGtmTables();

  const load = useCallback(async (isRetry = false) => {
    if (isRetry) setRetrying(true);
    try {
      const data = await api<any[]>('/api/gtm/signals?limit=200');
      hasItemsRef.current = true;
      setItems(data);
      setError(null);
    } catch (e: any) {
      if (isRetry || !hasItemsRef.current) setError(e?.message || 'Could not load signals');
    } finally {
      if (isRetry) setRetrying(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => { void load(); }, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const firstTable = tables.data?.[0];

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Signals</h1>
            <div className="sub">Table signals that changed (new roles, headlines, filings, tech, pages) and outreach moments (first contact, replies, interest, bounces, unsubscribes).</div>
          </div>
        </div>
        {error && items === null ? (
          <div className="empty-state signals-empty" role="alert">
            <p style={{ margin: 0, color: 'var(--text)', fontWeight: 500 }}>Couldn't load signals</p>
            <p className="hint">{error}</p>
            <div className="row-flex center" style={{ marginTop: 14 }}>
              <button type="button" className="primary" onClick={() => { void load(true); }} disabled={retrying}>
                <Icon name="refresh" size={14} />{retrying ? 'Retrying…' : 'Retry'}
              </button>
              <Link className="btn" to="/tables"><Icon name="table" size={14} />Browse tables</Link>
            </div>
          </div>
        ) : items === null ? <p className="muted">Loading…</p> : items.length === 0 ? (
          <div className="empty-state signals-empty">
            <p style={{ margin: 0, color: 'var(--text)', fontWeight: 500 }}>No changes yet</p>
            <p className="hint">Open a company table and click <b>Signals</b> to add monitors. Changes and outreach replies show up here as they happen.</p>
            <div className="row-flex center" style={{ marginTop: 14 }}>
              {firstTable ? (
                <Link className="btn primary signals-table-cta" to={`/tables/${firstTable.id}?signals=1`}>
                  <Icon name="radar" size={14} />
                  <span>Add signals to {firstTable.name}</span>
                </Link>
              ) : (
                <Link className="btn primary" to="/tables/new">
                  <Icon name="plus" size={14} />Create a table
                </Link>
              )}
              <Link className="btn" to="/tables"><Icon name="table" size={14} />Browse tables</Link>
              {firstTable && <Link className="btn" to="/tables/new"><Icon name="plus" size={14} />New table</Link>}
              <Link className="btn" to="/campaigns"><Icon name="send" size={14} />View campaigns</Link>
            </div>
          </div>
        ) : (
          <div className="feed">
            {items.map((s, i) => (
              <Link key={i} className="feed-item" to={s.source === 'outreach' ? (s.replyId ? '/inbox' : s.campaignId ? `/campaigns/${s.campaignId}` : '/leads') : `/tables/${s.tableId}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                {s.source === 'outreach' ? (
                  <>
                    <span className={`ty ${OUTREACH_TONE[s.event] ?? 'ty-action'}`}><Icon name={s.event === 'EMAIL_BOUNCED' ? 'alert' : s.event === 'LEAD_FIRST_CONTACTED' ? 'send' : 'mail'} size={14} /></span>
                    <div>
                      <div className="what"><b style={{ fontWeight: 600 }}>{String(s.row)}</b> · {s.label} <span className="muted">in {s.table}</span></div>
                      {s.to && <div className="delta">{String(s.to).slice(0, 240)}</div>}
                    </div>
                  </>
                ) : (
                  <>
                    <span className={`ty ty-${s.type}`}><Icon name={s.type === 'signal' ? 'radar' : s.type === 'ai' ? 'brain' : 'database'} size={14} /></span>
                    <div>
                      <div className="what"><b style={{ fontWeight: 600 }}>{String(s.row)}</b> · {s.column} <span className="muted">in {s.table}</span></div>
                      <div className="delta"><s>{display(s.from).slice(0, 140) || '∅'}</s> → {display(s.to).slice(0, 240) || '∅'}</div>
                    </div>
                  </>
                )}
                <time>{new Date(s.at).toLocaleString()}</time>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
