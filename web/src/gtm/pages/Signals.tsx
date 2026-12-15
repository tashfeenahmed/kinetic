import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BriefcaseBusiness,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CodeXml,
  Database,
  Eye,
  FilePenLine,
  GitBranch,
  Globe,
  HeartHandshake,
  History,
  Landmark,
  MailWarning,
  Plus,
  Radar,
  RefreshCw,
  Reply,
  Search,
  Send,
  Sparkles,
  Table2,
  UserRoundMinus,
  Users,
  X,
} from 'lucide-react';
import { Drawer } from '../../components/ui';
import { avatarColor, fmtDateTime, initials } from '../../lib/format';
import { api, display } from '../lib/api';
import { useGtmTables } from '../lib/queries';
import './signals.css';

export interface TableSignalItem {
  id: string;
  source: 'table';
  tableId: number;
  table: string;
  rowId: number;
  columnId: number;
  row: unknown;
  column: string;
  type: string;
  kind: string | null;
  from: unknown;
  to: unknown;
  at: string;
}

export interface OutreachSignalItem {
  id: string;
  source: 'outreach';
  type: 'outreach';
  eventId: number;
  event: string;
  label: string;
  name: string;
  company: string | null;
  email: string | null;
  row: string;
  column: string;
  table: string;
  campaignId: number | null;
  leadId: number | null;
  replyId: number | null;
  from: null;
  to: string;
  at: string;
}

export type SignalItem = TableSignalItem | OutreachSignalItem;

export interface SignalsPageMeta {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
}

export interface SignalsPageResponse {
  data: SignalItem[];
  meta: SignalsPageMeta;
}

type SourceFilter = 'all' | 'outreach' | 'table';
type DaysFilter = '' | '1' | '7' | '30';
type PageSize = 10 | 20 | 50;
type ToneKey = 'green' | 'purple' | 'indigo' | 'teal' | 'blue' | 'pink' | 'amber' | 'orange' | 'sky' | 'slate';
type LucideIcon = ComponentType<{ className?: string; size?: number; strokeWidth?: number }>;

interface SignalVisual {
  icon: LucideIcon;
  tone: ToneKey;
  label: string;
}

const SOURCE_TABS: { id: SourceFilter; label: string }[] = [
  { id: 'all', label: 'All signals' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'table', label: 'Table changes' },
];

const DAYS_OPTIONS: { value: DaysFilter; label: string }[] = [
  { value: '', label: 'All time' },
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
];

const PAGE_SIZES: PageSize[] = [10, 20, 50];

const OUTREACH_VISUALS: Record<string, { icon: LucideIcon; tone: ToneKey }> = {
  LEAD_INTERESTED: { icon: HeartHandshake, tone: 'green' },
  LEAD_REPLIED: { icon: Reply, tone: 'indigo' },
  LEAD_FIRST_CONTACTED: { icon: Send, tone: 'blue' },
  EMAIL_BOUNCED: { icon: MailWarning, tone: 'pink' },
  LEAD_UNSUBSCRIBED: { icon: UserRoundMinus, tone: 'slate' },
};

const KIND_VISUALS: Record<string, { icon: LucideIcon; tone: ToneKey }> = {
  job_change: { icon: BriefcaseBusiness, tone: 'purple' },
  tech_stack: { icon: CodeXml, tone: 'teal' },
  hiring: { icon: Users, tone: 'amber' },
  news: { icon: FilePenLine, tone: 'teal' },
  gdelt: { icon: FilePenLine, tone: 'teal' },
  hacker_news: { icon: FilePenLine, tone: 'orange' },
  funding_sec: { icon: Landmark, tone: 'green' },
  sec_filings: { icon: Landmark, tone: 'green' },
  uk_filings: { icon: Landmark, tone: 'green' },
  gov_contracts: { icon: Landmark, tone: 'green' },
  website_change: { icon: Globe, tone: 'sky' },
  website_audit: { icon: Globe, tone: 'sky' },
  new_subdomains: { icon: Globe, tone: 'sky' },
  github: { icon: GitBranch, tone: 'purple' },
  outreach_status: { icon: Send, tone: 'indigo' },
  website_visits: { icon: Eye, tone: 'amber' },
};

