import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2, ChevronRight, Eye, Globe, Link2, ListFilter, MousePointerClick, Radio, Search, Send, Settings as SettingsIcon, UserCheck, X,
} from 'lucide-react';
import { api, errorMessage, type Paginated } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { avatarColor, fmtDateTime, fmtNumber, fmtRelative, initials } from '../lib/format.ts';
import { Page, PageHeader } from '../components/Layout.tsx';
import {
  Alert, Badge, Button, Card, Checkbox, Drawer, EmptyState, Field, Input, Loading, Modal, Pagination, Select, Table, Tabs, Td, Th, cx, useUi,
} from '../components/ui.tsx';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useGtmTables } from '../gtm/lib/queries';
import { SettingsPanel, SitesPanel } from './visitors/Setup.tsx';
import { SetupStepper } from './visitors/SetupStepper.tsx';
import {
  safeExternalUrl, trackingSetupPath,
  type Company, type CompanyDetail, type FeedItem, type Overview, type VisitCounts, type PageStat, type Person, type Site, type Tracking,
} from './visitors/types.ts';

export type { Tracking };

type Tab = 'companies' | 'people' | 'live' | 'sites' | 'settings';
const VALID_TABS = new Set<Tab>(['companies', 'people', 'live', 'sites', 'settings']);

