import { Link } from 'react-router';
import { ArrowRight, ChevronRight, FileText, Plus, RefreshCw, Send } from 'lucide-react';
import { fmtNumber } from '../../lib/format.ts';
import { Alert, Button, EmptyState, Loading } from '../../components/ui.tsx';
import { CampaignStatus } from '../../components/status.tsx';
import type { Campaign } from '../campaign/types.ts';

interface RecentCampaignsCardProps {
  campaigns: Campaign[] | undefined;
  loading: boolean;
  error: string | null;
  isViewer: boolean;
  onRetry: () => void;
  onCreateCampaign: () => void;
}

export function RecentCampaignsCard({
  campaigns,
  loading,
  error,
  isViewer,
  onRetry,
  onCreateCampaign,
}: RecentCampaignsCardProps) {
  const rows = campaigns ?? [];

  return (
    <section className="min-w-0 rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Recent campaigns</h2>
        <Link
          to="/campaigns"
          className="inline-flex min-h-[36px] items-center gap-1 rounded-[10px] px-2 text-[13px] font-medium text-[#354fe7] transition-colors hover:bg-[#eef1ff]"
        >
          View all
          <ArrowRight className="size-3.5" />
        </Link>
      </div>

      {error ? (
        <div className="mt-4">
          <Alert
            tone="red"
            title="Could not load campaigns"
            action={
              <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
                Retry
              </Button>
            }
          >
            {error}
          </Alert>
        </div>
      ) : loading && !campaigns ? (
        <Loading label="Loading campaigns…" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileText className="size-5" />}
          title="No campaigns yet"
          description={isViewer ? 'Email campaigns created in this workspace will appear here.' : 'Create your first campaign, add leads from a table, and launch when ready.'}
          action={!isViewer ? (
            <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={onCreateCampaign}>
              New campaign
            </Button>
          ) : undefined}
        />
      ) : (
        <div className="mt-4">
          <div
            aria-hidden="true"
            className="grid grid-cols-[minmax(0,1fr)_auto_auto_20px] items-center gap-3 rounded-[12px] bg-[#f2f3f5] px-4 py-2.5 text-[12.5px] font-medium text-slate-500 md:grid-cols-[minmax(0,2.2fr)_minmax(96px,0.85fr)_minmax(168px,1.25fr)_minmax(64px,0.6fr)_minmax(76px,0.65fr)_20px]"
          >
            <span>Campaign</span>
            <span>Status</span>
            <span className="hidden md:block">Leads reached</span>
            <span>Replies</span>
            <span className="hidden md:block">Interested</span>
            <span />
          </div>

          <ul className="mt-1.5 space-y-0.5">
            {rows.map((c) => {
              const reached = c.stats?.total_leads_contacted ?? 0;
              const totalLeads = c.stats?.total_leads ?? 0;
              const replies = c.stats?.unique_replies_per_contact ?? 0;
              const interested = c.stats?.interested ?? 0;
              const pct = totalLeads > 0 ? Math.min(100, Math.round((reached / totalLeads) * 100)) : 0;
              const hasMetrics = reached > 0 || (c.stats?.emails_sent ?? 0) > 0;
              const href = `/campaigns/${c.id}/${c.status === 'draft' ? 'sequence' : 'stats'}`;

              return (
                <li key={c.id}>
                  <Link
                    to={href}
                    className="group grid min-h-[58px] grid-cols-[minmax(0,1fr)_auto_auto_20px] items-center gap-3 rounded-[14px] px-4 py-3 transition-colors hover:bg-[#f2f3f5]/75 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] md:grid-cols-[minmax(0,2.2fr)_minmax(96px,0.85fr)_minmax(168px,1.25fr)_minmax(64px,0.6fr)_minmax(76px,0.65fr)_20px]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="hidden size-9 shrink-0 items-center justify-center rounded-[11px] bg-[#eef1ff] text-[#354fe7] sm:flex">
                        <Send className="size-4" strokeWidth={1.85} />
                      </span>
                      <span className="truncate text-[14px] font-semibold text-slate-900">{c.name}</span>
                    </span>

                    <span>
                      <CampaignStatus status={c.status} />
                    </span>

                    <span className="hidden items-center gap-3 md:flex">
                      {totalLeads > 0 ? (
                        <>
                          <span className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-[#e6e8ef]">
                            <span
                              className="block h-full rounded-full bg-[#354fe7] transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </span>
                          <span className="whitespace-nowrap text-[13.5px] font-medium text-slate-900 tabular-nums">
                            {fmtNumber(reached)}{' '}
                            <span className="font-normal text-slate-400">/ {fmtNumber(totalLeads)}</span>
                          </span>
                        </>
                      ) : (
                        <span className="text-[13.5px] text-slate-400">—</span>
                      )}
                    </span>

                    <span className="text-[13.5px] font-medium text-slate-900 tabular-nums">
                      {hasMetrics || replies > 0 ? fmtNumber(replies) : <span className="font-normal text-slate-400">—</span>}
                    </span>

                    <span className="hidden text-[13.5px] font-medium text-slate-900 tabular-nums md:block">
                      {hasMetrics || interested > 0 ? fmtNumber(interested) : <span className="font-normal text-slate-400">—</span>}
                    </span>

                    <ChevronRight className="size-4 justify-self-end text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-600" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
