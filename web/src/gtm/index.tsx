/**
 * Kinetic GTM workbench (tables, enrichment, AI, signals) mounted inside the
 * app router. Pages render inside a `.gtm` wrapper that scopes their styles.
 */
import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useGtmCatalog, useGtmTables } from './lib/queries';
import { GtmApiError } from './lib/api';
import { TablePage, TableRecovery } from './pages/TablePage';
import { Signals } from './pages/Signals';
import { Logs } from './pages/Logs';
import { Settings } from './pages/Settings';
import { FunctionEditor, FunctionsList } from './pages/Functions';
import 'handsontable/styles/handsontable.min.css';
import 'handsontable/styles/ht-theme-main.min.css';
import './gtm.css';

export { useGtmCatalog, useGtmTables };

function useRefresh(key: string) {
  const qc = useQueryClient();
  return useCallback(() => { void qc.invalidateQueries({ queryKey: [key] }); }, [qc, key]);
}

const Shell = ({ children }: { children: React.ReactNode }) => <div className="gtm">{children}</div>;
const Waiting = () => <div className="loading">Loading…</div>;

export function GtmTablePage() {
  const { id } = useParams();
  const parsedId = id && /^\d+$/.test(id) ? Number(id) : NaN;
  const validId = Number.isSafeInteger(parsedId) && parsedId > 0;
  const catalog = useGtmCatalog();
  const tables = useGtmTables();
  const refresh = useRefresh('gtm-tables');

  if (!validId) {
    return (
      <Shell>
        <TableRecovery kind="not_found" />
      </Shell>
    );
  }
  if (catalog.isError) {
    const err = catalog.error;
    const kind = err instanceof GtmApiError && err.status === 403 ? 'forbidden' : 'error';
    const detail = err instanceof Error ? err.message : undefined;
    return (
      <Shell>
        <TableRecovery
          kind={kind}
          detail={detail}
          retrying={catalog.isFetching}
          onRetry={() => { void catalog.refetch(); void tables.refetch(); }}
        />
      </Shell>
    );
  }
  if (!catalog.data) return <Shell><Waiting /></Shell>;
  return <Shell><TablePage key={parsedId} tableId={parsedId} catalog={catalog.data} tables={tables.data ?? []} onTablesChanged={refresh} /></Shell>;
}

export function GtmSignalsPage() {
  return <Shell><Signals /></Shell>;
}

/** /functions (library) and /functions/:id (builder, test, stats; "new" for a new one). */
export function GtmFunctionsPage() {
  const { id } = useParams();
  const catalog = useGtmCatalog();
  if (!id) return <Shell><FunctionsList /></Shell>;
  if (catalog.isError) {
    return (
      <Shell>
        <div className="empty">
          <h3>Couldn't load function editor</h3>
          <p>{catalog.error instanceof Error ? catalog.error.message : 'Please check your connection and try again.'}</p>
          <div className="row-flex center">
            <button type="button" className="primary" onClick={() => { void catalog.refetch(); }}>Retry</button>
            <Link className="btn" to="/settings/functions">All functions</Link>
          </div>
        </div>
      </Shell>
    );
  }
  if (!catalog.data) return <Shell><Waiting /></Shell>;
  return <Shell><FunctionEditor key={id} id={id === 'new' ? null : Number(id)} catalog={catalog.data} /></Shell>;
}

export function GtmActivityPage() {
  return <Shell><Logs /></Shell>;
}

/** Settings → "Data, AI & integrations". */
export function GtmKeysSection({ targetId, targetTick, highlightedId, onReady, onSaved }: {
  targetId?: string;
  targetTick?: number;
  highlightedId?: string | null;
  onReady?: () => void;
  onSaved?: () => void;
} = {}) {
  const qc = useQueryClient();
  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['gtm-catalog'] });
    void qc.invalidateQueries({ queryKey: ['agent-config'], refetchType: 'all' });
    void qc.invalidateQueries({ queryKey: ['gtm-credits'] });
    void qc.invalidateQueries({ queryKey: ['visitors'] });
    void qc.invalidateQueries({ queryKey: ['reply-ai-status'] });
    void qc.invalidateQueries({ queryKey: ['inbox-settings'] });
    void qc.invalidateQueries({ queryKey: ['cloudflare'] });
    void qc.invalidateQueries({ queryKey: ['domains'] });
    void qc.invalidateQueries({ queryKey: ['domains-count'] });
    onSaved?.();
  }, [qc, onSaved]);
  return (
    <Shell>
      <Settings
        embedded
        onSaved={refresh}
        targetId={targetId}
        targetTick={targetTick}
        highlightedId={highlightedId}
        onReady={onReady}
      />
    </Shell>
  );
}
