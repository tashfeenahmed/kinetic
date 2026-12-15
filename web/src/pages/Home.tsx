import { buildAiSetupUrl, useTransientDraft } from '../lib/promptDraft.ts';
import { useRef, useState, type RefObject } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  ArrowRight, ArrowUp, AtSign, Globe, Building2, CheckCircle2, ChevronRight, Circle, FileText, Flame, Inbox, Mail, Radar, Rocket,
  Sparkles, Table2, Upload, Users, Bookmark, MoreHorizontal, ListChecks, Ban, CalendarCheck, Trophy,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { avatarColor, fmtDate, fmtNumber, fmtPct, fmtRelative, initials } from '../lib/format.ts';
import { Page } from '../components/Layout.tsx';
import { Alert, Badge, Button, Card, EmptyState, IconButton, Loading, Menu, ProgressBar, Select, cx, useUi } from '../components/ui.tsx';
import { CampaignStatus, ReplyCategory } from '../components/status.tsx';
import { useGtmTables } from '../gtm/lib/queries.ts';

/**
 * Home = the whole pipeline on one page:
 * find prospects → enrich in tables → send campaigns → work replies.
 */

const SERIES = [
  { key: 'sent', label: 'Sent', color: '#3b5bfd' },
  { key: 'replied', label: 'Replies', color: '#14b8a6' },
  { key: 'interested', label: 'Interested', color: '#f59e0b' },
  { key: 'bounced', label: 'Bounced', color: '#ef4444' },
] as const;

const EXAMPLES = [
  '50 Irish POS companies and their CEOs',
  'Tech companies that raised money this week (US, UK, France)',
  'Dental clinics in Manchester with a website',
  'UK SaaS companies hiring SDRs',
  'Companies like linear.app',
  'Engineering leaders at vercel.com',
];

const TEMPLATES = [
  { id: 'company_research', icon: Building2, title: 'Research companies', desc: 'Firmographics, tech stack, open roles and an AI summary.' },
  { id: 'find_emails', icon: Mail, title: 'Find work emails', desc: 'Name + domain → verified email → LinkedIn.' },
  { id: 'signals', icon: Radar, title: 'Monitor accounts', desc: 'Hiring, news, SEC filings, tech changes — alerts on change.' },
  { id: 'people', icon: Users, title: 'Blank people list', desc: 'Name, company, domain, title, LinkedIn.' },
];

