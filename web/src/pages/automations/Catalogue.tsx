import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  ArrowRight, Check, ChevronRight, History, MessageSquare, Monitor, Pause, Puzzle, Radio, Search, Table2, X, Zap,
} from 'lucide-react';
import { errorMessage } from '../../lib/api.ts';
import { fmtRelative } from '../../lib/format.ts';
import { Alert, Badge, Button, EmptyState, Input, Loading, Select, cx } from '../../components/ui.tsx';
import { JobForm } from './JobForm.tsx';
import { JobDrawer } from './Jobs.tsx';
import {
  CATEGORY_LABEL, NETWORK_LABEL, NetworkIcon, StatusBadge, useAutomationStats, useCompanionStatus, usePhantoms,
  type Category, type Network, type Phantom,
} from './shared.tsx';

const PLATFORM_ORDER: Network[] = ['github', 'reddit', 'linkedin', 'sales_navigator', 'instagram', 'x', 'facebook', 'whatsapp'];
const CATEGORY_ORDER: Record<Category, number> = { data: 0, monitor: 1, action: 2 };

type ReadinessFilter = 'all' | 'ready' | 'browser';

function outputMeta(p: Phantom): { label: string; icon: typeof Table2 } {
  if (p.id === 'linkedin.ai_post_responder') return { label: 'Draft comments', icon: MessageSquare };
  if (p.category === 'action') return { label: 'Account action', icon: Zap };
  if (p.category === 'monitor') return { label: 'Live watcher', icon: Radio };
  return { label: 'Table export', icon: Table2 };
}

