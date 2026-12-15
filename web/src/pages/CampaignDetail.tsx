import { useEffect, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Archive, ArrowRight, AtSign, BarChart3, CalendarDays, ChevronDown, Circle, CircleCheck, ClipboardCheck,
  Copy, Inbox, ListOrdered, MessageSquare, Pause, Pencil, Play, Save, Settings, ShieldCheck, Trash2, Users,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { fmtDateTime, fmtNumber } from '../lib/format.ts';
import { Alert, Button, EmptyState, Field, Input, Loading, Menu, Modal, Tabs, cx, useUi } from '../components/ui.tsx';
import { CampaignStatus } from '../components/status.tsx';
import { Page, PageHeader } from '../components/Layout.tsx';
import { useCampaignActions } from './Campaigns.tsx';
import type { Campaign } from './campaign/types.ts';
import { LaunchVerificationModal, type LaunchCheckData, type LeadVerificationSummary } from './campaign/LaunchVerificationModal.tsx';
import { LeadsTab } from './campaign/LeadsTab.tsx';
import { SequenceTab } from './campaign/SequenceTab.tsx';
import { ScheduleTab } from './campaign/ScheduleTab.tsx';
import { SettingsTab } from './campaign/SettingsTab.tsx';
import { StatsTab } from './campaign/StatsTab.tsx';
import { RepliesTab } from './campaign/RepliesTab.tsx';
import { SendersTab } from './campaign/SendersTab.tsx';
import { PlacementTab } from './campaign/PlacementTab.tsx';
import { ReviewTab } from './campaign/ReviewTab.tsx';
import { evaluateLaunchReadiness, type LaunchReadiness } from './campaign/launchChecks.ts';
import { ReadOnlyNotice, useCampaignPermissions } from './campaign/permissions.tsx';
import {
  clearSequenceDraft, useSaveSequenceDraft, hasDirtySequenceDraft, sequenceDraftKey, useSequenceDraft,
} from './campaign/sequenceDraft.ts';

const TABS = [
  { id: 'sequence', label: 'Sequence', icon: <ListOrdered className="size-4" />, subtitle: 'Write the emails each lead receives, step by step' },
  { id: 'sender-emails', label: 'Mailboxes', icon: <AtSign className="size-4" />, subtitle: 'Mailboxes this campaign sends from' },
  { id: 'leads', label: 'Leads', icon: <Users className="size-4" />, subtitle: 'Manage your campaign contacts' },
  { id: 'schedule', label: 'Schedule', icon: <CalendarDays className="size-4" />, subtitle: 'Choose the days and hours emails go out' },
  { id: 'review', label: 'Review', icon: <ClipboardCheck className="size-4" />, subtitle: 'Review audience, senders and timing before launching' },
  { id: 'stats', label: 'Stats', icon: <BarChart3 className="size-4" />, subtitle: 'How this campaign is performing' },
  { id: 'replies', label: 'Replies', icon: <MessageSquare className="size-4" />, subtitle: 'Replies received from leads in this campaign' },
  { id: 'settings', label: 'Settings', icon: <Settings className="size-4" />, subtitle: 'Sending limits, tracking and behaviour' },
  { id: 'placement', label: 'Inbox Placement Tests', icon: <Inbox className="size-4" />, subtitle: 'Check whether your emails land in the inbox or spam' },
] as const;

type TabId = (typeof TABS)[number]['id'];

function isCampaignPath(pathname: string, campaignId: number): boolean {
  return pathname === `/campaigns/${campaignId}` || pathname.startsWith(`/campaigns/${campaignId}/`);
}

function LaunchChecklist({
  campaign,
  activeTab,
  check,
  readiness,
  extraProblems,
  isViewer,
}: {
  campaign: Campaign;
  activeTab: TabId;
  check?: LaunchCheckData | null;
  readiness: LaunchReadiness;
  extraProblems: string[];
  isViewer: boolean;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();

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

  if (!check) return null;

  const lv = check.lead_verification;
  const mergedBlockers = [...new Set([...readiness.problems, ...extraProblems])];
  const showWarnings = readiness.hasVerificationWarning || readiness.otherWarnings.length > 0;

  return (
    <div className="mb-6 space-y-3">
      <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-semibold text-slate-900">
              {readiness.ready && mergedBlockers.length === 0 ? 'Ready to review and launch' : 'Setup checklist'}
            </div>
            {!readiness.ready && readiness.nextAction.reason && (
              <span className="text-xs text-slate-500">Next: {readiness.nextAction.label}</span>
            )}
          </div>
          <ol className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {readiness.items.map((it, idx) => {
              const current = activeTab === it.id;
              return (
                <li key={it.id}>
                  <Link
                    to={`/campaigns/${campaign.id}/${it.id}`}
                    className={cx(
                      'inline-flex items-center gap-1.5 text-sm transition-colors hover:text-brand-600',
                      current ? 'font-semibold text-slate-900' : 'text-slate-700',
                    )}
                  >
                    {it.done
                      ? <CircleCheck className="size-4 shrink-0 text-emerald-600" />
                      : <Circle className={cx('size-4 shrink-0', current ? 'text-brand-600' : 'text-slate-400')} />}
                    <span className={it.done && it.id !== 'review' ? 'text-slate-500 line-through' : ''}>
                      {idx + 1}. {it.label}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
          {mergedBlockers.length > 0 && (
            <div className="border-t border-slate-200/80 pt-2.5 text-xs text-slate-600">
              <ul className="space-y-1">
                {mergedBlockers.map((p) => (
                  <li key={p} className="flex items-start gap-2">
                    <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-red-500" />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
              {readiness.settingsProblems.length > 0 && (
                <div className="mt-1.5">
                  <Link to={`/campaigns/${campaign.id}/settings`} className="font-medium text-brand-600 hover:underline">
                    Open Settings to fix tracking
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showWarnings && (
        <div className="space-y-2.5">
          {readiness.hasVerificationWarning && lv && (
            <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-amber-900 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <div className="flex items-start gap-2.5 text-sm">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <div>
                  <div className="font-semibold">
                    {lv.unverified > 0
                      ? `${fmtNumber(lv.unverified)} of ${fmtNumber(lv.total)} ${lv.total === 1 ? 'lead email is' : 'lead emails are'} not verified`
                      : `${fmtNumber(lv.risky)} ${lv.risky === 1 ? 'lead email is' : 'lead emails are'} marked risky`}
                  </div>
                  <div className="mt-0.5 text-xs text-amber-800">
                    Non-blocking warning — sending to unverified emails causes bounces and can hurt your mailbox health and domain deliverability.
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

function RenameModal({ campaign, open, onClose }: { campaign: Campaign; open: boolean; onClose: () => void }) {
  const [name, setName] = useState(campaign.name);
  const { isViewer } = useCampaignPermissions();
  const qc = useQueryClient();
  const { toast } = useUi();
  const save = useMutation({
    mutationFn: () => api.patch(`/api/campaigns/${campaign.id}/update`, { name: name.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['campaign', campaign.id] }); qc.invalidateQueries({ queryKey: ['campaigns'] }); toast('Campaign renamed'); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (isViewer) return null;
  return (
    <Modal open={open} onClose={onClose} title="Rename campaign" size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && save.mutate()} /></Field>
    </Modal>
  );
}

export function CampaignDetailPage() {
  const params = useParams();
  const id = Number(params.id);
  const navigate = useNavigate();
  const { me } = useAuth();
  const { isViewer } = useCampaignPermissions();
  const actions = useCampaignActions();
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launchProblems, setLaunchProblems] = useState<string[]>([]);
  const [verifyPrompt, setVerifyPrompt] = useState<{ mode: 'launch' | 'resume'; counts: LeadVerificationSummary } | null>(null);
  const [pendingLaunchDraft, setPendingLaunchDraft] = useState<'launch' | 'resume' | null>(null);
  const [draftSaveError, setDraftSaveError] = useState('');
  const qc = useQueryClient();
  const { toast } = useUi();

  const q = useQuery({
    queryKey: ['campaign', id],
    queryFn: () => api.get(`/api/campaigns/${id}`).then((r) => r.data as Campaign),
    refetchInterval: 30_000,
  });

  const check = useQuery({
    queryKey: ['campaign', id, 'launch-check'],
    queryFn: () => api.get(`/api/campaigns/${id}/launch-check`).then((r) => r.data as LaunchCheckData),
    enabled: !!q.data,
  });

  const draftKey = sequenceDraftKey(me?.id, me?.current_workspace_id ?? q.data?.workspace_id, id);
  const draft = useSequenceDraft(draftKey);
  const { isSaving: savingDraft, save: saveDraft } = useSaveSequenceDraft(draftKey, id);
  const hasDraft = !isViewer && !!draft?.dirty;
  const blocker = useBlocker(({ nextLocation }) =>
    !isViewer && hasDirtySequenceDraft(draftKey) && !isCampaignPath(nextLocation.pathname, id)
  );
  const pendingLeave = blocker.state === 'blocked' ? blocker : null;

  // Resume a blocked transition exactly once, after a save or explicit discard clears the draft.
  useEffect(() => {
    if (!hasDraft && !savingDraft && blocker.state === 'blocked') blocker.proceed();
  }, [blocker, hasDraft, savingDraft]);

  // Warn on browser reload/close across all tabs of this campaign when sequence has unsaved edits.
  useEffect(() => {
    if (!hasDraft) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [hasDraft]);

  if (q.isLoading) return <Page><Loading /></Page>;
  if (!q.data) {
    return (
      <Page>
        <EmptyState title="Campaign not found" description="It may have been deleted." action={<Button onClick={() => navigate('/campaigns')}>Back to campaigns</Button>} />
      </Page>
    );
  }
  const c = q.data;
  const defaultTab: TabId = c.status === 'draft' ? 'sequence' : 'leads';
  const tab = (TABS.find((t) => t.id === params.tab)?.id ?? defaultTab) as TabId;
  const current = TABS.find((t) => t.id === tab)!;
  const readiness = evaluateLaunchReadiness(c, check.data);

  const executeLaunchOrResume = async (mode: 'launch' | 'resume') => {
    if (isViewer) return;
    if (mode === 'launch') {
      try {
        await api.post(`/api/campaigns/${c.id}/launch`);
        toast('Campaign launched — sending starts in the next window');
        setLaunchProblems([]);
        qc.invalidateQueries({ queryKey: ['campaign', c.id] });
        qc.invalidateQueries({ queryKey: ['campaigns'] });
      } catch (e: any) {
        setLaunchProblems(e?.problems?.length ? e.problems : [errorMessage(e)]);
        qc.invalidateQueries({ queryKey: ['campaign', c.id, 'launch-check'] });
      }
    } else {
      await actions.resume(c);
    }
  };

  const runLaunchOrResumeCheck = async (mode: 'launch' | 'resume') => {
    if (isViewer) return;
    setBusy(true);
    setLaunchProblems([]);
    try {
      const fresh = await api.get(`/api/campaigns/${c.id}/launch-check`).then((r) => r.data as LaunchCheckData);
      qc.setQueryData(['campaign', c.id, 'launch-check'], fresh);
      const freshReadiness = evaluateLaunchReadiness(c, fresh);
      if (mode === 'launch' && freshReadiness.problems.length > 0) {
        setLaunchProblems(freshReadiness.problems);
        return;
      }
      const lv = fresh.lead_verification;
      if (lv && (lv.unverified > 0 || lv.risky > 0)) {
        setVerifyPrompt({ mode, counts: lv });
        return;
      }
      await executeLaunchOrResume(mode);
    } catch (e: any) {
      setLaunchProblems(e?.problems?.length ? e.problems : [errorMessage(e)]);
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchOrResume = (mode: 'launch' | 'resume') => {
    if (isViewer) return;
    if (hasDraft) {
      setDraftSaveError('');
      setPendingLaunchDraft(mode);
      return;
    }
    void runLaunchOrResumeCheck(mode);
  };

  const handlePause = async () => {
    if (isViewer) return;
    setBusy(true);
    try {
      await actions.pause(c);
    } finally {
      setBusy(false);
    }
  };

  const handleDraftPrimary = () => {
    if (isViewer) return;
    if (!readiness.ready) {
      const target = readiness.nextAction.tab;
      if (tab === target && target === 'sequence') {
        const subjectEl = document.querySelector<HTMLInputElement>('[data-sequence-subject]');
        const bodyEl = document.querySelector<HTMLTextAreaElement>('[data-sequence-body]');
        (subjectEl && !subjectEl.value.trim() ? subjectEl : bodyEl ?? subjectEl)?.focus();
        return;
      }
      navigate(`/campaigns/${c.id}/${target}`);
      return;
    }
    navigate(`/campaigns/${c.id}/review`);
  };

  const handleModalStay = () => {
    if (savingDraft) return;
    setDraftSaveError('');
    pendingLeave?.reset();
    setPendingLaunchDraft(null);
  };

  const handleModalDiscard = () => {
    if (savingDraft) return;
    const launchMode = pendingLaunchDraft;
    setDraftSaveError('');
    clearSequenceDraft(draftKey);
    setPendingLaunchDraft(null);
    if (launchMode) void runLaunchOrResumeCheck(launchMode);
  };

  const handleModalSave = async () => {
    const launchMode = pendingLaunchDraft;
    setDraftSaveError('');
    const ok = await saveDraft(setDraftSaveError);
    if (!ok) return;
    setPendingLaunchDraft(null);
    if (launchMode) void runLaunchOrResumeCheck(launchMode);
  };

  const primaryButton = isViewer || tab === 'review' || check.isError ? null : c.status === 'active'
    ? <Button icon={<Pause className="size-4" />} loading={busy} onClick={handlePause}>Pause campaign</Button>
    : c.status === 'draft'
      ? (
        <Button
          variant="primary"
          icon={<ArrowRight className="size-4" />}
          loading={busy || (check.isLoading && !check.data)}
          onClick={handleDraftPrimary}
        >
          {!check.data ? 'Checking setup…' : readiness.nextAction.label}
        </Button>
      )
      : c.status === 'archived' ? null
        : (
          <Button variant="primary" icon={<Play className="size-4" />} loading={busy} onClick={() => handleLaunchOrResume('resume')}>
            {c.status === 'completed' ? 'Reactivate campaign' : 'Resume campaign'}
          </Button>
        );

  const tabItems = TABS.map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.id === 'sequence' && hasDraft ? (
      <span className="relative inline-flex items-center">
        {t.icon}
        <span className="absolute -right-1 -top-1 size-2 rounded-full bg-amber-500 ring-2 ring-white" title="Unsaved sequence changes" />
      </span>
    ) : t.icon,
  }));

  const draftPromptOpen = !!pendingLeave || !!pendingLaunchDraft;

  return (
    <Page wide>
      <PageHeader
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Campaigns', to: '/campaigns' }, { label: c.name }]}
        title={c.name}
        badge={<CampaignStatus status={c.status} />}
        subtitle={current.subtitle}
        actions={isViewer ? (
          <ReadOnlyNotice action="edit or launch campaigns" />
        ) : (
          <>
            {primaryButton}
            <Menu
              trigger={(toggle) => <Button onClick={toggle}>Actions <ChevronDown className="size-4" /></Button>}
              items={[
                { label: 'Rename', icon: <Pencil className="size-4" />, onClick: () => setRenaming(true) },
                {
                  label: 'Duplicate',
                  icon: <Copy className="size-4" />,
                  onClick: async () => {
                    const d = await actions.duplicate(c);
                    if (d) navigate(`/campaigns/${d.id}/sequence`);
                  },
                },
                { label: 'Archive', icon: <Archive className="size-4" />, onClick: () => actions.archive(c), disabled: c.status === 'archived' },
                'divider',
                {
                  label: 'Delete',
                  icon: <Trash2 className="size-4" />,
                  danger: true,
                  onClick: async () => {
                    if (await actions.remove(c)) {
                      clearSequenceDraft(draftKey);
                      navigate('/campaigns');
                    }
                  },
                },
              ]}
            />
          </>
        )}
      />

      {check.isError && (
        <Alert tone="red" title="Could not check campaign setup" action={<Button onClick={() => void check.refetch()} loading={check.isFetching}>Retry</Button>}>
          Check your connection and try again before starting this campaign.
        </Alert>
      )}
      {(c.status !== 'draft' || tab === 'review') && launchProblems.length > 0 && (
        <div className="mb-4">
          <Alert tone="red" title="This campaign can't start yet">
            <ul className="mt-1 list-disc space-y-0.5 pl-4">{launchProblems.map((p) => <li key={p}>{p}</li>)}</ul>
          </Alert>
        </div>
      )}
      {c.status === 'draft' && tab !== 'review' && (
        <LaunchChecklist
          campaign={c}
          activeTab={tab}
          check={check.data}
          readiness={readiness}
          extraProblems={launchProblems}
          isViewer={isViewer}
        />
      )}
      {c.status === 'active' && c.next_window && Date.parse(c.next_window.start) > Date.now() && (
        <div className="mb-4">
          <Alert tone="blue">Outside sending hours — the next window opens {fmtDateTime(c.next_window.start)}.</Alert>
        </div>
      )}

      <Tabs className="mb-6" items={tabItems} value={tab} onChange={(t) => navigate(`/campaigns/${c.id}/${t}`)} />

      {tab === 'sequence' && <SequenceTab campaign={c} />}
      {tab === 'sender-emails' && <SendersTab campaign={c} />}
      {tab === 'leads' && <LeadsTab campaign={c} />}
      {tab === 'schedule' && <ScheduleTab campaign={c} />}
      {tab === 'review' && !check.isError && (
        <ReviewTab
          campaign={c}
          check={check.data}
          checkLoading={check.isLoading}
          busy={busy}
          onLaunch={() => handleLaunchOrResume('launch')}
          onPause={handlePause}
          onResume={() => handleLaunchOrResume('resume')}
        />
      )}
      {tab === 'stats' && <StatsTab campaign={c} />}
      {tab === 'replies' && <RepliesTab campaign={c} />}
      {tab === 'settings' && <SettingsTab campaign={c} />}
      {tab === 'placement' && <PlacementTab campaign={c} />}

      {renaming && !isViewer && <RenameModal campaign={c} open onClose={() => setRenaming(false)} />}
      {verifyPrompt && (
        <LaunchVerificationModal
          campaign={c}
          mode={verifyPrompt.mode}
          counts={verifyPrompt.counts}
          open
          onClose={() => setVerifyPrompt(null)}
          onProceed={() => executeLaunchOrResume(verifyPrompt.mode)}
        />
      )}

      <Modal
        open={draftPromptOpen}
        onClose={handleModalStay}
        title="Unsaved sequence changes"
        description={
          pendingLaunchDraft
            ? 'Unsaved edits are kept separate from the saved version used for sending.'
            : 'You have unsaved edits in Sequence for this campaign.'
        }
        size="sm"
        footer={
          <div className="flex w-full flex-wrap justify-end gap-2">
            <Button onClick={handleModalStay} disabled={savingDraft}>Stay</Button>
            <Button variant="danger" onClick={handleModalDiscard} disabled={savingDraft}>
              {pendingLaunchDraft ? (pendingLaunchDraft === 'launch' ? 'Discard & launch' : 'Discard & resume') : 'Discard'}
            </Button>
            <Button variant="primary" icon={<Save className="size-4" />} loading={savingDraft} onClick={handleModalSave}>
              {pendingLaunchDraft === 'resume' ? 'Save & resume' : pendingLaunchDraft ? 'Save & launch' : 'Save'}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-sm text-slate-600">
          <p>
            {pendingLaunchDraft
              ? 'Save your working draft to include it before launching, discard it to send the last saved sequence, or stay to keep editing.'
              : 'Save your working draft before leaving this campaign, discard it to lose your unsaved edits, or stay to keep working.'}
          </p>
          {draftSaveError && <Alert tone="red" title="Could not save sequence">{draftSaveError}</Alert>}
        </div>
      </Modal>
    </Page>
  );
}