function signalVisual(item: SignalItem): SignalVisual {
  if (item.source === 'outreach') {
    const style = OUTREACH_VISUALS[item.event] ?? { icon: Send, tone: 'indigo' as ToneKey };
    return { ...style, label: item.label || item.column };
  }
  if (item.kind && KIND_VISUALS[item.kind]) {
    return { ...KIND_VISUALS[item.kind]!, label: item.column };
  }
  const lower = item.column.toLowerCase();
  if (/\b(role|title|job|position)\b/.test(lower)) return { icon: BriefcaseBusiness, tone: 'purple', label: item.column };
  if (/\b(tech|stack|cms|framework)\b/.test(lower)) return { icon: CodeXml, tone: 'teal', label: item.column };
  if (/\b(hiring|open roles?|jobs?)\b/.test(lower)) return { icon: Users, tone: 'amber', label: item.column };
  if (/\b(news|headline|press|mention)\b/.test(lower)) return { icon: FilePenLine, tone: 'teal', label: item.column };
  if (/\b(fund|filing|sec|contract)\b/.test(lower)) return { icon: Landmark, tone: 'green', label: item.column };
  if (/\b(site|website|page|domain)\b/.test(lower)) return { icon: Globe, tone: 'sky', label: item.column };
  if (item.type === 'ai') return { icon: Sparkles, tone: 'pink', label: item.column };
  if (item.type === 'enrich') return { icon: Database, tone: 'blue', label: item.column };
  if (item.type === 'http') return { icon: CodeXml, tone: 'teal', label: item.column };
  return { icon: Radar, tone: 'orange', label: item.column };
}

function sourceHref(item: SignalItem): string {
  if (item.source === 'outreach') {
    if (item.replyId) return '/inbox';
    if (item.campaignId) return `/campaigns/${item.campaignId}`;
    return '/leads';
  }
  return `/tables/${item.tableId}`;
}

function sourceActionLabel(item: SignalItem): string {
  if (item.source === 'outreach') {
    if (item.replyId) return 'Open in inbox';
    if (item.campaignId) return 'Open campaign';
    return 'Open leads';
  }
  return 'Open table';
}

function sourceContextLabel(item: SignalItem): string {
  if (item.source === 'outreach') {
    if (item.replyId) return `Inbox reply · ${item.table}`;
    if (item.campaignId) return `Campaign · ${item.table}`;
    return `Outreach · ${item.table}`;
  }
  return `Table · ${item.table}`;
}

function entityParts(item: SignalItem): { primary: string; secondary: string | null } {
  if (item.source === 'outreach') {
    return { primary: item.name || String(item.row), secondary: item.company || (item.email && item.email !== item.name ? item.email : null) };
  }
  const raw = String(item.row ?? `Row ${item.rowId}`);
  const idx = raw.indexOf(' · ');
  if (idx > 0) {
    return { primary: raw.slice(0, idx), secondary: raw.slice(idx + 3) || null };
  }
  return { primary: raw, secondary: null };
}

