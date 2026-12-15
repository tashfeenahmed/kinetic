import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  AtSign, CheckCircle2, ChevronDown, Circle, Flame, Globe, Mail, Plus, Send, Sparkles, Table2, Upload, X,
} from 'lucide-react';
import { fmtNumber } from '../../lib/format.ts';
import { Badge, Button, cx } from '../../components/ui.tsx';
import type { HomeTable } from './types.ts';

export interface SetupCounts {
  nonEmptyTables: number;
  totalTables: number;
  leads: number;
  domains: number;
  connectedSenders: number;
  warmup: number;
  campaigns: number;
  active: number;
}

interface SetupBannerProps {
  counts: SetupCounts;
  emptyTable: HomeTable | null;
  draftCampaignId: number | null;
  noAi: boolean;
  connectAiTo: string;
  isAdmin: boolean;
  onFocusFind: () => void;
  onCreateCampaign: () => void;
  onDismiss: () => void;
}

export function SetupBanner({
  counts,
  emptyTable,
  draftCampaignId,
  noAi,
  connectAiTo,
  isAdmin,
  onFocusFind,
  onCreateCampaign,
  onDismiss,
}: SetupBannerProps) {
  const navigate = useNavigate();
  const [expanded, setExpanded] = useState(false);

  const hasUsableList = counts.nonEmptyTables > 0 || counts.leads > 0;
  const hasConnectedSender = counts.connectedSenders > 0;
  const hasCampaign = counts.campaigns > 0;
  const hasLaunchedCampaign = counts.active > 0;

  const doneCount = [hasUsableList, hasConnectedSender, hasCampaign, hasLaunchedCampaign].filter(Boolean).length;
  if (doneCount === 4) return null;

  const progress = doneCount / 4;
  const radius = 14;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  let nextSummary: string;
  let nextCtaLabel: string;
  let nextCtaIcon: typeof Mail;
  let nextAction: () => void;

  if (!hasUsableList) {
    if (emptyTable) {
      nextSummary = `“${emptyTable.name}” is empty — add your first contact or company.`;
      nextCtaLabel = 'Add first row';
      nextCtaIcon = Table2;
      nextAction = () => navigate(`/tables/${emptyTable.id}`);
    } else {
      nextSummary = 'Import leads, start a table, or find prospects with AI.';
      nextCtaLabel = 'Import leads';
      nextCtaIcon = Upload;
      nextAction = () => navigate('/leads?import=1');
    }
  } else if (!hasConnectedSender) {
    nextSummary = 'Connect a sending mailbox to launch campaigns.';
    nextCtaLabel = 'Connect mailbox';
    nextCtaIcon = Mail;
    nextAction = () => navigate('/sender-emails');
  } else if (!hasCampaign) {
    nextSummary = 'Create your first campaign and add leads.';
    nextCtaLabel = 'New campaign';
    nextCtaIcon = Plus;
    nextAction = onCreateCampaign;
  } else {
    nextSummary = draftCampaignId
      ? 'Your draft campaign is ready to review and launch.'
      : 'Review your campaign pre-flight checks and start sending.';
    nextCtaLabel = 'Review campaign';
    nextCtaIcon = Send;
    nextAction = () => navigate(draftCampaignId ? `/campaigns/${draftCampaignId}/review` : '/campaigns');
  }

  const NextIcon = nextCtaIcon;
  const chipCls = 'inline-flex min-h-[34px] items-center gap-1.5 rounded-[11px] bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100';

  return (
    <section
      aria-label="Workspace setup progress"
      className="rounded-[23px] bg-white px-5 py-4 sm:px-6"
    >
      <div className="flex flex-wrap items-center gap-3.5">
        <div className="relative flex size-9 shrink-0 items-center justify-center" aria-hidden="true">
          <svg className="size-9 -rotate-90" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r={radius} fill="none" stroke="#e6e9f2" strokeWidth="3.2" />
            <circle
              cx="18"
              cy="18"
              r={radius}
              fill="none"
              stroke="#354fe7"
              strokeWidth="3.2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <span className="absolute text-[11px] font-bold text-slate-800 tabular-nums">{doneCount}/4</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] font-semibold text-slate-900">Finish setup</div>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {doneCount} of 4 complete · {nextSummary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<NextIcon className="size-3.5" />}
            onClick={nextAction}
            className="min-h-[38px] rounded-[13px] bg-[#f2f3f5] px-3.5 font-medium text-slate-900 hover:bg-slate-200/80"
          >
            {nextCtaLabel}
          </Button>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-[13px] px-3 text-[13px] font-medium text-slate-600 transition-colors hover:bg-[#f2f3f5] hover:text-slate-900"
          >
            Steps
            <ChevronDown className={cx('size-3.5 transition-transform', expanded && 'rotate-180')} />
          </button>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss setup"
            title="Dismiss setup"
            className="inline-flex size-9 items-center justify-center rounded-[11px] text-slate-400 transition-colors hover:bg-[#f2f3f5] hover:text-slate-700"
          >
            <X className="size-4" />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-4 space-y-3 rounded-[16px] bg-[#f2f3f5] p-4">
          <div className="grid gap-2.5 lg:grid-cols-2">
            {/* Step 1 */}
            <div className="rounded-[14px] bg-white p-4">
              <div className="flex items-center gap-2">
                {hasUsableList ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
                <span className={cx('text-[13.5px] font-semibold', hasUsableList ? 'text-emerald-800' : 'text-slate-900')}>
                  1. Build a prospect list
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-slate-500">
                {hasUsableList
                  ? `${counts.nonEmptyTables > 0 ? `${counts.nonEmptyTables} ${counts.nonEmptyTables === 1 ? 'table' : 'tables'} with rows` : ''}${counts.nonEmptyTables > 0 && counts.leads > 0 ? ' · ' : ''}${counts.leads > 0 ? `${fmtNumber(counts.leads)} leads` : ''}`
                  : emptyTable
                    ? `“${emptyTable.name}” is empty. Add a contact or company to complete this step.`
                    : 'Import a CSV, build a research table, or find prospects with AI.'}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {!hasUsableList && emptyTable && (
                  <Link to={`/tables/${emptyTable.id}`} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[11px] bg-[#354fe7] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2a42cc]">
                    <Table2 className="size-3.5" /> Add first row
                  </Link>
                )}
                <Link to="/leads?import=1" className={cx(chipCls, 'bg-[#f2f3f5]')}>
                  <Upload className="size-3.5" /> Import contacts
                </Link>
                <Link to="/tables/new" className={cx(chipCls, 'bg-[#f2f3f5]')}>
                  <Table2 className="size-3.5" /> New table
                </Link>
                {noAi ? (
                  <Link to={connectAiTo} className={cx(chipCls, 'bg-[#f2f3f5]')}>
                    <Sparkles className="size-3.5" /> Connect AI
                  </Link>
                ) : (
                  <button type="button" onClick={onFocusFind} className={cx(chipCls, 'bg-[#f2f3f5]')}>
                    <Sparkles className="size-3.5" /> Find with AI
                  </button>
                )}
              </div>
            </div>

            {/* Step 2 */}
            <div className="rounded-[14px] bg-white p-4">
              <div className="flex items-center gap-2">
                {hasConnectedSender ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
                <span className={cx('text-[13.5px] font-semibold', hasConnectedSender ? 'text-emerald-800' : 'text-slate-900')}>
                  2. Connect a mailbox
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-slate-500">
                {hasConnectedSender
                  ? `${counts.connectedSenders} connected ${counts.connectedSenders === 1 ? 'mailbox' : 'mailboxes'} ready to send${counts.domains > 0 ? ` · ${counts.domains} ${counts.domains === 1 ? 'domain' : 'domains'} managed` : ''}.`
                  : 'Connect one existing mailbox to start sending. Adding a dedicated domain is optional.'}
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <Link to="/sender-emails" className={cx(chipCls, 'bg-[#f2f3f5]')}>
                  <AtSign className="size-3.5" /> Connect mailbox
                </Link>
                <Link to="/sender-emails" className={cx(chipCls, 'bg-[#f2f3f5]')}>
                  <Globe className="size-3.5" /> Manage domains
                </Link>
              </div>
            </div>

            {/* Step 3 */}
            <div className="rounded-[14px] bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {hasCampaign ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
                  <span className={cx('text-[13.5px] font-semibold', hasCampaign ? 'text-emerald-800' : 'text-slate-900')}>
                    3. Create a campaign
                  </span>
                </div>
                {!hasCampaign && (
                  <button type="button" onClick={onCreateCampaign} className="text-xs font-medium text-[#354fe7] hover:underline">
                    Create
                  </button>
                )}
              </div>
              <p className="mt-1 text-[12.5px] text-slate-500">
                {hasCampaign
                  ? `${counts.campaigns} ${counts.campaigns === 1 ? 'campaign' : 'campaigns'} created.`
                  : 'Write your sequence and add leads from a table or list.'}
              </p>
            </div>

            {/* Step 4 */}
            <Link to={draftCampaignId ? `/campaigns/${draftCampaignId}/review` : '/campaigns'} className="block rounded-[14px] bg-white p-4 transition-colors hover:bg-slate-50">
              <div className="flex items-center gap-2">
                {hasLaunchedCampaign ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
                <span className={cx('text-[13.5px] font-semibold', hasLaunchedCampaign ? 'text-emerald-800' : 'text-slate-900')}>
                  4. Launch
                </span>
              </div>
              <p className="mt-1 text-[12.5px] text-slate-500">
                {hasLaunchedCampaign
                  ? `${counts.active} launched ${counts.active === 1 ? 'campaign' : 'campaigns'}.`
                  : 'Review the pre-flight checklist and start sending.'}
              </p>
            </Link>
          </div>

          {/* Optional warmup & team note */}
          <div className="flex flex-col gap-2.5 rounded-[14px] bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Flame className={cx('size-4 shrink-0', counts.warmup >= 2 ? 'text-emerald-600' : 'text-amber-500')} />
                <span className="text-[13.5px] font-semibold text-slate-900">Email warmup</span>
                <Badge tone={counts.warmup >= 2 ? 'green' : 'gray'}>
                  {counts.warmup >= 2 ? `Active · ${counts.warmup} mailboxes` : 'Optional · 2+ mailboxes'}
                </Badge>
              </div>
              <p className="mt-0.5 text-[12.5px] text-slate-500">
                {counts.warmup >= 2
                  ? `Warmup is running across ${counts.warmup} mailboxes to build sender reputation.`
                  : counts.connectedSenders < 2
                    ? 'Warmup exchanges mail across at least 2 connected mailboxes. Not required to draft or send from one existing mailbox.'
                    : 'Recommended for new domains or fresh inboxes: enable warmup on at least 2 mailboxes.'}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {counts.connectedSenders < 2 && (
                <Link to="/sender-emails" className={cx(chipCls, 'bg-[#f2f3f5]')}>Add mailbox</Link>
              )}
              <Link to="/warmup" className={cx(chipCls, 'bg-[#f2f3f5]')}>Open warmup</Link>
            </div>
          </div>

          {isAdmin && (
            <p className="px-1 text-[12.5px] text-slate-600">
              Working with a team?{' '}
              <Link to="/settings/workspace" className="font-medium text-[#354fe7] hover:underline">
                Add teammates
              </Link>{' '}
              as admins, editors or viewers.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
