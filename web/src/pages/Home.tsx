import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ListChecks, Plus, RefreshCw, Send, Table2, Upload } from 'lucide-react';
import { api, errorMessage, type Paginated } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { fmtNumber } from '../lib/format.ts';
import { buildAiSetupUrl } from '../lib/promptDraft.ts';
import { Page } from '../components/Layout.tsx';
import { Alert, Button, Select } from '../components/ui.tsx';
import { useGtmTables } from '../gtm/lib/queries.ts';
import { NewCampaignModal } from './Campaigns.tsx';
import type { Campaign } from './campaign/types.ts';
import { OutreachPerformanceCard, RecentListsCard } from './home/OutreachPerformanceCard.tsx';
import { UpNextCard } from './home/UpNextCard.tsx';
import { RecentCampaignsCard } from './home/RecentCampaignsCard.tsx';
import { SetupBanner } from './home/SetupBanner.tsx';
import { FindBox, WorkspaceInsightsCard } from './home/LowerWorkspaceSection.tsx';
import {
  formatLocalLongDate,
  formatShortValue,
  timeOfDayGreeting,
  type ChartPoint,
  type HomeRedditOverview,
  type HomeReply,
  type HomeSignal,
  type HomeVisitorCompany,
  type HomeVisitorOverview,
  type UpNextItem,
  type WorkspaceStats,
} from './home/types.ts';

const WEEK_MS = 7 * 86_400_000;