export function VisitorsPage() {
  const { me } = useAuth();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const canWrite = !isViewer;

  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = tabParam && VALID_TABS.has(tabParam) ? tabParam : 'companies';
  const [days, setDays] = useState('7');
  const trendDays = days === '30' || days === '90' ? Number(days) : 7;
  const [siteId, setSiteId] = useState('');
  const [search, setSearch] = useState('');
  const [highIntentOnly, setHighIntentOnly] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Set<number>>(new Set());
  const [pushModalIds, setPushModalIds] = useState<number[] | null>(null);
  const [drawerCompanyId, setDrawerCompanyId] = useState<number | null>(null);
  const [setupFlow, setSetupFlow] = useState<{ active: boolean; site: Site | null }>({ active: false, site: null });

  const overview = useQuery({
    queryKey: ['visitors', 'overview', trendDays, siteId],
    placeholderData: (prev) => prev,
    queryFn: () => api.get<Overview>('/api/visitors/overview', { trend_days: trendDays, site_id: siteId }),
    refetchInterval: 30_000,
  });

  const sitesQuery = useQuery({
    queryKey: ['visitors', 'sites'],
    queryFn: () => api.get<{ data: Site[]; tracking: Tracking }>('/api/visitors/sites'),
    refetchInterval: 60_000,
  });

  const o = overview.data;
  const siteList = sitesQuery.data?.data ?? [];
  const threshold = o?.settings.alert_threshold ?? 60;
  const noSites = !!o && o.sites === 0;

  // Keep selected site filter valid if a site is removed.
  useEffect(() => {
    if (siteId && siteList.length > 0 && !siteList.some((s) => String(s.id) === siteId)) {
      setSiteId('');
    }
  }, [siteId, siteList]);

  const changeTab = (nextTab: Tab) => {
    setSetupFlow({ active: false, site: null });
    const next = new URLSearchParams(params);
    if (nextTab === 'companies') next.delete('tab');
    else next.set('tab', nextTab);
    setParams(next, { replace: true });
  };

  const startSetup = (site: Site | null = null) => {
    setSetupFlow({ active: true, site });
  };

  const finishSetup = () => {
    setSetupFlow({ active: false, site: null });
    changeTab('companies');
  };

  const showSetupStepper = setupFlow.active || (noSites && tab !== 'settings');
  const showSetupSettings = !setupFlow.active && noSites && tab === 'settings';
  const selectedSite = siteList.find((s) => String(s.id) === siteId) ?? null;
  const trackingSetupTo = trackingSetupPath(location.pathname, location.search);

  const resetFilters = () => {
    setSearch('');
    setHighIntentOnly(false);
    setSiteId('');
  };

  const hasActiveFilters = Boolean(search.trim() || highIntentOnly || siteId);

  return (
    <Page wide>
      <PageHeader
        title="Website visitors"
        subtitle={
          showSetupStepper
            ? 'Start identifying companies and leads visiting your website.'
            : showSetupSettings
              ? 'Configure alerts, privacy, retention, and tracking settings.'
              : undefined
        }
        actions={
          showSetupStepper ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon={<SettingsIcon className="size-4 text-slate-500" />}
                onClick={() => changeTab('settings')}
              >
                Settings
              </Button>
              {isAdmin && (
                <Link
                  to={trackingSetupTo}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-[13px] bg-white px-3.5 text-[13px] font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
                >
                  <Link2 className="size-4 text-slate-500" />
                  Tracking URL
                </Link>
              )}
            </div>
          ) : showSetupSettings ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" onClick={() => changeTab('companies')}>
                Back to setup
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {siteList.length > 1 ? (
                <Select
                  aria-label="Filter by site"
                  value={siteId}
                  onChange={(e) => setSiteId(e.target.value)}
                  className="min-w-44"
                >
                  <option value="">All sites ({siteList.length})</option>
                  {siteList.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.domain}</option>
                  ))}
                </Select>
              ) : siteList.length === 1 ? (
                <button
                  type="button"
                  onClick={() => changeTab('sites')}
                  className="inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-[13px] bg-white px-3.5 text-[13px] font-medium text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
                  title="Manage tracked site"
                >
                  <Globe className="size-4 text-slate-500" />
                  <span className="max-w-[180px] truncate">{siteList[0]!.domain}</span>
                </button>
              ) : null}

              <Select
                aria-label="Visit period"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-36"
              >
                <option value="1">Last 24 hours</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
                <option value="">All time</option>
              </Select>
            </div>
          )
        }
      />

      {overview.isLoading && !o ? (
        <Loading label="Loading website visitors…" />
      ) : overview.isError && !o ? (
        <Alert
          tone="red"
          title="Couldn’t load website visitors"
          action={<Button size="sm" onClick={() => void overview.refetch()}>Retry</Button>}
        >
          {errorMessage(overview.error)}
        </Alert>
      ) : showSetupStepper ? (
        <SetupStepper
          tracking={o?.tracking}
          initialSite={setupFlow.site}
          onComplete={finishSetup}
          onCancel={o && o.sites > 0 ? () => setSetupFlow({ active: false, site: null }) : undefined}
        />
      ) : showSetupSettings ? (
        <SettingsPanel tracking={o?.tracking} />
      ) : (
        <div className="space-y-5">
          {o && !o.tracking.reachable && <TrackingNotice tracking={o.tracking} />}
          {o && o.tracking.reachable && !o.tracking.https && (
            <Alert
              tone="yellow"
              title="Tracking URL is not HTTPS"
              action={
                isAdmin ? (
                  <Link
                    to={trackingSetupTo}
                    className="whitespace-nowrap rounded-[13px] bg-white px-3 py-1.5 text-[13px] font-medium text-amber-900 hover:bg-amber-100/60"
                  >
                    Set tracking URL
                  </Link>
                ) : undefined
              }
            >
              {o.tracking.problem}
            </Alert>
          )}

          {o && (
            <OverviewCard
              overview={o}
              hasVisits={siteList.some((site) => !!site.last_hit_at)}
              canWrite={canWrite}
              onStartSetup={() => startSetup(selectedSite ?? siteList[0] ?? null)}
            />
          )}

          {/* Tabs + contextual search & high-intent filter bar */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <Tabs
              value={tab}
              onChange={(t) => changeTab(t as Tab)}
              items={[
                { id: 'companies', label: 'Companies' },
                { id: 'people', label: 'People' },
                {
                  id: 'live',
                  label: 'Live',
                  icon: <span className="size-2 rounded-full bg-emerald-500" aria-hidden="true" />,
                },
                { id: 'sites', label: 'Sites', count: o?.sites },
                { id: 'settings', label: 'Settings' },
              ]}
            />

            {(tab === 'companies' || tab === 'people') && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1 sm:w-64 sm:flex-none">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={tab === 'people' ? 'Search people' : 'Search visits'}
                    aria-label={tab === 'people' ? 'Search people' : 'Search visiting companies'}
                    className="pl-9 pr-8"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  aria-pressed={highIntentOnly}
                  title={`Intent score of ${threshold} or above`}
                  onClick={() => setHighIntentOnly((v) => !v)}
                  className={cx(
                    'inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-[13px] px-3.5 text-[13px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
                    highIntentOnly
                      ? 'bg-[#eef1ff] text-[#354fe7]'
                      : 'bg-white text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <ListFilter className="size-4" />
                  High intent
                </button>

                {tab === 'companies' && canWrite && (
                  <Button
                    size="md"
                    variant="secondary"
                    icon={<Send className="size-3.5" />}
                    onClick={() => setPushModalIds([...checkedIds])}
                  >
                    {checkedIds.size ? `Send ${checkedIds.size} to table` : 'Send to table'}
                  </Button>
                )}
              </div>
            )}
          </div>

          {tab === 'companies' && (
            <CompaniesPanel
              search={search}
              days={days}
              siteId={siteId}
              highIntentOnly={highIntentOnly}
              threshold={threshold}
              canWrite={canWrite}
              hasActiveFilters={hasActiveFilters}
              checked={checkedIds}
              onCheckedChange={setCheckedIds}
              onResetFilters={resetFilters}
              onOpenCompany={setDrawerCompanyId}
            />
          )}

          {tab === 'people' && (
            <PeoplePanel
              search={search}
              days={days}
              siteId={siteId}
              highIntentOnly={highIntentOnly}
              threshold={threshold}
              hasActiveFilters={hasActiveFilters}
              onResetFilters={resetFilters}
              onOpenCompany={setDrawerCompanyId}
            />
          )}

          {tab === 'live' && (
            <LivePanel
              siteDomain={selectedSite?.domain ?? null}
              onOpenCompany={setDrawerCompanyId}
            />
          )}

          {tab === 'sites' && (
            <SitesPanel
              tracking={o?.tracking}
              onStartSetup={canWrite ? (site) => startSetup(site ?? null) : undefined}
            />
          )}

          {tab === 'settings' && <SettingsPanel tracking={o?.tracking} />}
        </div>
      )}

      {drawerCompanyId !== null && (
        <CompanyDrawer
          id={drawerCompanyId}
          threshold={threshold}
          canWrite={canWrite}
          onPush={(companyId) => setPushModalIds([companyId])}
          onClose={() => setDrawerCompanyId(null)}
        />
      )}

      {canWrite && pushModalIds !== null && (
        <PushModal
          companyIds={pushModalIds}
          onClose={() => setPushModalIds(null)}
          onDone={() => setCheckedIds(new Set())}
        />
      )}
    </Page>
  );
}

