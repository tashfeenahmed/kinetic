import { useId, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, ChevronRight, HeartHandshake, RefreshCw, Reply, Send, Table2 } from 'lucide-react';
import { fmtNumber, fmtPct, fmtRelative } from '../../lib/format.ts';
import { Alert, Button, EmptyState, Loading, cx } from '../../components/ui.tsx';
import { formatChartDate, type ChartPoint, type HomeTable, type MetricKey, type WorkspaceStats } from './types.ts';

interface OutreachPerformanceCardProps {
  days: number;
  stats: WorkspaceStats | undefined;
  statsLoading: boolean;
  chartData: ChartPoint[] | undefined;
  chartLoading: boolean;
  chartError: string | null;
  onRetryChart: () => void;
}

const METRIC_META: { key: MetricKey; label: string; icon: typeof Send }[] = [
  { key: 'sent', label: 'Emails sent', icon: Send },
  { key: 'replied', label: 'Replies', icon: Reply },
  { key: 'interested', label: 'Interested', icon: HeartHandshake },
];

export function OutreachPerformanceCard({
  days,
  stats,
  statsLoading,
  chartData,
  chartLoading,
  chartError,
  onRetryChart,
}: OutreachPerformanceCardProps) {
  const [metric, setMetric] = useState<MetricKey>('sent');
  const gradId = useId().replace(/:/g, '');
  const activeMeta = METRIC_META.find((m) => m.key === metric) ?? METRIC_META[0]!;

  const metricValues: Record<MetricKey, { value: number; sub: string; positive?: boolean }> = {
    sent: {
      value: stats?.emails_sent ?? 0,
      sub: stats && stats.leads_contacted > 0
        ? `${fmtNumber(stats.leads_contacted)} contacted`
        : 'No sends in range',
    },
    replied: {
      value: stats?.unique_replies ?? 0,
      sub: stats && stats.leads_contacted > 0
        ? `${fmtPct(stats.reply_rate)} rate`
        : '0% rate',
      positive: (stats?.reply_rate ?? 0) > 0,
    },
    interested: {
      value: stats?.interested ?? 0,
      sub: stats && stats.leads_contacted > 0
        ? `${fmtPct(stats.interested_rate)} rate`
        : '0% rate',
      positive: (stats?.interested_rate ?? 0) > 0,
    },
  };

  return (
    <section className="min-w-0 rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Outreach performance</h2>
        <span className="inline-flex items-center rounded-full bg-[#f2f3f5] px-3 py-1 text-xs font-medium text-slate-600">
          Last {days} days
        </span>
      </div>

      <div role="tablist" aria-label="Outreach performance metrics" className="mt-4 grid grid-cols-3 gap-1 sm:gap-2">
        {METRIC_META.map((item) => {
          const Icon = item.icon;
          const selected = metric === item.key;
          const m = metricValues[item.key];
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setMetric(item.key)}
              className={cx(
                'min-w-0 rounded-[15px] px-1.5 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] sm:min-h-[82px] sm:px-3',
                selected
                  ? 'bg-[#eef1ff]'
                  : 'bg-transparent hover:bg-[#f2f3f5]/80',
              )}
            >
              <span className={cx(
                'inline-flex items-center gap-1.5 text-[11px] font-medium sm:text-[13px]',
                selected ? 'text-[#354fe7]' : 'text-slate-600',
              )}>
                <Icon className="hidden size-3.5 shrink-0 sm:block" strokeWidth={1.9} />
                {item.label}
              </span>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <strong className="max-w-full truncate text-xl leading-none font-bold tracking-[-0.03em] text-slate-900 tabular-nums sm:text-[26px]">
                  {statsLoading && !stats ? '—' : fmtNumber(m.value)}
                </strong>
                <span className={cx(
                  'text-[11px] font-medium sm:text-xs',
                  m.positive ? 'text-emerald-700' : 'text-slate-500',
                )}>
                  {statsLoading && !stats ? '' : m.sub}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div className="mt-5 h-40 w-full sm:h-[186px]" role="tabpanel" aria-label={`${activeMeta.label} over the last ${days} days`}>
        {chartError ? (
          <div className="flex h-full items-center justify-center">
            <Alert
              tone="red"
              title="Could not load chart data"
              action={
                <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={onRetryChart}>
                  Retry
                </Button>
              }
            >
              {chartError}
            </Alert>
          </div>
        ) : chartLoading && !chartData ? (
          <Loading label="Loading activity…" />
        ) : chartData && chartData.length > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ left: -18, right: 10, top: 8, bottom: 0 }}>
              <defs>
                <linearGradient id={`home-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#4f67f5" stopOpacity={0.24} />
                  <stop offset="100%" stopColor="#4f67f5" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#e5e8ef" strokeDasharray="3 4" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(d) => formatChartDate(String(d))}
                tick={{ fontSize: 11.5, fill: '#71717a' }}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
                dy={6}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11.5, fill: '#71717a' }}
                tickLine={false}
                axisLine={false}
                width={44}
              />
              <Tooltip
                labelFormatter={(d) => formatChartDate(String(d), true)}
                formatter={(val) => [fmtNumber(Number(val ?? 0)), activeMeta.label]}
                contentStyle={{
                  borderRadius: 13,
                  border: 'none',
                  backgroundColor: '#18181b',
                  color: '#ffffff',
                  fontSize: 12.5,
                  padding: '8px 12px',
                  boxShadow: '0 10px 26px rgba(15, 23, 42, 0.16)',
                }}
                labelStyle={{ color: '#a1a1aa', marginBottom: 2, fontSize: 11.5 }}
                itemStyle={{ color: '#ffffff', padding: 0, fontWeight: 600 }}
              />
              <Area
                isAnimationActive={false}
                type="monotone"
                dataKey={metric}
                name={activeMeta.label}
                stroke="#354fe7"
                strokeWidth={2.25}
                fill={`url(#home-area-${gradId})`}
                dot={false}
                activeDot={{ r: 4.5, fill: '#354fe7', stroke: '#ffffff', strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <EmptyState
            icon={<Send className="size-5" />}
            title="No outreach activity in this range"
            description="Try a wider date range or launch a campaign to see daily trends."
          />
        )}
      </div>
    </section>
  );
}

interface RecentListsCardProps {
  tables: HomeTable[];
  loading: boolean;
  isViewer: boolean;
}

const LIST_ICON_TONES = [
  'bg-emerald-50 text-emerald-700',
  'bg-[#eef1ff] text-[#354fe7]',
  'bg-amber-50 text-amber-700',
  'bg-violet-50 text-violet-700',
];

export function RecentListsCard({ tables, loading, isViewer }: RecentListsCardProps) {
  const navigate = useNavigate();

  return (
    <section className="min-w-0 rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Recent lists</h2>
        <Link
          to="/tables"
          className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2 text-[13px] font-medium text-[#354fe7] transition-colors hover:bg-[#eef1ff]"
        >
          View all
          <ArrowRight className="size-3.5" />
        </Link>
      </div>

      {loading ? (
        <Loading label="Loading lists…" />
      ) : tables.length === 0 ? (
        <EmptyState
          icon={<Table2 className="size-5" />}
          title="No prospect lists yet"
          description={isViewer ? 'Research tables created in this workspace will appear here.' : 'Start a research table or import a CSV to build your first prospect list.'}
          action={!isViewer ? (
            <Button variant="primary" size="sm" onClick={() => navigate('/tables/new')}>
              New table
            </Button>
          ) : undefined}
        />
      ) : (
        <ul className="mt-4 space-y-2">
          {tables.slice(0, 5).map((t, idx) => (
            <li key={t.id}>
              <Link
                to={`/tables/${t.id}`}
                className="group flex min-h-[56px] items-center gap-3.5 rounded-[15px] bg-[#f2f3f5]/75 px-3.5 py-2.5 transition-colors hover:bg-[#f2f3f5]"
              >
                <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-[11px]', LIST_ICON_TONES[idx % LIST_ICON_TONES.length])}>
                  <Table2 className="size-4" strokeWidth={1.85} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-slate-900">{t.name}</span>
                  <span className="block truncate text-[12.5px] text-slate-500">
                    {t.row_count > 0
                      ? `${fmtNumber(t.row_count)} ${t.row_count === 1 ? 'contact' : 'contacts'} · Updated ${fmtRelative(t.updated_at)}`
                      : !isViewer
                        ? '0 rows · Add your first row'
                        : '0 rows'}
                  </span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-600" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
