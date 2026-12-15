import { useState, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, ArrowUp, Ban, Bookmark, Building2, CalendarCheck, CheckCircle2, ChevronRight, Inbox,
  ListChecks, Mail, MoreHorizontal, Radar, Rocket, Table2, Trophy, Upload, Users,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtNumber, fmtPct, fmtRelative } from '../../lib/format.ts';
import { useTransientDraft } from '../../lib/promptDraft.ts';
import { Alert, Button, EmptyState, IconButton, Loading, Menu, Tabs, cx, useUi } from '../../components/ui.tsx';
import { formatShortValue, type HomeSignal, type HomeTable, type WorkspaceStats } from './types.ts';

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

interface FindBoxProps {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  aiReady: boolean;
  noAi: boolean;
  configLoaded: boolean;
  connectAiTo: string;
  hasTables: boolean;
}

export function FindBox({
  inputRef,
  aiReady,
  noAi,
  configLoaded,
  connectAiTo,
  hasTables,
}: FindBoxProps) {
  const { me } = useAuth();
  const draftKey = me ? `${me.id}:${me.current_workspace_id}:home` : null;
  const [q, setQ, clearDraft] = useTransientDraft(draftKey);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const navigate = useNavigate();
  const qc = useQueryClient();

  async function start() {
    const text = q.trim();
    if (busy || !configLoaded) return;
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
    <section id="find" className="scroll-mt-6 rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Find new prospects</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">
            Describe who you want to reach — the agent picks sources, builds a table and enriches it.
          </p>
        </div>
        <Menu
          trigger={(open) => (
            <IconButton label="Saved searches" onClick={open} className="size-9 rounded-[11px] hover:bg-[#f2f3f5]">
              <MoreHorizontal className="size-4" />
            </IconButton>
          )}
          items={[
            {
              label: q.trim() ? 'Save this search' : 'New saved search',
              icon: <Bookmark className="size-4" />,
              onClick: () => navigate('/settings/searches?new=1', { state: { query: q.trim() } }),
            },
            'divider',
            { label: 'Saved searches', icon: <ListChecks className="size-4" />, onClick: () => navigate('/settings/searches') },
            { label: 'Exclusions', icon: <Ban className="size-4" />, onClick: () => navigate('/settings/searches?tab=exclusions') },
          ]}
        />
      </div>

      <div className="mt-3.5 rounded-[16px] bg-[#f2f3f5] p-3.5 transition-shadow focus-within:ring-2 focus-within:ring-[#354fe7]/25 sm:p-4">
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
          className="w-full resize-none border-0 bg-transparent p-0 text-[14.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {noAi
              ? (q.trim()
                ? 'Connect AI to run your search. Your draft will stay here when you return.'
                : 'Connect OpenRouter or a local model to search with AI.')
              : 'Enter to start, Shift+Enter for a new line.'}
          </span>
          {noAi ? (
            <Button variant="primary" size="sm" onClick={() => navigate(connectAiTo)}>
              Connect AI
            </Button>
          ) : (
            <button
              type="button"
              onClick={() => void start()}
              disabled={busy || !configLoaded || !q.trim()}
              aria-label="Start AI search"
              title="Start AI search (Enter)"
              className="inline-flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-[#354fe7] text-white transition-colors hover:bg-[#2a42cc] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>

        {noAi && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 text-xs">
            <span className="text-slate-500">Work without AI:</span>
            <Link to="/leads?import=1" className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[10px] bg-white px-2.5 py-1 font-medium text-slate-700 transition-colors hover:bg-slate-50">
              <Upload className="size-3.5" /> Import contacts
            </Link>
            <Link to="/tables/new" className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[10px] bg-white px-2.5 py-1 font-medium text-slate-700 transition-colors hover:bg-slate-50">
              <Table2 className="size-3.5" /> Start a research table
            </Link>
            {hasTables && (
              <Link to="/tables" className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[10px] bg-white px-2.5 py-1 font-medium text-slate-700 transition-colors hover:bg-slate-50">
                Open tables
              </Link>
            )}
          </div>
        )}
      </div>

      {err && (
        <div className="mt-3">
          <Alert tone="yellow">{err}</Alert>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {EXAMPLES.map((x) => (
          <button
            key={x}
            type="button"
            onClick={() => { setQ(x); inputRef.current?.focus(); }}
            className="min-h-[32px] rounded-full bg-[#f2f3f5] px-3 py-1 text-left text-[12.5px] text-slate-600 transition-colors hover:bg-slate-200/75 hover:text-slate-900"
          >
            {x}
          </button>
        ))}
      </div>
    </section>
  );
}

interface WorkspaceInsightsCardProps {
  days: number;
  stats: WorkspaceStats | undefined;
  statsLoading: boolean;
  tables: HomeTable[];
  tablesLoading: boolean;
  signals: HomeSignal[] | undefined;
  signalsLoading: boolean;
  signalsError: string | null;
  isViewer: boolean;
}

type InsightsTab = 'pipeline' | 'tables' | 'signals' | 'templates';

export function WorkspaceInsightsCard({
  days,
  stats,
  statsLoading,
  tables,
  tablesLoading,
  signals,
  signalsLoading,
  signalsError,
  isViewer,
}: WorkspaceInsightsCardProps) {
  const [tab, setTab] = useState<InsightsTab>('pipeline');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useUi();
  const [busyTemplateId, setBusyTemplateId] = useState<string | null>(null);

  const prospects = tables.reduce((sum, t) => sum + (t.row_count ?? 0), 0);

  async function createFromTemplate(id: string, title: string) {
    if (busyTemplateId || isViewer) return;
    setBusyTemplateId(id);
    try {
      const t = await api.post<{ id: number }>('/api/gtm/tables', { name: title, template: id });
      await qc.invalidateQueries({ queryKey: ['gtm-tables'] });
      navigate(`/tables/${t.id}${id === 'signals' ? '?signals=1' : ''}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
      setBusyTemplateId(null);
    }
  }

  const tabItems = [
    { id: 'pipeline', label: 'Pipeline' },
    { id: 'tables', label: 'Tables', count: tables.length },
    { id: 'signals', label: 'Signals', count: signals?.length },
    ...(!isViewer ? [{ id: 'templates', label: 'Templates & import' }] : []),
  ];

  const activeTab: InsightsTab = isViewer && tab === 'templates' ? 'pipeline' : tab;

  return (
    <section className="rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Workspace overview</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">
            Pipeline stages, prospect tables, account signals{!isViewer ? ' and starter templates' : ''}.
          </p>
        </div>
        <Tabs
          items={tabItems}
          value={activeTab}
          onChange={(id) => setTab(id as InsightsTab)}
        />
      </div>

      <div className="mt-4">
        {activeTab === 'pipeline' && (
          statsLoading && !stats ? (
            <Loading label="Loading pipeline…" />
          ) : stats ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
              <PipelineStage
                to={tables[0] ? `/tables/${tables[0].id}` : '/tables'}
                icon={Table2}
                label="Prospects"
                value={prospects}
                hint={`${tables.length} ${tables.length === 1 ? 'table' : 'tables'}`}
              />
              <PipelineStage
                to="/leads"
                icon={Users}
                label="Leads"
                value={stats.total_leads}
                hint="ready for campaigns"
              />
              <PipelineStage
                to="/campaigns"
                icon={Rocket}
                label="Contacted"
                value={stats.leads_contacted}
                hint={`${fmtNumber(stats.emails_sent)} sent · ${fmtPct(stats.bounce_rate)} bounced`}
                warn={stats.bounce_rate > 3}
              />
              <PipelineStage
                to={`/inbox?status=not_automated&days=${days}`}
                icon={Inbox}
                label="Replied"
                value={stats.unique_replies}
                hint={`${fmtPct(stats.reply_rate)} reply rate`}
              />
              <PipelineStage
                to={`/inbox?status=interested&days=${days}`}
                icon={CheckCircle2}
                label="Interested"
                value={stats.interested}
                hint={`${fmtPct(stats.interested_rate)} of contacted`}
              />
              <PipelineStage
                to={`/pipeline?stage=meeting&days=${days}`}
                icon={CalendarCheck}
                label="Meetings"
                value={stats.meetings}
                hint={`${fmtNumber(stats.open_deals)} open ${stats.open_deals === 1 ? 'deal' : 'deals'}`}
              />
              <PipelineStage
                to={`/pipeline?stage=won&days=${days}`}
                icon={Trophy}
                label="Won"
                value={stats.won}
                hint={stats.won_value ? `${fmtNumber(stats.won_value)} in value` : 'deals closed'}
              />
            </div>
          ) : (
            <EmptyState
              icon={<Rocket className="size-5" />}
              title="Pipeline stats unavailable"
              description="Workspace metrics will appear here once loaded."
            />
          )
        )}

        {activeTab === 'tables' && (
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] text-slate-500">Prospect lists you are building and enriching</span>
              <div className="flex items-center gap-2">
                <Link to="/tables" className="text-[13px] font-medium text-[#354fe7] hover:underline">All tables</Link>
                {!isViewer && (
                  <Button size="sm" variant="secondary" onClick={() => navigate('/tables/new')}>
                    New table
                  </Button>
                )}
              </div>
            </div>
            {tablesLoading ? (
              <Loading label="Loading tables…" />
            ) : tables.length === 0 ? (
              <EmptyState
                icon={<Table2 className="size-5" />}
                title="No tables yet"
                description={isViewer ? 'Research tables created in this workspace will appear here.' : 'Start a research table or import a CSV to build your first prospect list.'}
                action={!isViewer ? <Button size="sm" variant="primary" onClick={() => navigate('/tables/new')}>Start a research table</Button> : undefined}
              />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {tables.slice(0, 6).map((t) => (
                  <li key={t.id}>
                    <Link
                      to={`/tables/${t.id}`}
                      className="flex min-h-[54px] items-center gap-3 rounded-[14px] bg-[#f2f3f5]/80 px-4 py-3 transition-colors hover:bg-[#f2f3f5]"
                    >
                      <Table2 className="size-4 shrink-0 text-slate-500" />
                      <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-slate-900">{t.name}</span>
                      <span className="shrink-0 text-xs text-slate-500">
                        {t.row_count > 0 ? `${fmtNumber(t.row_count)} rows · ${fmtRelative(t.updated_at)}` : !isViewer ? '0 rows · Add row' : '0 rows'}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-slate-400" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === 'signals' && (
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-[13px] text-slate-500">Recent changes on monitored accounts and outreach moments</span>
              <Link to="/signals" className="text-[13px] font-medium text-[#354fe7] hover:underline">All signals</Link>
            </div>
            {signalsError ? (
              <Alert tone="red" title="Could not load signals">{signalsError}</Alert>
            ) : signalsLoading && !signals ? (
              <Loading label="Loading signals…" />
            ) : !signals || signals.length === 0 ? (
              <EmptyState
                icon={<Radar className="size-5" />}
                title="No signals yet"
                description="Add Signals to a company table to watch hiring, news, funding and tech changes."
              />
            ) : (
              <ul className="grid gap-2 sm:grid-cols-2">
                {signals.slice(0, 6).map((x, i) => {
                  const to = x.source === 'outreach'
                    ? (x.replyId ? `/inbox?reply=${x.replyId}` : x.campaignId ? `/campaigns/${x.campaignId}` : '/leads')
                    : (x.rowId && x.columnId ? `/signals?row=${x.rowId}&column=${x.columnId}` : '/signals');
                  return (
                    <li key={i}>
                      <Link
                        to={to}
                        className="flex min-h-[58px] items-start gap-3 rounded-[14px] bg-[#f2f3f5]/80 px-4 py-3 transition-colors hover:bg-[#f2f3f5]"
                      >
                        {x.source === 'outreach'
                          ? <Mail className="mt-0.5 size-4 shrink-0 text-teal-600" />
                          : <Radar className="mt-0.5 size-4 shrink-0 text-amber-600" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] text-slate-900">
                            <span className="font-semibold">{String(x.row ?? '')}</span> · {x.source === 'outreach' ? x.label : x.column}
                          </span>
                          <span className="mt-0.5 block truncate text-[12.5px] text-slate-500">
                            {x.source === 'outreach' ? x.table : x.intent?.evidence ?? formatShortValue(x.to)}
                          </span>
                        </span>
                        {x.at && <span className="shrink-0 text-xs text-slate-400">{fmtRelative(x.at)}</span>}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {activeTab === 'templates' && !isViewer && (
          <div className="space-y-3">
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              {TEMPLATES.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={busyTemplateId != null}
                    onClick={() => void createFromTemplate(t.id, t.title)}
                    className="rounded-[15px] bg-[#f2f3f5]/80 p-4 text-left transition-colors hover:bg-[#f2f3f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] disabled:opacity-60"
                  >
                    <span className="flex size-9 items-center justify-center rounded-[11px] bg-white text-slate-700">
                      <Icon className="size-4" />
                    </span>
                    <div className="mt-3 text-[14px] font-semibold text-slate-900">{t.title}</div>
                    <div className="mt-0.5 text-[12.5px] leading-snug text-slate-500">{t.desc}</div>
                  </button>
                );
              })}
            </div>
            <Link
              to="/leads?import=1"
              className="flex min-h-[52px] items-center justify-between gap-3 rounded-[15px] bg-[#f2f3f5]/70 px-4 py-3 text-[13.5px] font-medium text-slate-700 transition-colors hover:bg-[#f2f3f5] hover:text-slate-900"
            >
              <span className="flex items-center gap-2.5">
                <Upload className="size-4 shrink-0 text-[#354fe7]" />
                Already have a CSV or leads? Import contacts or manage them in Leads
              </span>
              <ArrowRight className="size-4 shrink-0 text-slate-400" />
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}

function PipelineStage({
  to,
  icon: Icon,
  label,
  value,
  hint,
  warn,
}: {
  to: string;
  icon: typeof Users;
  label: string;
  value: number;
  hint: string;
  warn?: boolean;
}) {
  return (
    <Link
      to={to}
      className="group rounded-[15px] bg-[#f2f3f5]/80 p-3.5 transition-colors hover:bg-[#f2f3f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
    >
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500">
        <Icon className="size-3.5 shrink-0" strokeWidth={1.85} />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1.5 text-[22px] font-bold tracking-[-0.025em] text-slate-900 tabular-nums">
        {fmtNumber(value ?? 0)}
      </div>
      <div className={cx('mt-0.5 truncate text-[11.5px]', warn ? 'font-medium text-red-600' : 'text-slate-500')}>
        {hint}
      </div>
    </Link>
  );
}