// ---------- overview metrics card (live server data only) ----------
const visitMetrics = [
  { id: 'sessions', label: 'Sessions' },
  { id: 'companies', label: 'Companies' },
  { id: 'people', label: 'People' },
  { id: 'high_intent', label: 'High intent' },
] as const;
const chartDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function OverviewCard({ overview, hasVisits, canWrite, onStartSetup }: {
  overview: Overview;
  hasVisits: boolean;
  canWrite: boolean;
  onStartSetup: () => void;
}) {
  const [metric, setMetric] = useState<keyof VisitCounts>('sessions');
  const label = visitMetrics.find((m) => m.id === metric)!.label;
  const { trend } = overview;
  if (!trend) return null;
  if (!hasVisits && !trend.sessions) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="font-semibold">Waiting for your first visit</h2>
          <p className="mt-1 text-[13px]">Install the snippet and visit your website to check that tracking is working.</p>
        </div>
        {canWrite && <Button size="sm" variant="secondary" onClick={onStartSetup}>Open setup guide</Button>}
      </Card>
    );
  }
  return (
    <section aria-label="Website visitor overview" className="grid gap-4 rounded-[23px] bg-white p-4 sm:p-5 xl:grid-cols-[1.4fr_1fr] xl:items-center">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {visitMetrics.map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={metric === id} onClick={() => setMetric(id)}
            className={cx('rounded-[17px] px-3 py-3 text-left transition-colors sm:py-5',
              metric === id ? 'bg-[#eef0ff] text-[#263dca]' : 'text-slate-950 hover:bg-[#f2f3f5]')}>
            <span className="block text-[13px] font-medium">{label}</span>
            <strong className="mt-1 block text-2xl tracking-tight tabular-nums sm:text-[28px]">{fmtNumber(trend[id])}</strong>
          </button>
        ))}
      </div>
      <div className="min-w-0">
        <div className="mb-1 text-xs font-medium">
          {label}{metric === 'high_intent' && ` (score ≥ ${overview.settings.alert_threshold})`} · Last {trend.days} days · UTC
        </div>
        <div className="h-[115px]">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={trend.daily} margin={{ left: 0, right: 12, top: 6, bottom: 0 }}>
              <defs>
                <linearGradient id="visitor-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#354fe7" stopOpacity={0.24} />
                  <stop offset="100%" stopColor="#354fe7" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#e5e8ef" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="date" tickFormatter={(d) => chartDate.format(new Date(d))}
                tick={{ fontSize: 11, fill: '#454550' }} axisLine={false} tickLine={false} minTickGap={20} />
              <YAxis allowDecimals={false} width={34} tick={{ fontSize: 11, fill: '#454550' }} tickLine={false} axisLine={false} />
              <Tooltip labelFormatter={(d) => chartDate.format(new Date(String(d)))}
                contentStyle={{ borderRadius: 13, border: 'none', fontSize: 13, boxShadow: '0 6px 20px #0001' }} />
              <Area isAnimationActive={false} type="monotone" dataKey={metric} name={label}
                stroke="#354fe7" strokeWidth={2.25} fill="url(#visitor-area)" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}

// ---------- notices & badges ----------
export function TrackingNotice({ tracking }: { tracking: Tracking }) {
  const { me } = useAuth();
  const location = useLocation();
  const isAdmin = me?.role === 'admin';
  const trackingSetupTo = trackingSetupPath(location.pathname, location.search);

  return (
    <Alert
      tone="yellow"
      title="Your website can’t reach Kinetic yet"
      action={
        isAdmin ? (
          <Link
            to={trackingSetupTo}
            className="whitespace-nowrap rounded-[13px] bg-white px-3 py-1.5 text-[13px] font-medium text-amber-900 hover:bg-amber-100/60"
          >
            Set tracking URL
          </Link>
        ) : undefined
      }
    >
      <details className="[overflow-wrap:anywhere]">
        <summary className="cursor-pointer">How to connect tracking</summary>
        <p className="mt-2">{tracking.problem}</p>
        <p className="mt-1.5">
          {isAdmin ? 'Set' : 'Ask an admin to set'} a public HTTPS tracking URL in Integrations.
          Only <code>/v.js</code> and <code>/api/v/collect</code> need to be public.
        </p>
      </details>
    </Alert>
  );
}

export function ScoreBadge({ score, threshold = 60 }: { score: number; threshold?: number }) {
  const warmCutoff = Math.max(1, Math.round(threshold / 2));
  const high = score >= threshold;
  const warm = !high && score >= warmCutoff;
  const pillStyle = high
    ? 'bg-emerald-50 text-emerald-700'
    : warm
      ? 'bg-amber-50 text-amber-800'
      : 'bg-[#f2f3f5] text-slate-600';

  return (
    <span
      aria-label={`Intent score ${score}`}
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12.5px] font-semibold tabular-nums',
        pillStyle,
      )}
    >
      <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
        <span className="h-[5px] w-[3px] rounded-full bg-current" />
        <span className={cx('h-[8px] w-[3px] rounded-full bg-current', !warm && !high && 'opacity-30')} />
        <span className={cx('h-[11px] w-[3px] rounded-full bg-current', !high && 'opacity-30')} />
      </span>
      {score}
    </span>
  );
}