export function HomePage() {
  const { me } = useAuth();
  const location = useLocation();
  const isViewer = me?.role === 'viewer';
  const [days, setDays] = useState(30);
  const findInputRef = useRef<HTMLTextAreaElement>(null);
  const tables = useGtmTables();
  const agentConfig = useQuery({
    queryKey: ['agent-config'],
    queryFn: () => api.get('/api/agent/config').then((r) => r.data as { aiReady: boolean }),
    staleTime: 60_000,
    refetchOnMount: 'always',
  });
  const stats = useQuery({ queryKey: ['ws-stats', days], queryFn: () => api.get('/api/workspaces/v1.1/stats', { days }).then((r) => r.data) });
  const chart = useQuery({ queryKey: ['ws-chart', days], queryFn: () => api.get('/api/workspaces/v1.1/line-area-chart-stats', { days }).then((r) => r.data as any[]) });
  const replies = useQuery({ queryKey: ['dash-replies'], queryFn: () => api.get('/api/replies', { folder: 'inbox', status: 'not_automated', per_page: 5 }).then((r) => r.data as any[]) });
  const campaigns = useQuery({ queryKey: ['dash-campaigns'], queryFn: () => api.get('/api/campaigns', { status: 'active', per_page: 5 }).then((r) => r.data as any[]) });
  const allCampaigns = useQuery({ queryKey: ['dash-campaign-count'], queryFn: () => api.get('/api/campaigns', { per_page: 1 }).then((r) => r.meta.total as number) });
  const warmup = useQuery({ queryKey: ['dash-warmup'], queryFn: () => api.get('/api/warmup/sender-emails').then((r) => (r.data as any[]).filter((s) => s.warmup_enabled).length) });
  const domainCount = useQuery({ queryKey: ['domains-count'], queryFn: () => api.get('/api/domains').then((r) => (r.data as any[]).filter((d) => d.id).length) });
  const signals = useQuery({ queryKey: ['home-signals'], queryFn: () => api.get<any[]>('/api/gtm/signals', { limit: 6 }), refetchInterval: 60_000 });

  const s = stats.data;
  const tableList = tables.data ?? [];
  const nonEmptyTables = tableList.filter((t) => (t.row_count ?? 0) > 0);
  const emptyTable = tableList.find((t) => (t.row_count ?? 0) === 0) ?? null;
  const prospects = tableList.reduce((n, t) => n + (t.row_count ?? 0), 0);
  const connectAiTo = buildAiSetupUrl(location.pathname, location.search);
  const aiReady = agentConfig.data?.aiReady === true;
  const noAi = agentConfig.data != null && !agentConfig.data.aiReady;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const focusFind = () => {
    const el = findInputRef.current;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  };

  return (
    <Page>
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{greeting}{me?.name ? `, ${me.name.split(' ')[0]}` : ''}</h1>
          <p className="mt-1 text-[15px] text-slate-500">Find prospects, enrich them in tables, reach out, and work the replies — all from here.</p>
        </div>
        <Select value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="w-40">
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
      </div>

      {!isViewer && s && (
        <GetStarted
          counts={{
            nonEmptyTables: nonEmptyTables.length,
            totalTables: tableList.length,
            leads: s.total_leads ?? 0,
            domains: domainCount.data ?? 0,
            connectedSenders: s.connected_senders ?? 0,
            warmup: warmup.data ?? 0,
            campaigns: allCampaigns.data ?? 0,
            active: s.launched_campaigns ?? 0,
          }}
          emptyTable={emptyTable}
          noAi={noAi}
          connectAiTo={connectAiTo}
          onFocusFind={focusFind}
        />
      )}

      {s?.disconnected_senders > 0 && (
        <div className="mb-6">
          <Alert tone="red" title={`${s.disconnected_senders} sender ${s.disconnected_senders === 1 ? 'email is' : 'emails are'} disconnected`} action={!isViewer ? <Link to="/sender-emails"><Button size="sm">Fix now</Button></Link> : undefined}>
            Campaigns skip disconnected mailboxes until you reconnect them.
          </Alert>
        </div>
      )}

      {!isViewer && (
        <FindBox
          inputRef={findInputRef}
          aiReady={aiReady}
          noAi={noAi}
          configLoaded={agentConfig.data != null}
          connectAiTo={connectAiTo}
          hasTables={tableList.length > 0}
        />
      )}

      {/* The pipeline, left to right */}
      <h2 className="mb-3 mt-10 text-[15px] font-semibold text-slate-900">Your pipeline</h2>
      {!s ? <Loading /> : (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
          <Stage to={tableList[0] ? `/tables/${tableList[0].id}` : '/tables'} icon={Table2} label="Prospects in tables" value={prospects} hint={`${tableList.length} ${tableList.length === 1 ? 'table' : 'tables'}`} />
          <Stage to="/leads" icon={Users} label="Leads" value={s.total_leads} hint="ready for campaigns" />
          <Stage to="/campaigns" icon={Rocket} label="Contacted" value={s.leads_contacted} hint={`${fmtNumber(s.emails_sent)} sent · ${fmtPct(s.bounce_rate)} bounced`} tone={s.bounce_rate > 3 ? 'warn' : undefined} />
          <Stage to={`/inbox?status=not_automated&days=${days}`} icon={Inbox} label="Replied" value={s.unique_replies} hint={`${fmtPct(s.reply_rate)} reply rate`} />
          <Stage to={`/inbox?status=interested&days=${days}`} icon={CheckCircle2} label="Interested" value={s.interested} hint={`${fmtPct(s.interested_rate)} of contacted`} />
          <Stage to={`/pipeline?stage=meeting&days=${days}`} icon={CalendarCheck} label="Meetings" value={s.meetings} hint={`${fmtNumber(s.open_deals)} open ${s.open_deals === 1 ? 'deal' : 'deals'}`} />
          <Stage to={`/pipeline?stage=won&days=${days}`} icon={Trophy} label="Won" value={s.won} hint={s.won_value ? `${fmtNumber(s.won_value)} in value` : 'deals closed'} last />
        </div>
      )}

      <Card title="Sending activity" className="mt-6" actions={
        <div className="hidden gap-4 text-xs text-slate-500 sm:flex">
          {SERIES.map((x) => <span key={x.key} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: x.color }} />{x.label}</span>)}
        </div>
      }>
        <div className="h-64 pb-4">
          {chart.data ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart.data} margin={{ left: -20, right: 8, top: 8 }}>
                <defs>
                  {SERIES.map((x) => (
                    <linearGradient key={x.key} id={`g-${x.key}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={x.color} stopOpacity={0.16} />
                      <stop offset="100%" stopColor={x.color} stopOpacity={0} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid stroke="#f4f4f5" vertical={false} />
                <XAxis dataKey="date" tickFormatter={(d) => fmtDate(d)} tick={{ fontSize: 12, fill: '#71717a' }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#71717a' }} tickLine={false} axisLine={false} />
                <Tooltip labelFormatter={(d) => fmtDate(String(d), { weekday: 'short', month: 'short', day: 'numeric' })} contentStyle={{ borderRadius: 8, border: '1px solid #e4e4e7', fontSize: 13 }} />
                {SERIES.map((x) => <Area key={x.key} type="monotone" dataKey={x.key} name={x.label} stroke={x.color} strokeWidth={2} fill={`url(#g-${x.key})`} />)}
              </AreaChart>
            </ResponsiveContainer>
          ) : <Loading />}
        </div>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Replies to handle" description="Newest human replies across all campaigns" padded={false} actions={<Link to="/inbox" className="text-sm font-medium text-brand-600 hover:text-brand-700">Open inbox</Link>}>
          {replies.data?.length === 0 && <EmptyState icon={<Inbox className="size-5" />} title="No replies yet" description="Replies from your leads land here and in the Master Inbox." />}
          <ul className="divide-y divide-slate-100">
            {replies.data?.map((r) => (
              <li key={r.id}>
                <Link to={`/inbox?reply=${r.id}`} className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50">
                  <div className={cx('flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white', avatarColor(r.from_email))}>{initials(r.from_name || r.from_email)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={cx('truncate text-sm', r.read ? 'text-slate-700' : 'font-semibold text-slate-900')}>{r.from_name || r.from_email}</span>
                      <ReplyCategory status={r.category} />
                    </div>
                    <div className="truncate text-[13px] text-slate-500">{r.preview}</div>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">{fmtRelative(r.received_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Active campaigns" description="Sending right now" padded={false} actions={<Link to="/campaigns" className="text-sm font-medium text-brand-600 hover:text-brand-700">All campaigns</Link>}>
          {campaigns.data?.length === 0 && <EmptyState icon={<FileText className="size-5" />} title="No active campaigns" description="Send rows from a table to a campaign, then launch it." />}
          <ul className="divide-y divide-slate-100">
            {campaigns.data?.map((c) => (
              <li key={c.id}>
                <Link to={`/campaigns/${c.id}/stats`} className="block px-5 py-3 hover:bg-slate-50">
                  <div className="flex items-center justify-between gap-3">
                    <span className="truncate text-sm font-medium text-slate-900">{c.name}</span>
                    <CampaignStatus status={c.status} />
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <ProgressBar value={c.stats.progress_percentage} />
                    <span className="w-10 shrink-0 text-right text-xs text-slate-500">{Math.round(c.stats.progress_percentage)}%</span>
                  </div>
                  <div className="mt-1.5 flex gap-4 text-xs text-slate-500">
                    <span>{fmtNumber(c.stats.emails_sent)} sent</span>
                    <span>{fmtPct(c.stats.unique_replies_per_contact_percentage)} replied</span>
                    <span>{fmtNumber(c.stats.interested)} interested</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card
          title="Your tables"
          description="Prospect lists you're enriching"
          padded={false}
          actions={
            <div className="flex items-center gap-3">
              <Link to="/tables" className="text-sm font-medium text-brand-600 hover:text-brand-700">All tables</Link>
              {!isViewer && <Link to="/tables/new" className="text-sm font-medium text-slate-700 hover:text-slate-900">New table</Link>}
            </div>
          }
        >
          {tableList.length === 0 && (
            <EmptyState
              icon={<Table2 className="size-5" />}
              title="No tables yet"
              description={isViewer ? 'Research tables created in this workspace will appear here.' : 'Start a research table or import a CSV to build your first prospect list.'}
              action={!isViewer ? <Link to="/tables/new"><Button size="sm" variant="primary">Start a research table</Button></Link> : undefined}
            />
          )}
          <ul className="divide-y divide-slate-100">
            {tableList.slice(0, 6).map((t) => (
              <li key={t.id}>
                <Link to={`/tables/${t.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-slate-50">
                  <Table2 className="size-4 text-slate-400" />
                  <span className="flex-1 truncate text-sm font-medium text-slate-900">{t.name}</span>
                  <span className="text-xs text-slate-500">
                    {t.row_count > 0 ? `${fmtNumber(t.row_count)} rows · ${fmtRelative(t.updated_at)}` : !isViewer ? '0 rows · Add your first row' : '0 rows'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Latest signals" description="Changes on your accounts and outreach moments" padded={false} actions={<Link to="/signals" className="text-sm font-medium text-brand-600 hover:text-brand-700">All signals</Link>}>
          {signals.data?.length === 0 && <EmptyState icon={<Radar className="size-5" />} title="No signals yet" description="Add Signals to a company table to watch hiring, news, funding and tech changes." />}
          <ul className="divide-y divide-slate-100">
            {signals.data?.map((x, i) => (
              <li key={i}>
                <Link to={x.source === 'outreach' ? (x.replyId ? '/inbox' : x.campaignId ? `/campaigns/${x.campaignId}` : '/leads') : `/tables/${x.tableId}`} className="flex items-start gap-3 px-5 py-3 hover:bg-slate-50">
                  {x.source === 'outreach' ? <Mail className="mt-0.5 size-4 text-teal-600" /> : <Radar className="mt-0.5 size-4 text-orange-500" />}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm text-slate-900"><span className="font-medium">{String(x.row)}</span> · {x.source === 'outreach' ? x.label : x.column}</div>
                    <div className="truncate text-[13px] text-slate-500">{x.source === 'outreach' ? x.table : `${short(x.to)}`}</div>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">{fmtRelative(x.at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {!isViewer && (
        <>
          <h2 className="mb-3 mt-10 text-[15px] font-semibold text-slate-900">Start something new</h2>
          <Templates />
        </>
      )}
    </Page>
  );
}

function short(v: unknown): string {
  const h = v && typeof v === 'object' && !Array.isArray(v) && 'value' in (v as any) ? (v as any).value : v;
  if (h == null) return '';
  return Array.isArray(h) ? h.join(', ') : typeof h === 'object' ? JSON.stringify(h) : String(h);
}

function Stage({ to, icon: Icon, label, value, hint, tone, last }: { to: string; icon: typeof Users; label: string; value: number; hint: string; tone?: 'warn'; last?: boolean }) {
  return (
    <Link to={to} className="group relative rounded-2xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300 hover:shadow-sm">
      <div className="flex items-center gap-2 text-[13px] text-slate-500"><Icon className="size-4" strokeWidth={1.75} />{label}</div>
      <div className="mt-1.5 text-2xl font-semibold tracking-tight text-slate-900">{fmtNumber(value ?? 0)}</div>
      <div className={cx('mt-0.5 text-xs', tone === 'warn' ? 'text-red-600' : 'text-slate-400')}>{hint}</div>
      {!last && <ChevronRight className="absolute -right-[13px] top-1/2 z-10 hidden size-5 -translate-y-1/2 rounded-full border border-slate-200 bg-white p-0.5 text-slate-400 md:block" />}
    </Link>
  );
}

interface GetStartedCounts {
  nonEmptyTables: number;
  totalTables: number;
  leads: number;
  domains: number;
  connectedSenders: number;
  warmup: number;
  campaigns: number;
  active: number;
}

function GetStarted({
  counts,
  emptyTable,
  noAi,
  connectAiTo,
  onFocusFind,
}: {
  counts: GetStartedCounts;
  emptyTable: { id: number; name: string; row_count: number } | null;
  noAi: boolean;
  connectAiTo: string;
  onFocusFind: () => void;
}) {
  const { me } = useAuth();
  const hasUsableList = counts.nonEmptyTables > 0 || counts.leads > 0;
  const hasConnectedSender = counts.connectedSenders > 0;
  const hasCampaign = counts.campaigns > 0;
  const hasActiveCampaign = counts.active > 0;

  const doneCount = [hasUsableList, hasConnectedSender, hasCampaign, hasActiveCampaign].filter(Boolean).length;
  if (doneCount === 4) return null;

  const chipCls = 'inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-50';
  const primaryChipCls = 'inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-800';

  return (
    <Card title="Get started" description={`${doneCount} of 4 core steps done`} className="mb-6">
      <ProgressBar value={(doneCount / 4) * 100} />

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {/* Step 1: Build a prospect list */}
        <div className={cx('rounded-xl border p-4', hasUsableList ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white')}>
          <div className="flex items-center gap-2">
            {hasUsableList ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
            <span className={cx('text-sm font-medium', hasUsableList ? 'text-emerald-800' : 'text-slate-900')}>1. Build a prospect list</span>
          </div>
          {!hasUsableList && emptyTable ? (
            <p className="mt-1 text-[13px] text-amber-800">
              “{emptyTable.name}” is empty. Add a contact or company to complete this step.
            </p>
          ) : (
            <p className="mt-1 text-[13px] text-slate-500">
              {hasUsableList
                ? `${counts.nonEmptyTables > 0 ? `${counts.nonEmptyTables} ${counts.nonEmptyTables === 1 ? 'table' : 'tables'} with rows` : ''}${counts.nonEmptyTables > 0 && counts.leads > 0 ? ' · ' : ''}${counts.leads > 0 ? `${fmtNumber(counts.leads)} leads` : ''}`
                : 'Start with a CSV, build a research table, or find prospects with AI.'}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {!hasUsableList && emptyTable && (
              <Link to={`/tables/${emptyTable.id}`} className={primaryChipCls}>
                <Table2 className="size-3.5" /> Add your first row
              </Link>
            )}
            <Link to="/leads?import=1" className={chipCls}>
              <Upload className="size-3.5" /> Import contacts
            </Link>
            <Link to="/tables/new" className={chipCls}>
              <Table2 className="size-3.5" /> Start a research table
            </Link>
            {noAi ? (
              <Link to={connectAiTo} className={chipCls}>
                <Sparkles className="size-3.5" /> Connect AI
              </Link>
            ) : (
              <button type="button" onClick={onFocusFind} className={chipCls}>
                <Sparkles className="size-3.5" /> Find with AI
              </button>
            )}
            {counts.totalTables > 0 && (
              <Link to="/tables" className={chipCls}>
                Browse tables
              </Link>
            )}
          </div>
        </div>

        {/* Step 2: Connect a mailbox (existing mailbox vs optional new domain) */}
        <div className={cx('rounded-xl border p-4', hasConnectedSender ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white')}>
          <div className="flex items-center gap-2">
            {hasConnectedSender ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
            <span className={cx('text-sm font-medium', hasConnectedSender ? 'text-emerald-800' : 'text-slate-900')}>2. Connect a mailbox</span>
          </div>
          <p className="mt-1 text-[13px] text-slate-500">
            {hasConnectedSender
              ? `${counts.connectedSenders} connected ${counts.connectedSenders === 1 ? 'mailbox' : 'mailboxes'} ready to send${counts.domains > 0 ? ` · ${counts.domains} ${counts.domains === 1 ? 'domain' : 'domains'} managed` : ''}.`
              : 'Use one existing mailbox to start drafting right away. Setting up a new sending domain is optional.'}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Link to="/sender-emails" className={hasConnectedSender ? chipCls : primaryChipCls}>
              <AtSign className="size-3.5" /> Use an existing mailbox
            </Link>
            <Link to="/sender-emails" className={chipCls}>
              <Globe className="size-3.5" /> Set up a new domain <span className="text-slate-400">(optional)</span>
            </Link>
          </div>
        </div>

        {/* Step 3: Create a campaign */}
        <Link to="/campaigns" className={cx('rounded-xl border p-4 transition-colors', hasCampaign ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50')}>
          <div className="flex items-center gap-2">
            {hasCampaign ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
            <span className={cx('text-sm font-medium', hasCampaign ? 'text-emerald-800' : 'text-slate-900')}>3. Create a campaign</span>
          </div>
          <p className="mt-1 text-[13px] text-slate-500">
            {hasCampaign ? `${counts.campaigns} ${counts.campaigns === 1 ? 'campaign' : 'campaigns'} created.` : 'Write your sequence and add rows from a table or leads list. Works with a single connected mailbox.'}
          </p>
        </Link>

        {/* Step 4: Launch */}
        <Link to="/campaigns" className={cx('rounded-xl border p-4 transition-colors', hasActiveCampaign ? 'border-emerald-200 bg-emerald-50/50' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50')}>
          <div className="flex items-center gap-2">
            {hasActiveCampaign ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
            <span className={cx('text-sm font-medium', hasActiveCampaign ? 'text-emerald-800' : 'text-slate-900')}>4. Launch</span>
          </div>
          <p className="mt-1 text-[13px] text-slate-500">
            {hasActiveCampaign ? `${counts.active} active ${counts.active === 1 ? 'campaign' : 'campaigns'} sending.` : 'Review the pre-flight checklist and start sending.'}
          </p>
        </Link>
      </div>

      {/* Optional / conditional warmup guidance */}
      <div className="mt-3 flex flex-col gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Flame className={cx('size-4 shrink-0', counts.warmup >= 2 ? 'text-emerald-600' : 'text-amber-500')} />
            <span className="text-sm font-medium text-slate-800">Email warmup</span>
            <Badge tone={counts.warmup >= 2 ? 'green' : 'gray'}>{counts.warmup >= 2 ? `Active · ${counts.warmup} mailboxes` : 'Optional · requires 2+ mailboxes'}</Badge>
          </div>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {counts.warmup >= 2
              ? `Warmup is running across ${counts.warmup} mailboxes to build sender reputation.`
              : counts.connectedSenders < 2
                ? 'Warmup needs at least 2 connected mailboxes so they can exchange mail in the pool. Not required to draft or send from one existing mailbox.'
                : 'Recommended for new domains or fresh inboxes: turn on warmup on at least 2 mailboxes for 2–4 weeks.'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {counts.connectedSenders < 2 && (
            <Link to="/sender-emails" className={chipCls}>Add another mailbox</Link>
          )}
          <Link to="/warmup" className={chipCls}>Open warmup</Link>
        </div>
      </div>

      {me?.role === 'admin' && (
        <p className="mt-3 text-[13px] text-slate-500">
          Working with others? <Link to="/settings/workspace" className="font-medium text-brand-600 hover:underline">Add teammates</Link> as admins, editors or viewers.
        </p>
      )}
    </Card>
  );
}

/** "Find new prospects" is the agent's input: one open field; the agent picks sources, builds the table and enriches it. */
function FindBox({
  inputRef,
  aiReady,
  noAi,
  configLoaded,
  connectAiTo,
  hasTables,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  aiReady: boolean;
  noAi: boolean;
  configLoaded: boolean;
  connectAiTo: string;
  hasTables: boolean;
}) {
  const { me } = useAuth();
  const draftKey = me ? `${me.id}:${me.current_workspace_id}:home` : null;
  const [q, setQ, clearDraft] = useTransientDraft(draftKey);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const navigate = useNavigate();
  const qc = useQueryClient();

  async function start() {
    const text = q.trim();
    if (busy) return;
    if (!configLoaded) return;
    if (!aiReady) {
      navigate(connectAiTo);
      return;
    }
    if (!text) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api.post<{ data: { id: number } }>('/api/agent/sessions', { message: text });
      clearDraft();
      await qc.invalidateQueries({ queryKey: ['agent-sessions'] });
      navigate(`/agent/${r.data.id}`);
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div id="find" className="scroll-mt-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-[0_12px_40px_rgba(16,16,20,.08)] focus-within:border-slate-300">
        <div className="mb-2 flex items-center gap-2">
          <span className="flex-1 text-[15px] font-semibold text-slate-900">Find new prospects</span>
          <Menu trigger={(open) => <IconButton label="Saved searches" onClick={open} className="size-7"><MoreHorizontal className="size-4" /></IconButton>} items={[
            {
              label: q.trim() ? 'Save this search' : 'New saved search',
              icon: <Bookmark className="size-4" />,
              onClick: () => navigate('/settings/searches?new=1', { state: { query: q.trim() } }),
            },
            'divider',
            { label: 'Saved searches', icon: <ListChecks className="size-4" />, onClick: () => navigate('/settings/searches') },
            { label: 'Exclusions', icon: <Ban className="size-4" />, onClick: () => navigate('/settings/searches?tab=exclusions') },
          ]} />
        </div>
        <textarea
          ref={inputRef}
          rows={2}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void start();
            }
          }}
          placeholder="Companies, people, local businesses, jobs… e.g. 50 Irish POS companies and their CEOs"
          className="w-full resize-none border-0 bg-transparent p-0 text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {noAi
              ? (q.trim()
                ? 'Connect AI to run your search. Your draft will be here when you return.'
                : 'Connect OpenRouter or a local model to search with AI.')
              : 'The agent finds them, builds the table and enriches it. Enter to send, Shift+Enter for a new line.'}
          </span>
          {noAi ? (
            <Link to={connectAiTo} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-zinc-900 px-3 text-[13px] font-medium text-white hover:bg-zinc-800">
              Connect AI
            </Link>
          ) : (
            <button onClick={() => void start()} disabled={busy || !configLoaded || !q.trim()} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white hover:bg-zinc-800 disabled:opacity-40" aria-label="Find" title="Find (Enter)">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
        {noAi && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs">
            <span className="text-slate-500">Work without AI:</span>
            <Link to="/leads?import=1" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100">
              <Upload className="size-3.5" /> Import contacts
            </Link>
            <Link to="/tables/new" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100">
              <Table2 className="size-3.5" /> Start a research table
            </Link>
            {hasTables && (
              <Link to="/tables" className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100">
                Open tables
              </Link>
            )}
          </div>
        )}
        {err && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{err}</p>}
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {EXAMPLES.map((x) => (
          <button
            key={x}
            type="button"
            onClick={() => { setQ(x); inputRef.current?.focus(); }}
            className="rounded-full border border-slate-200 bg-white px-3 py-1 text-left text-[12.5px] text-slate-600 hover:border-slate-300 hover:text-slate-900"
          >
            {x}
          </button>
        ))}
      </div>
    </div>
  );
}

function Templates() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useUi();
  const [busyId, setBusyId] = useState<string | null>(null);
  async function create(id: string, title: string) {
    if (busyId) return;
    setBusyId(id);
    try {
      const t = await api.post<{ id: number }>('/api/gtm/tables', { name: title, template: id });
      await qc.invalidateQueries({ queryKey: ['gtm-tables'] });
      navigate(`/tables/${t.id}${id === 'signals' ? '?signals=1' : ''}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
      setBusyId(null);
    }
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {TEMPLATES.map((t) => (
        <button key={t.id} type="button" disabled={busyId != null} onClick={() => void create(t.id, t.title)} className="rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-slate-300 hover:shadow-sm disabled:opacity-60">
          <span className="flex size-8 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><t.icon className="size-4" /></span>
          <div className="mt-2.5 text-sm font-semibold text-slate-900">{t.title}</div>
          <div className="mt-0.5 text-[13px] text-slate-500">{t.desc}</div>
        </button>
      ))}
      <Link to="/leads?import=1" className="flex items-center justify-between rounded-2xl border border-dashed border-slate-300 p-4 text-sm font-medium text-slate-600 hover:border-slate-400 hover:text-slate-900 sm:col-span-2 lg:col-span-4">
        Already have a CSV or leads? Import contacts or open them from the Leads page <ArrowRight className="size-4" />
      </Link>
    </div>
  );
}