function formatSignalTime(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '—';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatTableValue(value: unknown): string {
  const text = display(value).trim();
  return text || '∅';
}

/** Page numbers to show: first, last, current and neighbors; gaps become null (ellipses). */
function buildPageNumbers(current: number, last: number): (number | null)[] {
  const keep = Array.from({ length: last }, (_, i) => i + 1).filter(
    (p) => last < 6 || p === 1 || p === last || Math.abs(p - current) <= 1 || (current < 3 && p <= 3) || (current > last - 2 && p > last - 3),
  );
  const out: (number | null)[] = [];
  for (const p of keep) {
    const prev = out.at(-1);
    if (typeof prev === 'number' && p > prev + 1) out.push(null);
    out.push(p);
  }
  return out;
}

export function Signals() {
  const [source, setSource] = useState<SourceFilter>('all');
  const [days, setDays] = useState<DaysFilter>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState<PageSize>(10);

  const [items, setItems] = useState<SignalItem[] | null>(null);
  const [meta, setMeta] = useState<SignalsPageMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [selected, setSelected] = useState<SignalItem | null>(null);

  const hasLoadedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const tables = useGtmTables();

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const hasActiveFilters = source !== 'all' || days !== '' || debouncedSearch !== '';

  const buildUrl = useCallback(() => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('per_page', String(perPage));
    params.set('source', source);
    if (days) params.set('days', days);
    if (debouncedSearch) params.set('search', debouncedSearch);
    return `/api/gtm/signals?${params.toString()}`;
  }, [page, perPage, source, days, debouncedSearch]);

  const load = useCallback(async (opts: { background?: boolean; isRetry?: boolean } = {}) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (opts.isRetry) setRetrying(true);
    if (!opts.background) setLoading(true);

    try {
      const res = await api<SignalsPageResponse>(buildUrl(), { signal: controller.signal });
      if (controller.signal.aborted) return;
      hasLoadedRef.current = true;
      setItems(res.data);
      setMeta(res.meta);
      setError(null);
      if (res.meta.total > 0 && page > res.meta.last_page) {
        setPage(res.meta.last_page);
      }
    } catch (e: unknown) {
      if ((e as { name?: string })?.name === 'AbortError') return;
      const message = e instanceof Error ? e.message : 'Could not load signals';
      if (!opts.background || !hasLoadedRef.current) {
        setError(message);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        if (opts.isRetry) setRetrying(false);
      }
    }
  }, [buildUrl, page]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load({ background: true });
    }, 15_000);
    return () => {
      window.clearInterval(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const handleSourceChange = (next: SourceFilter) => {
    setSource(next);
    setPage(1);
  };

  const handleDaysChange = (next: DaysFilter) => {
    setDays(next);
    setPage(1);
  };

  const handleSearchChange = (next: string) => {
    setSearchInput(next);
    if (next.trim() === '') {
      setDebouncedSearch('');
      setPage(1);
    }
  };

  const handlePerPageChange = (next: PageSize) => {
    setPerPage(next);
    setPage(1);
  };

  const clearFilters = () => {
    setSource('all');
    setDays('');
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
  };

  const firstTable = tables.data?.[0];
  const total = meta?.total ?? 0;
  const lastPage = meta?.last_page ?? 1;
  const currentPage = Math.min(page, lastPage);
  const rangeStart = total === 0 ? 0 : (currentPage - 1) * perPage + 1;
  const rangeEnd = Math.min(total, currentPage * perPage);
  const pageNumbers = useMemo(() => buildPageNumbers(currentPage, lastPage), [currentPage, lastPage]);

  const isInitialLoading = items === null && loading && !error;

  return (
    <div className="signals-page">
      <div className="signals-inner">
        <header className="signals-head">
          <div>
            <h1>Signals</h1>
            <p className="signals-sub">Track outreach activity and changes in your tables.</p>
          </div>
          <div className="signals-select-wrap">
            <select
              className="signals-select"
              aria-label="Date range"
              value={days}
              onChange={(e) => handleDaysChange(e.target.value as DaysFilter)}
            >
              {DAYS_OPTIONS.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            <ChevronDown className="signals-select-icon" size={16} aria-hidden="true" />
          </div>
        </header>

        <div className="signals-toolbar">
          <div className="signals-tabs" role="tablist" aria-label="Signal source">
            {SOURCE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={source === t.id}
                className={`signals-tab${source === t.id ? ' is-active' : ''}`}
                onClick={() => handleSourceChange(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="signals-search">
            <Search className="signals-search-icon" size={16} aria-hidden="true" />
            <input
              type="search"
              className="signals-search-input"
              aria-label="Search signals"
              placeholder="Search signals"
              value={searchInput}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
            {searchInput && (
              <button
                type="button"
                className="signals-search-clear"
                aria-label="Clear search"
                onClick={() => handleSearchChange('')}
              >
                <X size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {error && items !== null && (
          <div className="signals-inline-error" role="alert">
            <span>Couldn’t refresh signals: {error}</span>
            <button type="button" className="signals-btn" onClick={() => { void load({ isRetry: true }); }} disabled={retrying}>
              <RefreshCw size={14} aria-hidden="true" />
              {retrying ? 'Retrying…' : 'Retry'}
            </button>
          </div>
        )}

        <section
          className={`signals-card${loading && items !== null ? ' is-fetching' : ''}`}
          aria-live="polite"
          aria-busy={loading}
        >
          {error && items === null ? (
            <div className="signals-state" role="alert">
              <div className="signals-state-icon is-error">
                <AlertCircle size={22} aria-hidden="true" />
              </div>
              <h2>Couldn’t load signals</h2>
              <p>{error}</p>
              <div className="signals-state-actions">
                <button
                  type="button"
                  className="signals-btn is-primary"
                  onClick={() => { void load({ isRetry: true }); }}
                  disabled={retrying}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {retrying ? 'Retrying…' : 'Retry'}
                </button>
                <Link className="signals-btn" to="/tables">
                  <Table2 size={15} aria-hidden="true" />
                  Browse tables
                </Link>
              </div>
            </div>
          ) : isInitialLoading ? (
            <div role="status" aria-label="Loading signals">
              <div className="signals-grid-head" aria-hidden="true">
                <span>Event</span>
                <span>Lead &amp; company</span>
                <span className="signals-desk">Activity</span>
                <span className="signals-desk">Source</span>
                <span className="signals-col-right">Time</span>
                <span />
              </div>
              <div className="signals-skel-list" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="signals-skel-row">
                    <div className="signals-skel-bar" style={{ width: '72%' }} />
                    <div className="signals-skel-bar" style={{ width: '80%' }} />
                    <div className="signals-skel-bar signals-skel-desk" style={{ width: '88%' }} />
                    <div className="signals-skel-bar signals-skel-desk" style={{ width: '68%' }} />
                    <div className="signals-skel-bar" style={{ width: '56px', marginLeft: 'auto' }} />
                  </div>
                ))}
              </div>
            </div>
          ) : items && items.length === 0 ? (
            hasActiveFilters ? (
              <div className="signals-state">
                <div className="signals-state-icon">
                  <Search size={22} aria-hidden="true" />
                </div>
                <h2>No matching signals</h2>
                <p>Try searching for a different lead, company, or value, or clear your active filters.</p>
                <div className="signals-state-actions">
                  <button type="button" className="signals-btn is-primary" onClick={clearFilters}>
                    <X size={15} aria-hidden="true" />
                    Clear filters
                  </button>
                </div>
              </div>
            ) : (
              <div className="signals-state">
                <div className="signals-state-icon">
                  <Radar size={22} aria-hidden="true" />
                </div>
                <h2>No signals yet</h2>
                <p>Open a company table and click Signals to add monitors. Table changes and outreach moments will show up here as they happen.</p>
                <div className="signals-state-actions">
                  {firstTable ? (
                    <Link className="signals-btn is-primary" to={`/tables/${firstTable.id}?signals=1`}>
                      <Radar size={15} aria-hidden="true" />
                      Add signals to {firstTable.name}
                    </Link>
                  ) : (
                    <Link className="signals-btn is-primary" to="/tables/new">
                      <Plus size={15} aria-hidden="true" />
                      Create a table
                    </Link>
                  )}
                  <Link className="signals-btn" to="/tables">
                    <Table2 size={15} aria-hidden="true" />
                    Browse tables
                  </Link>
                  {firstTable && (
                    <Link className="signals-btn" to="/tables/new">
                      <Plus size={15} aria-hidden="true" />
                      New table
                    </Link>
                  )}
                  <Link className="signals-btn" to="/campaigns">
                    <Send size={15} aria-hidden="true" />
                    View campaigns
                  </Link>
                </div>
              </div>
            )
          ) : (
            <>
              <div className="signals-grid-head" aria-hidden="true">
                <span>Event</span>
                <span>Lead &amp; company</span>
                <span className="signals-desk">Activity</span>
                <span className="signals-desk">Source</span>
                <span className="signals-col-right">Time</span>
                <span />
              </div>

              <ul className="signals-list">
                {(items ?? []).map((item) => {
                  const visual = signalVisual(item);
                  const VisualIcon = visual.icon;
                  const entity = entityParts(item);
                  const href = sourceHref(item);
                  const isSelected = selected?.id === item.id;

                  const prevText = item.source === 'table' ? formatTableValue(item.from) : '';
                  const currText = item.source === 'table' ? formatTableValue(item.to) : (item.to || item.table);

                  return (
                    <li key={item.id} className={`signals-row${isSelected ? ' is-selected' : ''}`}>
                      <button
                        type="button"
                        className="signals-row-trigger"
                        onClick={() => setSelected(item)}
                        aria-label={`View details for ${visual.label}: ${entity.primary}`}
                      >
                        <span className={`signals-icon-badge signals-tone-${visual.tone}`}>
                          <VisualIcon size={15} strokeWidth={1.9} aria-hidden="true" />
                        </span>
                        <span className="signals-cut">{visual.label}</span>
                      </button>

                      <div className="signals-entity">
                        <div className="signals-entity-line">
                          <span className="signals-entity-name">{entity.primary}</span>
                          {entity.secondary && <span className="signals-entity-sep"> · {entity.secondary}</span>}
                        </div>
                        <div className="signals-mobile-meta">
                          <span className="signals-cut">
                            {item.source === 'table' ? `${prevText} → ${currText}` : currText}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <Link
                            to={href}
                            className="signals-mobile-source"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.table}
                          </Link>
                        </div>
                      </div>

                      <div className="signals-activity signals-desk" title={item.source === 'table' ? `${prevText} → ${currText}` : currText}>
                        {item.source === 'table' ? (
                          <>
                            <span className="signals-prev">{prevText}</span>
                            <span className="signals-arrow" aria-hidden="true">→</span>
                            <span>{currText}</span>
                          </>
                        ) : (
                          <span>{currText || '—'}</span>
                        )}
                      </div>

                      <div className="signals-source-cell signals-desk">
                        <Link
                          to={href}
                          className="signals-source-link"
                          onClick={(e) => e.stopPropagation()}
                          title={`${sourceActionLabel(item)}: ${item.table}`}
                        >
                          {item.source === 'outreach' ? (
                            <Send className="signals-source-icon" size={13.5} aria-hidden="true" />
                          ) : (
                            <Table2 className="signals-source-icon" size={13.5} aria-hidden="true" />
                          )}
                          <span className="signals-cut">{item.table}</span>
                        </Link>
                      </div>

                      <time className="signals-time" dateTime={item.at} title={fmtDateTime(item.at)}>
                        {formatSignalTime(item.at)}
                      </time>

                      <span className="signals-chevron" aria-hidden="true">
                        <ChevronRight size={15} />
                      </span>
                    </li>
                  );
                })}
              </ul>

              {meta && meta.total > 0 && (
                <div className="signals-pager">
                  <div className="signals-pager-left">
                    <span className="signals-pager-range">
                      <b>{rangeStart.toLocaleString()}–{rangeEnd.toLocaleString()}</b> of {meta.total.toLocaleString()}
                    </span>
                    <span className="signals-size-control">
                      <span className="signals-select-wrap">
                        <select
                          className="signals-size-select"
                          aria-label="Rows per page"
                          value={perPage}
                          onChange={(e) => handlePerPageChange(Number(e.target.value) as PageSize)}
                        >
                          {PAGE_SIZES.map((sz) => (
                            <option key={sz} value={sz}>{sz}</option>
                          ))}
                        </select>
                        <ChevronDown className="signals-select-icon" size={14} aria-hidden="true" />
                      </span>
                      <span>per page</span>
                    </span>
                  </div>

                  <nav className="signals-pager-nav" aria-label="Pagination">
                    <button
                      type="button"
                      className="signals-pg-btn is-nav"
                      aria-label="Previous page"
                      disabled={currentPage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                    </button>

                    {pageNumbers.map((entry, idx) =>
                      entry === null ? (
                        <span key={`gap-${idx}`} className="signals-pg-ellipsis" aria-hidden="true">…</span>
                      ) : (
                        <button
                          key={entry}
                          type="button"
                          className={`signals-pg-btn${entry === currentPage ? ' is-current' : ''}`}
                          aria-label={`Page ${entry}`}
                          aria-current={entry === currentPage ? 'page' : undefined}
                          onClick={() => setPage(entry)}
                        >
                          {entry}
                        </button>
                      ),
                    )}

                    <button
                      type="button"
                      className="signals-pg-btn is-nav"
                      aria-label="Next page"
                      disabled={currentPage >= lastPage}
                      onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
                    >
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </nav>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      <SignalDetailDrawer item={selected} onClose={() => setSelected(null)} />
    </div>
  );
}

function SignalDetailDrawer({ item, onClose }: { item: SignalItem | null; onClose: () => void }) {
  if (!item) return null;

  const visual = signalVisual(item);
  const VisualIcon = visual.icon;
  const entity = entityParts(item);
  const href = sourceHref(item);
  const prevText = item.source === 'table' ? formatTableValue(item.from) : null;
  const currText = item.source === 'table' ? formatTableValue(item.to) : (item.to || visual.label);

  return (
    <Drawer open onClose={onClose} title="Signal details" width="max-w-md">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <span className={`signals-drawer-tag signals-tone-${visual.tone}`}>
            <VisualIcon size={15} strokeWidth={1.9} aria-hidden="true" />
            <span>{visual.label}</span>
          </span>
          <time className="text-xs font-medium text-slate-500" dateTime={item.at}>
            {fmtDateTime(item.at)}
          </time>
        </div>

        <div className="flex items-center gap-3">
          <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-white ${avatarColor(entity.primary)}`}>
            {initials(entity.primary)}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-slate-900">{entity.primary}</div>
            {entity.secondary && <div className="truncate text-[13px] text-slate-500">{entity.secondary}</div>}
          </div>
        </div>

        <div className="h-px bg-slate-100" />

        <div className="space-y-2.5">
          <h3 className="text-[13.5px] font-semibold text-slate-900">
            {item.source === 'outreach' ? 'Outreach activity' : 'What changed'}
          </h3>

          <div className="signals-drawer-panel space-y-3.5">
            {item.source === 'table' && prevText !== null && (
              <div className="flex items-start gap-3">
                <span className="signals-icon-badge signals-tone-slate mt-0.5">
                  <History size={15} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-slate-500">Previous value</div>
                  <div className="mt-0.5 break-words text-[13.5px] text-slate-700">{prevText}</div>
                </div>
              </div>
            )}

            <div className="flex items-start gap-3">
              <span className={`signals-icon-badge signals-tone-${visual.tone} mt-0.5`}>
                <VisualIcon size={15} strokeWidth={1.9} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-slate-500">
                  {item.source === 'table' ? 'Current value' : 'Latest activity'}
                </div>
                <div className="mt-0.5 break-words text-[13.5px] font-medium text-slate-900">{currText}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[13px] text-slate-500">
          {item.source === 'outreach' ? (
            <Send size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
          ) : (
            <Table2 size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
          )}
          <span className="truncate">{sourceContextLabel(item)}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Link to={href} className="signals-drawer-cta" onClick={onClose}>
            <span>{sourceActionLabel(item)}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
          <button type="button" className="signals-drawer-secondary" onClick={onClose}>
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Return to signals</span>
          </button>
        </div>
      </div>
    </Drawer>
  );
}