const pagesText = (pages: PageStat[], n = 3) =>
  pages.slice(0, n).map((p) => `${p.path}${p.views > 1 ? ` ×${p.views}` : ''}`).join(', ');

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

// ---------- companies ----------
function CompaniesPanel({
  search,
  days,
  siteId,
  highIntentOnly,
  threshold,
  canWrite,
  hasActiveFilters,
  checked,
  onCheckedChange,
  onResetFilters,
  onOpenCompany,
}: {
  search: string;
  days: string;
  siteId: string;
  highIntentOnly: boolean;
  threshold: number;
  canWrite: boolean;
  hasActiveFilters: boolean;
  checked: Set<number>;
  onCheckedChange: (next: Set<number>) => void;
  onResetFilters: () => void;
  onOpenCompany: (id: number) => void;
}) {
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const minScore = highIntentOnly ? String(threshold) : '';

  useEffect(() => {
    setPage(1);
  }, [q, days, siteId, minScore]);

  const list = useQuery({
    queryKey: ['visitors', 'companies', { q, days, siteId, minScore, page }],
    queryFn: () =>
      api.get<Paginated<Company>>('/api/visitors/companies', {
        search: q,
        days,
        site_id: siteId,
        min_score: minScore,
        page,
        per_page: 50,
      }),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });

  const rows = list.data?.data ?? [];
  const allChecked = rows.length > 0 && rows.every((c) => checked.has(c.id));
  const someChecked = rows.some((c) => checked.has(c.id)) && !allChecked;

  const toggle = (id: number) => {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onCheckedChange(next);
  };

  const toggleAll = (select: boolean) => {
    const next = new Set(checked);
    for (const r of rows) {
      if (select) next.add(r.id);
      else next.delete(r.id);
    }
    onCheckedChange(next);
  };

  return (
    <Card padded={false}>
      {list.isLoading ? (
        <Loading label="Loading visiting companies…" />
      ) : list.isError ? (
        <div className="p-5">
          <Alert
            tone="red"
            title="Couldn’t load visiting companies"
            action={<Button size="sm" onClick={() => void list.refetch()}>Retry</Button>}
          >
            {errorMessage(list.error)}
          </Alert>
        </div>
      ) : rows.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={<Search className="size-5" />}
            title="No matching visits"
            description="Try another company name, domain, or adjust your filters."
            action={
              <Button variant="secondary" icon={<X className="size-4" />} onClick={onResetFilters}>
                Reset filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Building2 className="size-5" />}
            title="No companies identified yet"
            description="Visits from company networks show up here. Home, mobile, VPN, and cloud connections are filtered out; leads who click your emails are identified by name."
          />
        )
      ) : (
        <div className="p-2 sm:p-3">
          <Table>
            <thead>
              <tr className="bg-[#f2f3f5] text-slate-600">
                {canWrite && (
                  <Th className="w-10 rounded-l-[13px] border-0 py-2.5">
                    <Checkbox
                      checked={allChecked}
                      indeterminate={someChecked}
                      onChange={toggleAll}
                      label="Select all visible companies"
                    />
                  </Th>
                )}
                <Th className={cx('border-0 py-2.5', !canWrite && 'rounded-l-[13px]')}>Company</Th>
                <Th className="border-0 py-2.5">Intent</Th>
                <Th className="hidden border-0 py-2.5 md:table-cell">Sessions</Th>
                <Th className="hidden border-0 py-2.5 lg:table-cell">Top page</Th>
                <Th className="hidden border-0 py-2.5 xl:table-cell">People</Th>
                <Th className="border-0 py-2.5">Last visit</Th>
                <Th className="w-10 rounded-r-[13px] border-0 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const subParts = [
                  c.domain ?? 'Domain unknown',
                  c.profile?.location ? String(c.profile.location) : c.profile?.industry || null,
                ].filter(Boolean);
                const primaryPage = c.top_pages[0];
                const extraPages = Math.max(0, c.top_pages.length - 1);

                return (
                  <tr
                    key={c.id}
                    className="group cursor-pointer text-[13.5px] transition-colors hover:bg-[#f2f3f5]/60"
                    onClick={() => onOpenCompany(c.id)}
                  >
                    {canWrite && (
                      <Td className="py-3.5">
                        <Checkbox
                          checked={checked.has(c.id)}
                          onChange={() => toggle(c.id)}
                          label={`Select ${c.name || c.domain || 'company'}`}
                        />
                      </Td>
                    )}
                    <Td className="py-3.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenCompany(c.id);
                        }}
                        className="flex min-w-0 max-w-full items-center gap-3 text-left focus:outline-none focus-visible:underline"
                      >
                        <span aria-hidden="true" className={cx(
                          'flex size-9 shrink-0 items-center justify-center rounded-[12px] text-xs font-semibold text-white',
                          avatarColor(c.name || c.domain || ''),
                        )}>{initials(c.name || c.domain || '')}</span>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-slate-900">
                            {c.name || c.domain}
                          </span>
                          <span className="block truncate text-[12.5px] text-slate-500">
                            {subParts.join(' · ')}
                          </span>
                        </span>
                      </button>
                    </Td>
                    <Td className="py-3.5">
                      <ScoreBadge score={c.score} threshold={threshold} />
                    </Td>
                    <Td className="hidden py-3.5 font-medium text-slate-800 tabular-nums md:table-cell">
                      {fmtNumber(c.visits)}
                    </Td>
                    <Td className="hidden max-w-[240px] py-3.5 lg:table-cell">
                      {primaryPage ? (
                        <span className="inline-flex max-w-full items-center gap-1.5 text-[13px] text-slate-600" title={pagesText(c.top_pages, 5)}>
                          <span className="truncate font-mono text-[12.5px]">{primaryPage.path}</span>
                          {extraPages > 0 && (
                            <span className="shrink-0 rounded-full bg-[#f2f3f5] px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
                              +{extraPages}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </Td>
                    <Td className="hidden py-3.5 xl:table-cell">
                      {c.people.length ? (
                        <span
                          className="inline-flex items-center rounded-full bg-[#f2f3f5] px-2 py-0.5 text-[12px] font-medium text-slate-700"
                          title={c.people.map((p) => p.name ?? p.email).join(', ')}
                        >
                          {c.people.length}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap py-3.5 text-[13px] text-slate-500">
                      {fmtRelative(c.last_seen_at)}
                    </Td>
                    <Td className="py-3.5 text-right text-slate-400 group-hover:text-slate-700">
                      <ChevronRight className="ml-auto size-4" aria-hidden="true" />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </Card>
  );
}

// ---------- company drilldown drawer ----------
function CompanyDrawer({
  id,
  threshold,
  canWrite,
  onPush,
  onClose,
}: {
  id: number;
  threshold: number;
  canWrite: boolean;
  onPush: (companyId: number) => void;
  onClose: () => void;
}) {
  const d = useQuery({
    queryKey: ['visitors', 'company', id],
    queryFn: () => api.get<CompanyDetail>(`/api/visitors/companies/${id}`),
  });
  const c = d.data;
  const linkedinUrl = safeExternalUrl(c?.profile?.linkedin);

  return (
    <Drawer
      open
      onClose={onClose}
      width="max-w-2xl"
      title={c ? c.name || c.domain : 'Company'}
      subtitle={c?.domain ?? undefined}
      actions={
        c && (
          <div className="flex items-center gap-2">
            <ScoreBadge score={c.score} threshold={threshold} />
            {canWrite && c.domain && (
              <Button size="sm" variant="secondary" icon={<Send className="size-3.5" />} onClick={() => onPush(c.id)}>
                Send to table
              </Button>
            )}
          </div>
        )
      }
    >
      {d.isLoading ? (
        <Loading label="Loading company activity…" />
      ) : d.isError || !c ? (
        <Alert
          tone="red"
          title="Couldn’t load company details"
          action={<Button size="sm" onClick={() => void d.refetch()}>Retry</Button>}
        >
          {d.error ? errorMessage(d.error) : 'Company details could not be loaded.'}
        </Alert>
      ) : (
        <div className="space-y-6 text-[13.5px]">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {[
              ['Visits', c.visits],
              ['Last 30 days', c.visits_30d],
              ['Pages', c.pageviews],
              ['Key pages', c.key_pageviews],
            ].map(([label, val]) => (
              <div key={label as string} className="rounded-[15px] bg-[#f2f3f5] px-3.5 py-3">
                <div className="text-[12px] text-slate-500">{label}</div>
                <div className="mt-1 text-[18px] font-semibold text-slate-900 tabular-nums">{fmtNumber(val as number)}</div>
              </div>
            ))}
          </div>

          {c.profile && (c.profile.description || c.profile.industry || c.profile.employees != null || c.profile.location != null || linkedinUrl) && (
            <div className="rounded-[16px] bg-[#f2f3f5] p-4 text-slate-700">
              {c.profile.description && <p className="mb-2 leading-relaxed">{c.profile.description}</p>}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-slate-500">
                {c.profile.industry && <span>{c.profile.industry}</span>}
                {c.profile.employees != null && <span>{String(c.profile.employees)} employees</span>}
                {c.profile.location != null && <span>{String(c.profile.location)}</span>}
                {linkedinUrl && (
                  <a href={linkedinUrl} target="_blank" rel="noreferrer" className="font-medium text-[#354fe7] hover:underline">
                    LinkedIn
                  </a>
                )}
              </div>
            </div>
          )}

          {c.top_pages.length > 0 && (
            <section>
              <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Top pages</h3>
              <div className="flex flex-wrap gap-2">
                {c.top_pages.map((p) => (
                  <span
                    key={p.path}
                    className="inline-flex items-center gap-1.5 rounded-[11px] bg-[#f2f3f5] px-3 py-1.5 font-mono text-[12px] text-slate-800"
                  >
                    <span>{p.path}</span>
                    <span className="font-sans text-[11.5px] font-semibold text-slate-500">×{p.views}</span>
                  </span>
                ))}
              </div>
            </section>
          )}

          <section>
            <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Identified people</h3>
            {c.people.length === 0 ? (
              <p className="text-[13px] text-slate-500">No identified visitors for this company yet.</p>
            ) : (
              <ul className="space-y-2">
                {c.people.map((p) => {
                  const displayName = p.name ?? p.email;
                  return (
                    <li key={p.id} className="flex items-center gap-3 rounded-[14px] bg-[#f2f3f5] px-3.5 py-2.5">
                      <span
                        className={cx(
                          'flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white',
                          avatarColor(displayName),
                        )}
                      >
                        {initials(displayName)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-900">{displayName}</div>
                        <div className="truncate text-[12px] text-slate-500">
                          {p.name ? p.email : ''}
                          {p.title ? `${p.name ? ' · ' : ''}${p.title}` : ''}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Recent sessions</h3>
            {c.sessions.length === 0 ? (
              <p className="text-[13px] text-slate-500">
                Session details were removed by the retention setting; company totals are kept.
              </p>
            ) : (
              <ol className="space-y-3">
                {c.sessions.map((s) => {
                  const timeline = s.events.length
                    ? s.events
                    : Object.entries(s.paths).map(([path, views]) => ({
                        type: 'pageview',
                        path,
                        title: `${views} view${views === 1 ? '' : 's'}`,
                        at: null,
                        duration_s: 0,
                      }));
                  return (
                    <li key={s.id} className="overflow-hidden rounded-[16px] bg-[#f2f3f5]/70">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-[#f2f3f5] px-4 py-2.5 text-[12.5px] text-slate-600">
                        <span className="font-semibold text-slate-900">{fmtDateTime(s.started_at)}</span>
                        <span>{s.site}</span>
                        <span>{s.pageviews} page{s.pageviews === 1 ? '' : 's'}</span>
                        {s.duration_s > 0 && <span>{fmtDuration(s.duration_s)}</span>}
                        {s.person && <Badge tone="blue">{s.person.name ?? s.person.email}</Badge>}
                        {(s.utm.source || s.referrer) && (
                          <span className="truncate">from {s.utm.source ?? hostOf(s.referrer!)}</span>
                        )}
                        <span className="flex-1" />
                        <ScoreBadge score={s.score} threshold={threshold} />
                      </div>
                      <ul className="divide-y divide-slate-200/60 bg-white">
                        {timeline.map((e, i) => (
                          <li key={i} className="flex items-center gap-2.5 px-4 py-2 text-[13px]">
                            {e.type === 'click' ? (
                              <MousePointerClick className="size-3.5 shrink-0 text-slate-400" />
                            ) : e.type === 'identify' ? (
                              <UserCheck className="size-3.5 shrink-0 text-slate-400" />
                            ) : (
                              <Eye className="size-3.5 shrink-0 text-slate-400" />
                            )}
                            <span className="font-mono text-[12px] text-slate-800">{e.path}</span>
                            <span className="min-w-0 flex-1 truncate text-slate-500">
                              {e.type === 'click' ? `clicked “${e.title}”` : e.title}
                            </span>
                            {e.duration_s > 0 && (
                              <span className="shrink-0 text-[11.5px] text-slate-400">{fmtDuration(e.duration_s)}</span>
                            )}
                            {e.at && (
                              <span className="shrink-0 text-[11.5px] text-slate-400">
                                {new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <p className="text-[12.5px] text-slate-500">
            An intent score of {threshold} or more counts as high intent.
          </p>
        </div>
      )}
    </Drawer>
  );
}

function fmtDuration(s: number) {
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60 ? `${s % 60}s` : ''}`.trim();
}

function hostOf(u: string) {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
}

// ---------- push to table modal ----------
function PushModal({ companyIds, onClose, onDone }: { companyIds: number[]; onClose: () => void; onDone: () => void }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const tables = useGtmTables();
  const [tableId, setTableId] = useState('');
  const [name, setName] = useState('Website visitors');
  const [minScore, setMinScore] = useState('40');

  const push = useMutation({
    mutationFn: () =>
      api.post<{ table_id: number; added: number; skipped: number }>('/api/visitors/push', {
        ...(companyIds.length ? { company_ids: companyIds } : { min_score: Number(minScore) || 0, days: 30 }),
        ...(tableId ? { table_id: Number(tableId) } : { table_name: name }),
      }),
    onSuccess: (r) => {
      toast(`${r.added} compan${r.added === 1 ? 'y' : 'ies'} added${r.skipped ? ` · ${r.skipped} already there` : ''}`);
      void qc.invalidateQueries({ queryKey: ['gtm-tables'] });
      void qc.invalidateQueries({ queryKey: ['visitors'] });
      onDone();
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Send visiting companies to a table"
      description="Each company becomes a row with its domain, visits, top pages, and a live Website visits signal — ready for enrichment and outreach."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={push.isPending} onClick={() => push.mutate()}>
            Send
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {companyIds.length ? (
          <p className="text-sm text-slate-600">
            {companyIds.length} selected compan{companyIds.length === 1 ? 'y' : 'ies'} (those with a known domain).
          </p>
        ) : (
          <Field label="Companies with a score of at least" hint="Visited in the last 30 days.">
            <Input type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(e.target.value)} />
          </Field>
        )}
        <Field label="Table">
          <Select value={tableId} onChange={(e) => setTableId(e.target.value)}>
            <option value="">New table…</option>
            {(tables.data ?? []).map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </Select>
        </Field>
        {!tableId && (
          <Field label="New table name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <p className="text-[12.5px] text-slate-500">
          Companies already in the table (same domain) are skipped. To do this automatically, set an auto-push table in Settings.
        </p>
      </div>
    </Modal>
  );
}

// ---------- people ----------
function PeoplePanel({
  search,
  days,
  siteId,
  highIntentOnly,
  threshold,
  hasActiveFilters,
  onResetFilters,
  onOpenCompany,
}: {
  search: string;
  days: string;
  siteId: string;
  highIntentOnly: boolean;
  threshold: number;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  onOpenCompany: (id: number) => void;
}) {
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const minScore = highIntentOnly ? String(threshold) : '';

  useEffect(() => {
    setPage(1);
  }, [q, days, siteId, minScore]);

  const list = useQuery({
    queryKey: ['visitors', 'people', { q, days, siteId, minScore, page }],
    queryFn: () =>
      api.get<Paginated<Person>>('/api/visitors/people', {
        search: q,
        days,
        site_id: siteId,
        min_score: minScore,
        page,
        per_page: 50,
      }),
    placeholderData: (prev) => prev,
    refetchInterval: 30_000,
  });

  const rows = list.data?.data ?? [];

  return (
    <Card padded={false}>
      {list.isLoading ? (
        <Loading label="Loading identified people…" />
      ) : list.isError ? (
        <div className="p-5">
          <Alert
            tone="red"
            title="Couldn’t load identified people"
            action={<Button size="sm" onClick={() => void list.refetch()}>Retry</Button>}
          >
            {errorMessage(list.error)}
          </Alert>
        </div>
      ) : rows.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            icon={<Search className="size-5" />}
            title="No matching people"
            description="Try a different name, email, or adjust your filters."
            action={
              <Button variant="secondary" icon={<X className="size-4" />} onClick={onResetFilters}>
                Reset filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<UserCheck className="size-5" />}
            title="No identified people yet"
            description={
              <>
                Leads are identified when they click a tracked link in your emails that points to one of your sites, or when your site calls{' '}
                <code className="rounded bg-[#f2f3f5] px-1">kinetic.identify(email)</code> (e.g. on form submit).
              </>
            }
          />
        )
      ) : (
        <div className="p-2 sm:p-3">
          <Table>
            <thead>
              <tr className="bg-[#f2f3f5] text-slate-600">
                <Th className="rounded-l-[13px] border-0 py-2.5">Person</Th>
                <Th className="border-0 py-2.5">Intent</Th>
                <Th className="hidden border-0 py-2.5 md:table-cell">Sessions</Th>
                <Th className="hidden border-0 py-2.5 lg:table-cell">Activity</Th>
                <Th className="hidden border-0 py-2.5 sm:table-cell">Source</Th>
                <Th className="border-0 py-2.5">Last visit</Th>
                <Th className="w-10 rounded-r-[13px] border-0 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const displayName = p.name ?? p.email;
                const clickable = p.company_id != null;
                return (
                  <tr
                    key={p.id}
                    className={cx(
                      'group text-[13.5px] transition-colors',
                      clickable ? 'cursor-pointer hover:bg-[#f2f3f5]/60' : 'hover:bg-[#f2f3f5]/40',
                    )}
                    onClick={() => {
                      if (p.company_id != null) onOpenCompany(p.company_id);
                    }}
                  >
                    <Td className="py-3.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={cx(
                            'flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white',
                            avatarColor(displayName),
                          )}
                        >
                          {initials(displayName)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">
                            {displayName}
                            {p.company && <span className="font-normal text-slate-500"> · {p.company}</span>}
                          </div>
                          <div className="truncate text-[12.5px] text-slate-500">
                            {p.name ? p.email : ''}
                            {p.title ? `${p.name ? ' · ' : ''}${p.title}` : ''}
                          </div>
                        </div>
                      </div>
                    </Td>
                    <Td className="py-3.5">
                      <ScoreBadge score={p.score} threshold={threshold} />
                    </Td>
                    <Td className="hidden py-3.5 font-medium text-slate-800 tabular-nums md:table-cell">
                      {fmtNumber(p.visits)}
                    </Td>
                    <Td className="hidden max-w-[320px] py-3.5 text-[13px] text-slate-600 lg:table-cell">
                      <div className="truncate" title={p.summary}>{p.summary}</div>
                    </Td>
                    <Td className="hidden py-3.5 sm:table-cell">
                      {p.source === 'email_click' ? <Badge tone="blue">Email click</Badge> : <Badge>Identify</Badge>}
                      {!p.lead_id && <span className="ml-1.5 text-[11.5px] text-slate-400">not a lead</span>}
                    </Td>
                    <Td className="whitespace-nowrap py-3.5 text-[13px] text-slate-500">
                      {fmtRelative(p.last_seen_at)}
                    </Td>
                    <Td className="py-3.5 text-right text-slate-400">
                      {clickable && (
                        <button
                          type="button"
                          aria-label={`Inspect company for ${displayName}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (p.company_id != null) onOpenCompany(p.company_id);
                          }}
                          className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <ChevronRight className="size-4" />
                        </button>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
      <Pagination meta={list.data?.meta} onPage={setPage} />
    </Card>
  );
}

// ---------- live feed ----------
function LivePanel({
  siteDomain,
  onOpenCompany,
}: {
  siteDomain: string | null;
  onOpenCompany: (id: number) => void;
}) {
  const [items, setItems] = useState<FeedItem[]>([]);
  const [paused, setPaused] = useState(false);
  const lastId = useRef(0);

  const feed = useQuery({
    queryKey: ['visitors', 'feed'],
    queryFn: () => api.get<{ data: FeedItem[] }>('/api/visitors/feed', { after_id: lastId.current, limit: 100 }),
    refetchInterval: paused ? false : 5000,
    gcTime: 0,
  });

  useEffect(() => {
    const fresh = feed.data?.data ?? [];
    if (!fresh.length) return;
    lastId.current = Math.max(lastId.current, ...fresh.map((f) => f.id));
    setItems((prev) => [...fresh.filter((f) => !prev.some((p) => p.id === f.id)), ...prev].slice(0, 300));
  }, [feed.data]);

  const visibleItems = useMemo(
    () => (siteDomain ? items.filter((e) => e.site === siteDomain) : items),
    [items, siteDomain],
  );

  return (
    <Card padded={false}>
      <div className="p-2 sm:p-3">
        <div className="flex flex-wrap items-center gap-2.5 rounded-[13px] bg-[#f2f3f5] px-4 py-2.5 text-[13px] text-slate-600">
          <span className={cx('size-2 rounded-full', paused ? 'bg-slate-400' : 'animate-pulse bg-emerald-500')} />
          <span className="font-medium text-slate-800">
            {paused ? 'Paused' : 'Live — updates every 5 seconds'}
          </span>
          {siteDomain && <Badge tone="blue">{siteDomain}</Badge>}
          <span className="flex-1" />
          <Button size="sm" variant="secondary" onClick={() => setPaused((p) => !p)}>
            {paused ? 'Resume' : 'Pause'}
          </Button>
        </div>
      </div>

      {feed.isLoading && !items.length ? (
        <Loading label="Listening for live visits…" />
      ) : feed.isError && !items.length ? (
        <div className="p-5">
          <Alert
            tone="red"
            title="Couldn’t load live feed"
            action={<Button size="sm" onClick={() => void feed.refetch()}>Retry</Button>}
          >
            {errorMessage(feed.error)}
          </Alert>
        </div>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          icon={<Radio className="size-5" />}
          title={siteDomain ? `Waiting for visitors on ${siteDomain}` : 'Waiting for visitors'}
          description="Events from your tracked sites stream in here as they happen."
        />
      ) : (
        <ul className="divide-y divide-slate-100">
          {visibleItems.map((e) => {
            const clickable = !!e.company;
            return (
              <li
                key={e.id}
                className={cx(
                  'flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13.5px] transition-colors sm:flex-nowrap sm:px-5',
                  clickable ? 'cursor-pointer hover:bg-[#f2f3f5]/60' : 'hover:bg-[#f2f3f5]/40',
                )}
                onClick={() => {
                  if (e.company) onOpenCompany(e.company.id);
                }}
              >
                {e.type === 'click' ? (
                  <MousePointerClick className="size-4 shrink-0 text-slate-400" />
                ) : e.type === 'identify' ? (
                  <UserCheck className="size-4 shrink-0 text-slate-400" />
                ) : (
                  <Eye className="size-4 shrink-0 text-slate-400" />
                )}
                <span className="w-full shrink-0 truncate sm:w-56">
                  {e.person ? <span className="font-semibold text-slate-900">{e.person.name ?? e.person.email}</span> : null}
                  {e.company ? (
                    <span className={e.person ? 'text-slate-500' : 'font-semibold text-slate-900'}>
                      {e.person ? ' · ' : ''}
                      {e.company.name || e.company.domain}
                    </span>
                  ) : (
                    !e.person && <span className="text-slate-500">{networkLabel(e.network)}</span>
                  )}
                </span>
                <span className="font-mono text-[12.5px] text-slate-800">{e.path}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-slate-500">
                  {e.type === 'click'
                    ? `clicked “${e.title}”`
                    : e.type === 'identify'
                      ? `identified as ${e.title}`
                      : e.title}
                </span>
                <span className="hidden text-[12px] text-slate-400 md:inline">{e.site}</span>
                <span className="ml-auto shrink-0 text-[12.5px] text-slate-500 sm:ml-0 sm:w-16 sm:text-right">
                  {fmtRelative(e.at)}
                </span>
                {clickable && (
                  <button
                    type="button"
                    aria-label={`Inspect ${e.company?.name || e.company?.domain || 'company'}`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      if (e.company) onOpenCompany(e.company.id);
                    }}
                    className="hidden rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:inline-flex"
                  >
                    <ChevronRight className="size-4" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function networkLabel(n: FeedItem['network']) {
  if (!n) return 'Anonymous';
  const what: Record<string, string> = {
    pending: 'Identifying…',
    isp: 'Home / ISP',
    mobile: 'Mobile network',
    hosting: 'Cloud / hosting',
    vpn: 'VPN',
    private: 'Private network',
    unknown: 'Unknown network',
    company: 'Company',
  };
  return `${what[n.status] ?? 'Anonymous'}${n.name && n.status !== 'pending' ? ` · ${n.name}` : ''}`;
}