/** Task library: searchable, filterable task cards with live readiness and Recent runs. */
export function Catalogue({ deepLinkPhantomId, onClearDeepLink, onPairBrowser }: {
  deepLinkPhantomId?: string | null;
  onClearDeepLink?: () => void;
  onPairBrowser?: () => void;
}) {
  const loc = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const phantoms = usePhantoms();
  const status = useCompanionStatus();
  const stats = useAutomationStats();

  const initialNetwork = (searchParams.get('platform') ?? searchParams.get('network') ?? 'all') as Network | 'all';
  const initialCategory = (searchParams.get('category') ?? 'all') as Category | 'all';
  const initialReadiness = (searchParams.get('filter') ?? 'all') as ReadinessFilter;

  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [readiness, setReadiness] = useState<ReadinessFilter>(
    initialReadiness === 'ready' || initialReadiness === 'browser' ? initialReadiness : 'all',
  );
  const [platform, setPlatform] = useState<Network | 'all'>(
    PLATFORM_ORDER.includes(initialNetwork as Network) ? initialNetwork : 'all',
  );
  const [category, setCategory] = useState<Category | 'all'>(
    initialCategory === 'data' || initialCategory === 'action' || initialCategory === 'monitor' ? initialCategory : 'all',
  );
  const [open, setOpen] = useState<Phantom | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);

  const allItems = phantoms.data?.data ?? [];
  const devices = status.data?.devices.length ?? 0;
  const paired = devices > 0;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;
  const aiReady = allItems.length ? allItems[0]?.ai_ready !== false : true;
  const aiHref = `/integrations?returnTo=${encodeURIComponent(`${loc.pathname}${loc.search}`)}#ai`;

  // Preserve catalogue deep links: /automations/catalogue/:phantomId or ?phantom=<id>
  const targetPhantomId = deepLinkPhantomId || searchParams.get('phantom') || searchParams.get('task');
  useEffect(() => {
    if (!targetPhantomId || !allItems.length) return;
    const match = allItems.find((p) => p.id === targetPhantomId);
    if (match) setOpen(match);
  }, [targetPhantomId, allItems]);

  const closeJobForm = () => {
    setOpen(null);
    if (deepLinkPhantomId) onClearDeepLink?.();
    if (searchParams.has('phantom') || searchParams.has('task')) {
      const next = new URLSearchParams(searchParams);
      next.delete('phantom');
      next.delete('task');
      setSearchParams(next, { replace: true });
    }
  };

  const phantomById = useMemo(() => new Map(allItems.map((p) => [p.id, p])), [allItems]);

  const platforms = useMemo(() => {
    const present = new Set(allItems.map((p) => p.network));
    return PLATFORM_ORDER.filter((n) => present.has(n));
  }, [allItems]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = allItems.filter((p) => {
      const needsBrowser = p.needs_extension || p.runner === 'extension';
      const readyNow = !paused && (!needsBrowser || (paired && online));
      if (readiness === 'ready' && !readyNow) return false;
      if (readiness === 'browser' && !needsBrowser) return false;
      if (platform !== 'all' && p.network !== platform) return false;
      if (category !== 'all' && p.category !== category) return false;
      if (query) {
        const hay = `${p.label} ${p.description} ${p.network} ${NETWORK_LABEL[p.network]} ${CATEGORY_LABEL[p.category]}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const aNeeds = a.needs_extension || a.runner === 'extension';
      const bNeeds = b.needs_extension || b.runner === 'extension';
      const aReady = !paused && (!aNeeds || (paired && online));
      const bReady = !paused && (!bNeeds || (paired && online));
      if (aReady !== bReady) return aReady ? -1 : 1;
      if (CATEGORY_ORDER[a.category] !== CATEGORY_ORDER[b.category]) {
        return CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category];
      }
      return PLATFORM_ORDER.indexOf(a.network) - PLATFORM_ORDER.indexOf(b.network);
    });
  }, [allItems, q, readiness, platform, category, paired, online, paused]);

  const hasFilters = readiness !== 'all' || platform !== 'all' || category !== 'all' || q.trim().length > 0;
  const resetFilters = () => {
    setReadiness('all');
    setPlatform('all');
    setCategory('all');
    setQ('');
  };

  const recentRuns = (stats.data?.recent_runs ?? []).slice(0, 6);

  if (phantoms.isLoading) return <Loading label="Loading task library…" />;
  if (phantoms.isError) {
    return (
      <Alert
        tone="red"
        title="Could not load the task library"
        action={<Button size="sm" onClick={() => void phantoms.refetch()}>Retry</Button>}
      >
        {errorMessage(phantoms.error)}
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {paused && status.isSuccess && (
        <Alert
          tone="yellow"
          title="All automations are paused"
          action={<Link to="/automations/limits" className="shrink-0 text-[13px] font-medium underline">Resume on Limits &amp; safety</Link>}
        >
          Global pause is on. Resume automations before running new exports or browser actions.
        </Alert>
      )}

      {/* Filter & search bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Task readiness"
            className="inline-flex items-center gap-1 rounded-[13px] bg-black/[0.05] p-1"
          >
            {([
              { id: 'all', label: 'All tasks' },
              { id: 'ready', label: 'Ready now' },
              { id: 'browser', label: 'Browser tasks' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={readiness === opt.id}
                onClick={() => setReadiness(opt.id)}
                className={cx(
                  'min-h-[34px] rounded-[10px] px-3.5 text-[13px] font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
                  readiness === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <Select
            aria-label="Filter platform"
            value={platform}
            onChange={(e) => setPlatform(e.target.value as Network | 'all')}
            className="w-40"
          >
            <option value="all">All platforms</option>
            {platforms.map((n) => (
              <option key={n} value={n}>{NETWORK_LABEL[n]}</option>
            ))}
          </Select>

          <Select
            aria-label="Filter task type"
            value={category}
            onChange={(e) => setCategory(e.target.value as Category | 'all')}
            className="w-36"
          >
            <option value="all">All types</option>
            <option value="data">Data exports</option>
            <option value="action">Actions</option>
            <option value="monitor">Monitors</option>
          </Select>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className="pl-10 pr-9"
          />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQ('')}
              className="absolute right-2.5 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Task cards grid */}
      {filtered.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => {
            const needsBrowser = p.needs_extension || p.runner === 'extension';
            const readyNow = !paused && (!needsBrowser || (paired && online));
            const queuesOffline = !paused && needsBrowser && paired && !online;
            const needsAi = p.id === 'linkedin.ai_post_responder' && !aiReady;
            const out = outputMeta(p);
            const OutIcon = out.icon;

            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setOpen(p)}
                className="group flex h-full flex-col rounded-[23px] bg-white p-5 text-left transition-all hover:shadow-[0_10px_28px_-14px_rgba(15,23,42,0.16)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] sm:p-6"
              >
                <div className="flex w-full items-center justify-between gap-3">
                  <NetworkIcon network={p.network} size={40} />
                  {paused ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-3 py-1 text-[12.5px] font-medium text-amber-800">
                      <Pause className="size-3.5" /> Paused
                    </span>
                  ) : readyNow ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-[12.5px] font-medium text-emerald-700">
                      <Check className="size-3.5" /> Ready now
                    </span>
                  ) : queuesOffline ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100/80 px-3 py-1 text-[12.5px] font-medium text-amber-800">
                      <Monitor className="size-3.5" /> Browser offline
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f2f3f5] px-3 py-1 text-[12.5px] font-medium text-slate-600">
                      <Puzzle className="size-3.5" /> Pair browser
                    </span>
                  )}
                </div>

                <span className="mt-4 block text-[16px] font-semibold tracking-tight text-slate-900">
                  {p.label}
                </span>
                <span className="mt-1.5 block line-clamp-2 text-[13.5px] leading-relaxed text-slate-500">
                  {p.description}
                </span>

                <div className="mt-auto w-full pt-4">
                  <span className="flex w-full items-center justify-between gap-2 rounded-[13px] bg-[#f2f3f5] px-3.5 py-2.5 text-[13px] font-medium text-slate-700 transition-colors group-hover:bg-[#e8eaef]">
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <OutIcon className="size-4 shrink-0 text-slate-500" />
                      <span className="truncate">{out.label}</span>
                      {needsAi && <Badge tone="yellow">Needs AI</Badge>}
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-slate-500 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-[23px] bg-white">
          <EmptyState
            icon={<Search className="size-5" />}
            title="No matching tasks"
            description="Try a different search term or reset the filters."
            action={hasFilters ? <Button icon={<X className="size-4" />} onClick={resetFilters}>Clear filters</Button> : undefined}
          />
        </div>
      )}

      {!aiReady && (
        <p className="text-[13px] text-slate-500">
          AI-assisted LinkedIn comments and <code className="rounded bg-white px-1.5 py-0.5 text-[12px] text-slate-700">{'{ai_message}'}</code> templates need an AI key.{' '}
          <Link to={aiHref} className="font-medium text-[#354fe7] hover:underline">Connect AI on Integrations</Link>.
        </p>
      )}

      {/* Recent runs */}
      <section className="rounded-[23px] bg-white p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-semibold tracking-tight text-slate-900">Recent runs</h2>
          <Link
            to="/automations/jobs"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-[11px] px-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:bg-[#f2f3f5] hover:text-slate-900"
          >
            <History className="size-4" />
            View history
          </Link>
        </div>

        {stats.isLoading ? (
          <Loading label="Loading recent runs…" />
        ) : stats.isError ? (
          <Alert
            tone="red"
            title="Could not load recent runs"
            action={<Button size="sm" onClick={() => void stats.refetch()}>Retry</Button>}
          >
            {errorMessage(stats.error)}
          </Alert>
        ) : recentRuns.length === 0 ? (
          <div className="rounded-[13px] bg-[#f2f3f5] px-5 py-8 text-center">
            <div className="text-[14px] font-semibold text-slate-900">No runs yet</div>
            <p className="mt-1 text-[13px] text-slate-500">
              Choose any task above to collect data into a table or schedule a recurring monitor.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentRuns.map((r) => {
              const phantom = phantomById.get(r.phantom);
              const network: Network = phantom?.network ?? (r.phantom.split('.')[0] as Network) ?? 'linkedin';
              const countLabel = r.actions > 0 && r.results === 0
                ? `${r.actions.toLocaleString()} ${r.actions === 1 ? 'action' : 'actions'}`
                : `${r.results.toLocaleString()} ${r.results === 1 ? 'row' : 'rows'}`;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedJobId(r.job_id)}
                  className="-mx-2 flex w-[calc(100%+16px)] items-center gap-3.5 rounded-[13px] px-2.5 py-3 text-left transition-colors hover:bg-[#f2f3f5]/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
                >
                  <NetworkIcon network={network} size={36} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold text-slate-900">{r.job_name}</div>
                    <div className="truncate text-[12.5px] text-slate-500">
                      {phantom?.label ?? r.phantom}
                      <span className="sm:hidden"> · {fmtRelative(r.started_at)}</span>
                    </div>
                  </div>
                  <span className="hidden shrink-0 text-[13px] tabular-nums text-slate-600 sm:inline">{countLabel}</span>
                  <StatusBadge status={r.status} />
                  <span className="hidden w-24 shrink-0 text-right text-[12.5px] text-slate-400 md:inline">
                    {fmtRelative(r.started_at)}
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-slate-400" />
                </button>
              );
            })}
          </div>
        )}
      </section>

      <JobForm
        phantom={open}
        open={!!open}
        onClose={closeJobForm}
        onPairBrowser={onPairBrowser}
      />
      <JobDrawer id={selectedJobId} onClose={() => setSelectedJobId(null)} />
    </div>
  );
}
