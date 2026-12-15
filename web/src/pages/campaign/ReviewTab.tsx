import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, AtSign, CalendarDays, CheckCircle2, CircleAlert, ListOrdered, Pause, Play, Rocket, ShieldCheck, Users } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtNumber, plural } from '../../lib/format.ts';
import { Alert, Badge, Button, Card, Loading, useUi } from '../../components/ui.tsx';
import type { Campaign, Step } from './types.ts';
import type { LaunchCheckData } from './LaunchVerificationModal.tsx';
import { buildReturnToUrl, describeSchedule, evaluateLaunchReadiness } from './launchChecks.ts';
import { ReadOnlyNotice, useCampaignPermissions } from './permissions.tsx';
import { useSaveSequenceDraft, sequenceDraftKey, useSequenceDraft } from './sequenceDraft.ts';

interface AttachedSender {
  id: number;
  name: string;
  email: string;
  status: string;
  daily_limit: number;
  warmup_today: number;
  campaign_capacity: number;
}

export function ReviewTab({
  campaign,
  check,
  checkLoading,
  busy,
  onLaunch,
  onPause,
  onResume,
}: {
  campaign: Campaign;
  check?: LaunchCheckData | null;
  checkLoading?: boolean;
  busy: boolean;
  onLaunch: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  const { me } = useAuth();
  const { isViewer } = useCampaignPermissions();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useUi();

  const draftKey = sequenceDraftKey(me?.id, me?.current_workspace_id ?? campaign.workspace_id, campaign.id);
  const draft = useSequenceDraft(draftKey);
  const hasUnsavedSequence = !!draft?.dirty;

  const senders = useQuery({
    queryKey: ['campaign', campaign.id, 'senders'],
    queryFn: () => api.get(`/api/campaigns/${campaign.id}/sender-emails`).then((r) => r.data as AttachedSender[]),
  });
  const allSenders = useQuery({
    queryKey: ['sender-emails', 'all'],
    queryFn: () => api.get('/api/sender-emails').then((r) => r.data as { id: number }[]),
    enabled: campaign.sender_emails_count === 0,
  });
  const seq = useQuery({
    queryKey: ['campaign', campaign.id, 'sequence'],
    queryFn: () => api.get(`/api/campaigns/${campaign.id}/sequence`).then((r) => r.data as { title: string; steps: Step[] }),
  });

  const verify = useMutation({
    mutationFn: () =>
      api.post(`/api/campaigns/${campaign.id}/leads/verify`, { mode: 'unverified' })
        .then((r) => r.data as { checked: number; verified: number; invalid: number; risky: number; unknown: number; warnings?: string[] }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['campaign', campaign.id] });
      qc.invalidateQueries({ queryKey: ['campaigns'] });
      if (d.warnings?.length) toast(d.warnings[0]!, 'error');
      const parts = [
        d.verified && `${d.verified} verified`,
        d.invalid && `${d.invalid} invalid (stopped)`,
        d.risky && `${d.risky} risky`,
        d.unknown && `${d.unknown} unconfirmed`,
      ].filter(Boolean).join(', ');
      if (d.checked && !(d.warnings?.length && d.verified === 0 && d.invalid === 0 && d.risky === 0)) {
        toast(`Checked ${d.checked}: ${parts}`, d.invalid ? 'info' : 'success');
      } else if (!d.checked && !d.warnings?.length) {
        toast('Nothing to verify', 'info');
      }
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const { save, isSaving } = useSaveSequenceDraft(draftKey, campaign.id);

  if (checkLoading && !check) return <Loading />;

  const readiness = evaluateLaunchReadiness(campaign, check);
  const lv = check?.lead_verification;
  const attached = senders.data ?? [];
  const connected = attached.filter((s) => s.status === 'Connected');
  const mailboxCapacity = connected.reduce((sum, s) => sum + s.campaign_capacity, 0);
  const dailyCapacity = connected.length ? Math.min(mailboxCapacity, campaign.max_emails_per_day) : 0;
  const savedSteps = seq.data?.steps ?? [];
  const activeSteps = savedSteps.filter((s) => s.active || s.variants.some((v) => v.active));
  const firstStep = savedSteps[0];
  const connectMailboxHref = buildReturnToUrl('/sender-emails', `/campaigns/${campaign.id}/sender-emails`);
  const noWorkspaceMailboxes = campaign.sender_emails_count === 0 && allSenders.data?.length === 0;

  return (
    <div className="space-y-5">
      {hasUnsavedSequence && (
        <Alert
          tone="yellow"
          title="Unsaved sequence draft"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/campaigns/${campaign.id}/sequence`}
                className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] font-medium text-slate-800 shadow-sm hover:bg-slate-50"
              >
                Open sequence
              </Link>
              {!isViewer && (
                <Button size="sm" variant="primary" loading={isSaving} onClick={() => void save()}>
                  Save draft
                </Button>
              )}
            </div>
          }
        >
          Your unsaved sequence edits are kept locally and are not part of the version used for sending until you save.
        </Alert>
      )}

      {/* Blocking requirements vs ready summary */}
      <Card padded>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            {readiness.ready ? (
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {campaign.status === 'draft' ? 'Ready to launch' : 'Launch checks passed'}
                  </h2>
                  <p className="mt-0.5 text-sm text-slate-600">
                    Review your audience, mailboxes, timing and sequence below before starting sends.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2.5">
                <CircleAlert className="mt-0.5 size-5 shrink-0 text-red-600" />
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900">
                    {plural(readiness.problems.length, 'blocking requirement')} left before launch
                  </h2>
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                    {readiness.problems.map((p) => (
                      <li key={p} className="flex items-start gap-2">
                        <span className="mt-2 size-1.5 shrink-0 rounded-full bg-red-500" />
                        <span>{p}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {isViewer ? (
              <ReadOnlyNotice action="launch or edit this campaign" />
            ) : campaign.status === 'draft' ? (
              readiness.ready ? (
                <Button variant="primary" icon={<Rocket className="size-4" />} loading={busy} disabled={isSaving} onClick={onLaunch}>
                  Launch campaign
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={<ArrowRight className="size-4" />}
                  onClick={() => navigate(`/campaigns/${campaign.id}/${readiness.nextAction.tab}`)}
                >
                  {readiness.nextAction.label}
                </Button>
              )
            ) : campaign.status === 'active' ? (
              <Button icon={<Pause className="size-4" />} loading={busy} onClick={onPause}>
                Pause campaign
              </Button>
            ) : campaign.status !== 'archived' ? (
              <Button variant="primary" icon={<Play className="size-4" />} loading={busy} onClick={onResume}>
                {campaign.status === 'completed' ? 'Reactivate campaign' : 'Resume campaign'}
              </Button>
            ) : null}
          </div>
        </div>
      </Card>

      {/* Audience, Sender, Timing and Sequence summary cards */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card
          title={<span className="flex items-center gap-2"><Users className="size-4 text-slate-400" />Audience</span>}
          actions={<Link to={`/campaigns/${campaign.id}/leads`} className="text-xs font-medium text-brand-600 hover:underline">Manage leads</Link>}
        >
          <dl className="space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Total leads</dt>
              <dd className="font-medium tabular-nums text-slate-900">{fmtNumber(campaign.stats.total_leads)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Ready to send</dt>
              <dd className="font-medium tabular-nums text-slate-900">{fmtNumber(lv?.total ?? (campaign.stats.not_started + campaign.stats.in_progress))}</dd>
            </div>
            {lv && lv.total > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <Badge tone="green">{fmtNumber(lv.verified)} verified</Badge>
                {lv.unverified > 0 && <Badge tone="yellow">{fmtNumber(lv.unverified)} not verified</Badge>}
                {lv.risky > 0 && <Badge tone="orange">{fmtNumber(lv.risky)} risky</Badge>}
              </div>
            )}
          </dl>
        </Card>

        <Card
          title={<span className="flex items-center gap-2"><AtSign className="size-4 text-slate-400" />Senders</span>}
          actions={<Link to={`/campaigns/${campaign.id}/sender-emails`} className="text-xs font-medium text-brand-600 hover:underline">Manage mailboxes</Link>}
        >
          {senders.isLoading ? <Loading /> : (
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Connected mailboxes</dt>
                <dd className="font-medium tabular-nums text-slate-900">
                  {fmtNumber(connected.length)} of {fmtNumber(attached.length)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Daily sending capacity</dt>
                <dd className="font-medium tabular-nums text-slate-900">
                  {dailyCapacity > 0 ? `Up to ${fmtNumber(dailyCapacity)} emails/day` : 'None yet'}
                </dd>
              </div>
              {attached.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {attached.slice(0, 4).map((s) => (
                    <Badge key={s.id} tone={s.status === 'Connected' ? 'gray' : 'red'}>{s.email}</Badge>
                  ))}
                  {attached.length > 4 && <Badge tone="gray">+{attached.length - 4} more</Badge>}
                </div>
              ) : noWorkspaceMailboxes && !isViewer ? (
                <div className="pt-1 text-xs text-slate-600">
                  No mailboxes connected yet.{' '}
                  <Link to={connectMailboxHref} className="font-medium text-brand-600 hover:underline">Connect a mailbox</Link>
                </div>
              ) : null}
            </dl>
          )}
        </Card>

        <Card
          title={<span className="flex items-center gap-2"><CalendarDays className="size-4 text-slate-400" />Timing</span>}
          actions={<Link to={`/campaigns/${campaign.id}/schedule`} className="text-xs font-medium text-brand-600 hover:underline">Edit schedule</Link>}
        >
          <dl className="space-y-2 text-sm">
            <div>
              <dt className="text-slate-500">Sending window</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{describeSchedule(campaign.schedule)}</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">Campaign daily limit</dt>
              <dd className="font-medium tabular-nums text-slate-900">{fmtNumber(campaign.max_emails_per_day)} emails/day</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-slate-500">New leads per day</dt>
              <dd className="font-medium tabular-nums text-slate-900">
                {campaign.max_new_leads_per_day > 0 ? fmtNumber(campaign.max_new_leads_per_day) : 'Unlimited'}
              </dd>
            </div>
          </dl>
        </Card>

        <Card
          title={<span className="flex items-center gap-2"><ListOrdered className="size-4 text-slate-400" />Sequence</span>}
          actions={<Link to={`/campaigns/${campaign.id}/sequence`} className="text-xs font-medium text-brand-600 hover:underline">Edit sequence</Link>}
        >
          {seq.isLoading ? <Loading /> : (
            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Saved active steps</dt>
                <dd className="font-medium tabular-nums text-slate-900">{fmtNumber(activeSteps.length)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Step 1 subject</dt>
                <dd className="max-w-56 truncate font-medium text-slate-900">
                  {firstStep?.email_subject?.trim() || <span className="italic font-normal text-slate-400">No subject</span>}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-slate-500">Format</dt>
                <dd className="font-medium text-slate-900">
                  {campaign.plain_text ? 'Plain text' : 'HTML'}
                  {!campaign.plain_text && (campaign.open_tracking || campaign.click_tracking)
                    ? ` · ${[campaign.open_tracking && 'opens', campaign.click_tracking && 'clicks'].filter(Boolean).join(' & ')} tracked`
                    : ''}
                </dd>
              </div>
            </dl>
          )}
        </Card>
      </div>

      {/* Non-blocking warnings kept strictly separate from blocking requirements */}
      {(readiness.hasVerificationWarning || readiness.otherWarnings.length > 0) && (
        <div className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Non-blocking warnings
          </div>
          {readiness.hasVerificationWarning && lv && (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-amber-900 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <div>
                  <div className="font-semibold">
                    {lv.unverified > 0
                      ? `${fmtNumber(lv.unverified)} of ${fmtNumber(lv.total)} ${lv.total === 1 ? 'lead email is' : 'lead emails are'} not verified`
                      : `${fmtNumber(lv.risky)} ${lv.risky === 1 ? 'lead email is' : 'lead emails are'} marked risky`}
                  </div>
                  <div className="mt-0.5 text-xs text-amber-800">
                    This won't block launch, but verifying emails first reduces bounces and protects mailbox health.
                  </div>
                </div>
              </div>
              {lv.unverified > 0 && !isViewer && (
                <Button size="sm" icon={<ShieldCheck className="size-3.5" />} loading={verify.isPending} onClick={() => verify.mutate()}>
                  Verify leads
                </Button>
              )}
            </div>
          )}
          {readiness.otherWarnings.length > 0 && (
            <Alert tone="yellow" title="Pre-send warnings (non-blocking)">
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {readiness.otherWarnings.map((w) => <li key={w}>{w}</li>)}
              </ul>
            </Alert>
          )}
        </div>
      )}
    </div>
  );
}