function readDismissed(workspaceId: number | undefined): boolean {
  if (!workspaceId) return false;
  try {
    return localStorage.getItem(`k:home:setup-dismissed:${workspaceId}`) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(workspaceId: number | undefined, dismissed: boolean) {
  if (!workspaceId) return;
  try {
    if (dismissed) localStorage.setItem(`k:home:setup-dismissed:${workspaceId}`, '1');
    else localStorage.removeItem(`k:home:setup-dismissed:${workspaceId}`);
  } catch {
    // Private browsing or storage disabled
  }
}

export function HomePage() {
  const { me } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const workspaceId = me?.current_workspace_id;

  const [days, setDays] = useState(30);
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [setupDismissed, setSetupDismissed] = useState(() => readDismissed(workspaceId));
  const findInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setSetupDismissed(readDismissed(workspaceId));
  }, [workspaceId]);

  const updateSetupDismissed = (next: boolean) => {
    setSetupDismissed(next);
    writeDismissed(workspaceId, next);
  };

  const tables = useGtmTables();

  const agentConfig = useQuery({
    queryKey: ['agent-config'],
    queryFn: () => api.get('/api/agent/config').then((r) => r.data as { aiReady: boolean }),
    staleTime: 60_000,
    refetchOnMount: 'always',
    enabled: !isViewer,
  });

  const stats = useQuery({
    queryKey: ['ws-stats', days],
    queryFn: () => api.get('/api/workspaces/v1.1/stats', { days }).then((r) => r.data as WorkspaceStats),
  });

  const chart = useQuery({
    queryKey: ['ws-chart', days],
    queryFn: () => api.get('/api/workspaces/v1.1/line-area-chart-stats', { days }).then((r) => r.data as ChartPoint[]),
  });

  const replies = useQuery({
    queryKey: ['dash-replies'],
    queryFn: () => api.get<{ data: HomeReply[] }>('/api/replies', { folder: 'inbox', status: 'not_automated', per_page: 6 }),
  });

  const campaigns = useQuery({
    queryKey: ['campaigns', 'home-recent'],
    queryFn: () => api.get<Paginated<Campaign>>('/api/campaigns', { per_page: 5 }),
  });

  const warmup = useQuery({
    queryKey: ['dash-warmup'],
    queryFn: () => api.get('/api/warmup/sender-emails').then((r) => (r.data as { warmup_enabled?: boolean }[]).filter((s) => s.warmup_enabled).length),
    enabled: !isViewer,
  });

  const domainCount = useQuery({
    queryKey: ['domains-count'],
    queryFn: () => api.get('/api/domains').then((r) => (r.data as { id?: number }[]).filter((d) => d.id).length),
    enabled: !isViewer,
  });

  const signals = useQuery({
    queryKey: ['home-signals'],
    queryFn: () => api.get<Paginated<HomeSignal>>('/api/gtm/signals', { page: 1, per_page: 6 }).then((res) => res.data),
    refetchInterval: 60_000,
  });

  const visitorsOverview = useQuery({
    queryKey: ['visitors', 'overview'],
    queryFn: () => api.get<HomeVisitorOverview>('/api/visitors/overview'),
    staleTime: 30_000,
    retry: false,
  });

  const visitorCompanies = useQuery({
    queryKey: ['visitors', 'home-companies'],
    queryFn: () => api.get<Paginated<HomeVisitorCompany>>('/api/visitors/companies', { per_page: 3, days: 7 }),
    enabled: (visitorsOverview.data?.sites ?? 0) > 0,
    staleTime: 30_000,
    retry: false,
  });

  const redditOverview = useQuery({
    queryKey: ['reddit', 'home-overview'],
    queryFn: () => api.get<{ data: HomeRedditOverview }>('/api/reddit/overview').then((r) => r.data),
    staleTime: 60_000,
    retry: false,
  });

  const s = stats.data;
  const tableList = tables.data ?? [];
  const nonEmptyTables = tableList.filter((t) => (t.row_count ?? 0) > 0);
  const emptyTable = tableList.find((t) => (t.row_count ?? 0) === 0) ?? null;
  const recentCampaigns = campaigns.data?.data ?? [];
  const totalCampaigns = campaigns.data?.meta?.total ?? recentCampaigns.length;
  const firstDraftCampaign = recentCampaigns.find((c) => c.status === 'draft') ?? null;

  const connectAiTo = buildAiSetupUrl(location.pathname, location.search);
  const aiReady = agentConfig.data?.aiReady === true;
  const noAi = agentConfig.data != null && !agentConfig.data.aiReady;

  const now = new Date();
  const localDate = formatLocalLongDate(now);
  const greeting = timeOfDayGreeting(now);
  const firstName = me?.name?.trim().split(/\s+/)[0] ?? '';

  const setupDoneCount = s
    ? [
        nonEmptyTables.length > 0 || (s.total_leads ?? 0) > 0,
        (s.connected_senders ?? 0) > 0,
        totalCampaigns > 0,
        (s.launched_campaigns ?? 0) > 0,
      ].filter(Boolean).length
    : 4;
  const setupNeeded = !isViewer && s != null && setupDoneCount < 4;

  const chartHasValues = (chart.data ?? []).some((p) => p.sent > 0 || p.replied > 0 || p.interested > 0);
  const hasOutreachActivity = s == null
    ? true
    : (s.emails_sent ?? 0) > 0 || (s.unique_replies ?? 0) > 0 || (s.interested ?? 0) > 0 || (s.launched_campaigns ?? 0) > 0 || chartHasValues;

  const upNextItems = useMemo<UpNextItem[]>(() => {
    const nowMs = Date.now();
    const replyList = replies.data?.data ?? [];
    const unreadReplies = replyList.filter((r) => !r.read);
    const actionableReadReplies = replyList.filter((r) => {
      if (!r.read) return false;
      const age = nowMs - Date.parse(r.received_at);
      return r.interested || r.category === 'meeting_request' || r.category === 'more_info' || (!Number.isNaN(age) && age <= WEEK_MS);
    });

    const toReplyItem = (r: HomeReply): UpNextItem => ({
      id: `reply-${r.id}`,
      kind: 'reply',
      title: r.from_name?.trim() || r.from_email,
      subtitle: r.preview?.trim() || r.subject?.trim() || 'New reply in inbox',
      at: r.received_at,
      to: `/inbox?reply=${r.id}`,
      unread: !r.read,
      avatarSeed: r.from_email,
    });

    const threshold = visitorsOverview.data?.settings?.alert_threshold ?? 60;
    const highIntentVisitors: UpNextItem[] = (visitorCompanies.data?.data ?? [])
      .filter((c) => c.score >= threshold)
      .slice(0, 2)
      .map((c) => {
        const topPage = c.top_pages?.[0]?.path;
        return {
          id: `visitor-${c.id}`,
          kind: 'visitor',
          title: c.name,
          subtitle: topPage
            ? `Visited ${topPage} · ${fmtNumber(c.visits)} ${c.visits === 1 ? 'visit' : 'visits'}`
            : `Visited ${fmtNumber(c.visits)} ${c.visits === 1 ? 'time' : 'times'} this week`,
          at: c.last_seen_at,
          to: '/visitors',
        };
      });

    const redditItems: UpNextItem[] = (redditOverview.data?.projects ?? [])
      .filter((p) => (p.counts?.new ?? 0) > 0)
      .slice(0, 2)
      .map((p) => {
        const n = p.counts?.new ?? 0;
        return {
          id: `reddit-${p.id}`,
          kind: 'reddit',
          title: p.name,
          subtitle: `${fmtNumber(n)} ${n === 1 ? 'conversation' : 'conversations'} to review`,
          at: p.last_scan_at,
          to: `/reddit/p/${p.id}/review`,
        };
      });

    const recentSignals: UpNextItem[] = (signals.data ?? [])
      .filter((x) => {
        if (x.source === 'outreach' || x.intent?.level !== 'act') return false;
        if (!x.at) return true;
        const age = nowMs - Date.parse(x.at);
        return !Number.isNaN(age) && age <= WEEK_MS;
      })
      .slice(0, 2)
      .map((x, idx) => ({
        id: `signal-${x.tableId ?? idx}-${x.at ?? idx}`,
        kind: 'signal',
        title: String(x.row || x.table || 'Account signal'),
        subtitle: x.intent?.evidence ?? formatShortValue(x.to),
        at: x.at ?? null,
        to: `/signals?row=${x.rowId}&column=${x.columnId}`,
      }));

    const out: UpNextItem[] = [];
    for (const r of unreadReplies.slice(0, 3)) out.push(toReplyItem(r));
    if (out.length < 2) {
      for (const r of actionableReadReplies.slice(0, 2 - out.length)) out.push(toReplyItem(r));
    }
    for (const v of highIntentVisitors) if (out.length < 5) out.push(v);
    for (const rd of redditItems) if (out.length < 5) out.push(rd);
    for (const r of unreadReplies.slice(3)) if (out.length < 5) out.push(toReplyItem(r));
    for (const sg of recentSignals) if (out.length < 5) out.push(sg);
    return out;
  }, [replies.data, visitorsOverview.data, visitorCompanies.data, redditOverview.data, signals.data]);

  const upNextLoading = replies.isLoading && !replies.data;

  // The box shows an input or a textarea, depending on which search is picked.
  const focusFind = () => {
    const box = document.getElementById('find');
    box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box?.querySelector<HTMLElement>('input, textarea')?.focus({ preventScroll: true });
  };

  // "Find prospects" links elsewhere in the app land here as /#find.
  const findReady = !isViewer && agentConfig.data != null && s != null;
  useEffect(() => {
    if (location.hash === '#find' && findReady) focusFind();
  }, [location.hash, location.key, findReady]);

  // With nothing in the workspace yet, finding the first prospects comes before the empty reports.
  const needsFirstList = setupNeeded && tables.data != null && nonEmptyTables.length === 0 && (s?.total_leads ?? 0) === 0;
  const findBox = !isViewer && (
    <FindBox
      inputRef={findInputRef}
      aiReady={aiReady}
      noAi={noAi}
      configLoaded={agentConfig.data != null}
      connectAiTo={connectAiTo}
    />
  );

  return (
    <Page>
      <div className="space-y-5">
        {/* Greeting header */}
        <section className="relative min-h-[132px] overflow-hidden rounded-[23px] bg-white px-5 py-4 sm:px-7 sm:py-6">
          <img
            src="/workspace-hills.svg"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute right-0 bottom-0 h-[44%] w-[58%] select-none object-fill max-sm:mask-t-from-80% sm:h-full"
          />
          <div className="relative z-10 max-w-xl break-words sm:w-1/2">
            <div className="text-[13px] font-medium text-slate-500">{localDate}</div>
            <h1 className="mt-1.5 text-[26px] font-bold leading-tight tracking-[-0.03em] text-slate-900 sm:text-[32px]">
              {greeting}{firstName ? `, ${firstName}` : ''}
            </h1>
            <p className="mt-2 text-xs text-slate-700 sm:text-sm">
              {upNextLoading
                ? 'Checking your follow-ups…'
                : upNextItems.length > 0
                  ? `${upNextItems.length} ${upNextItems.length === 1 ? 'follow-up' : 'follow-ups'} for today`
                  : 'You’re all caught up for today.'}
            </p>
          </div>
        </section>

        {/* Quick actions & date range */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="home-actions flex flex-wrap items-center gap-1.5 sm:gap-2.5">
            {!isViewer ? (
              <>
                <Button
                  variant="primary"
                  icon={<Plus className="size-4" />}
                  onClick={() => setCreatingCampaign(true)}
                  className="min-h-[40px] rounded-[13px]"
                >
                  New campaign
                </Button>
                <Button
                  variant="secondary"
                  icon={<Upload className="size-4" />}
                  onClick={() => navigate('/leads?import=1')}
                  className="min-h-[40px] rounded-[13px]"
                >
                  Import leads
                </Button>
                <Button
                  variant="secondary"
                  icon={<Table2 className="size-4" />}
                  onClick={() => navigate('/tables/new')}
                  className="min-h-[40px] rounded-[13px]"
                >
                  New table
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="secondary"
                  icon={<Send className="size-4" />}
                  onClick={() => navigate('/campaigns')}
                  className="min-h-[40px] rounded-[13px]"
                >
                  Campaigns
                </Button>
                <Button
                  variant="secondary"
                  icon={<Table2 className="size-4" />}
                  onClick={() => navigate('/tables')}
                  className="min-h-[40px] rounded-[13px]"
                >
                  Tables
                </Button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {setupNeeded && setupDismissed && (
              <Button
                variant="ghost"
                size="sm"
                icon={<ListChecks className="size-4" />}
                onClick={() => updateSetupDismissed(false)}
                className="min-h-[40px] rounded-[13px]"
              >
                Show setup
              </Button>
            )}
            {(hasOutreachActivity || days !== 30) && (
              <Select
                aria-label="Reporting period"
                value={String(days)}
                onChange={(e) => setDays(Number(e.target.value))}
                className="w-40"
              >
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </Select>
            )}
          </div>
        </div>

        {/* Compact dismissible setup row */}
        {setupNeeded && !setupDismissed && s && (
          <SetupBanner
            counts={{
              nonEmptyTables: nonEmptyTables.length,
              totalTables: tableList.length,
              leads: s.total_leads ?? 0,
              domains: domainCount.data ?? 0,
              connectedSenders: s.connected_senders ?? 0,
              warmup: warmup.data ?? 0,
              campaigns: totalCampaigns,
              active: s.launched_campaigns ?? 0,
            }}
            emptyTable={emptyTable}
            draftCampaignId={firstDraftCampaign?.id ?? null}
            isAdmin={isAdmin}
            onFocusFind={focusFind}
            onCreateCampaign={() => setCreatingCampaign(true)}
            onDismiss={() => updateSetupDismissed(true)}
          />
        )}

        {needsFirstList && findBox}

        {/* Critical mailbox alert */}
        {s && s.disconnected_senders > 0 && (
          <Alert
            tone="red"
            title={`${s.disconnected_senders} sender ${s.disconnected_senders === 1 ? 'email is' : 'emails are'} disconnected`}
            action={!isViewer ? (
              <Button size="sm" onClick={() => navigate('/sender-emails')}>
                Fix now
              </Button>
            ) : undefined}
          >
            Campaigns skip disconnected mailboxes until you reconnect them.
          </Alert>
        )}

        {/* Workspace stats fetch error */}
        {stats.isError && (
          <Alert
            tone="red"
            title="Could not load workspace stats"
            action={
              <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={() => void stats.refetch()}>
                Retry
              </Button>
            }
          >
            {errorMessage(stats.error)}
          </Alert>
        )}

        {/* Primary 2-column grid: Outreach performance (or Recent lists) + Up next */}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          {hasOutreachActivity ? (
            <OutreachPerformanceCard
              days={days}
              stats={s}
              statsLoading={stats.isLoading}
              chartData={chart.data}
              chartLoading={chart.isLoading}
              chartError={chart.isError ? errorMessage(chart.error) : null}
              onRetryChart={() => void chart.refetch()}
            />
          ) : (
            <RecentListsCard
              tables={tableList}
              loading={tables.isLoading}
              isViewer={isViewer}
            />
          )}

          <UpNextCard
            items={upNextItems}
            loading={upNextLoading}
            error={replies.isError ? errorMessage(replies.error) : null}
            onRetry={() => void replies.refetch()}
          />
        </div>

        {/* Recent campaigns */}
        <RecentCampaignsCard
          campaigns={campaigns.data?.data}
          loading={campaigns.isLoading}
          error={campaigns.isError ? errorMessage(campaigns.error) : null}
          isViewer={isViewer}
          onRetry={() => void campaigns.refetch()}
          onCreateCampaign={() => setCreatingCampaign(true)}
        />

        {/* Lower ancillary workflows: prospect finder + Workspace insights/imports */}
        {!needsFirstList && findBox}

        <WorkspaceInsightsCard
          days={days}
          stats={s}
          statsLoading={stats.isLoading}
          tables={tableList}
          tablesLoading={tables.isLoading}
          signals={signals.data}
          signalsLoading={signals.isLoading}
          signalsError={signals.isError ? errorMessage(signals.error) : null}
          isViewer={isViewer}
        />
      </div>

      {!isViewer && (
        <NewCampaignModal open={creatingCampaign} onClose={() => setCreatingCampaign(false)} />
      )}
    </Page>
  );
}
