import { useEffect, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive, ArrowRight, AtSign, ChevronDown, CircleAlert, CircleCheck, ClipboardCheck,
  Copy, Inbox, MoreHorizontal, Pause, Pencil, Play, Save, Settings, Settings2, Trash2,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { fmtDateTime, fmtNumber } from '../lib/format.ts';
import { Alert, Button, EmptyState, Field, Input, Loading, Menu, Modal, Tabs, cx, useUi, type TabItem } from '../components/ui.tsx';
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

const PRIMARY_TABS = [
  { id: 'sequence', label: 'Sequence' },
  { id: 'leads', label: 'Audience' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'stats', label: 'Results' },
  { id: 'replies', label: 'Replies' },
] as const;

const OVERFLOW_TABS = [
  { id: 'sender-emails', label: 'Mailboxes', icon: AtSign },
  { id: 'review', label: 'Review', icon: ClipboardCheck },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'placement', label: 'Inbox Placement Tests', icon: Inbox },
] as const;

const ALL_TAB_IDS = [...PRIMARY_TABS.map((t) => t.id), ...OVERFLOW_TABS.map((t) => t.id)] as const;
type TabId = (typeof ALL_TAB_IDS)[number];

function isCampaignPath(pathname: string, campaignId: number): boolean {
  return pathname === `/campaigns/${campaignId}` || pathname.startsWith(`/campaigns/${campaignId}/`);
}

function focusSequenceEditor() {
  document.querySelector<HTMLButtonElement>('[data-sequence-write][aria-selected="false"]')?.click();
  requestAnimationFrame(() => {
    const subjectEl = document.querySelector<HTMLInputElement>('[data-sequence-subject]');
    const bodyEl = document.querySelector<HTMLTextAreaElement>('[data-sequence-body]');
    (subjectEl && !subjectEl.value.trim() ? subjectEl : bodyEl ?? subjectEl)?.focus();
  });
}

function DraftBlockerBar({
  campaign,
  activeTab,
  check,
  readiness,
  extraProblems,
  onNavigate,
}: {
  campaign: Campaign;
  activeTab: TabId;
  check?: LaunchCheckData | null;
  readiness: LaunchReadiness;
  extraProblems: string[];
  onNavigate: (tab: TabId) => void;
}) {
  if (!check) return null;

  const mergedBlockers = [...new Set([...readiness.problems, ...extraProblems])];
  const hasBlockers = mergedBlockers.length > 0;
  const extraCount = Math.max(0, mergedBlockers.length - 1);

  if (!hasBlockers) {
    const lv = check.lead_verification;
    const unverifiedCount = lv ? (lv.unverified > 0 ? lv.unverified : lv.risky) : 0;
    const detail = readiness.hasVerificationWarning && lv
      ? lv.unverified > 0
        ? `${fmtNumber(lv.unverified)} of ${fmtNumber(lv.total)} lead ${lv.total === 1 ? 'email is' : 'emails are'} unverified — optional to verify in Review.`
        : `${fmtNumber(unverifiedCount)} lead ${unverifiedCount === 1 ? 'email is' : 'emails are'} marked risky — review before launching.`
      : 'All launch checks passed. Review audience, timing, and senders before starting.';

    return (
      <div
        role="status"
        className="mb-5 flex flex-col gap-2 rounded-[23px] bg-white px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex shrink-0 items-center gap-2 text-sm font-semibold text-emerald-700">
            <CircleCheck className="size-4 shrink-0" />
            Ready to launch
          </span>
          <span className="text-sm text-slate-500">{detail}</span>
        </div>
        <Link
          to={`/campaigns/${campaign.id}/review`}
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 self-start text-sm font-semibold text-[#354fe7] transition-colors hover:text-[#2c44cf] sm:self-auto"
        >
          Review &amp; launch
          <ArrowRight className="size-4" />
        </Link>
      </div>
    );
  }

  let title = 'Action needed before launch';
  let description = readiness.nextAction.reason ?? mergedBlockers[0]!;
  let actionLabel = readiness.nextAction.label;
  let targetTab: TabId = readiness.nextAction.tab;

  if (readiness.nextAction.tab === 'sender-emails') {
    const noneAttached = campaign.sender_emails_count === 0;
    title = noneAttached ? 'No sender yet' : 'Sender needs attention';
    description = noneAttached
      ? 'Connect a mailbox before you launch. You can keep editing.'
      : (readiness.nextAction.reason ?? 'Check attached mailboxes before launching.');
    actionLabel = noneAttached ? 'Connect mailbox' : 'Manage senders';
  } else if (readiness.nextAction.tab === 'sequence') {
    title = 'Finish your sequence';
    description = readiness.nextAction.reason ?? 'Write a subject and message before launching.';
    actionLabel = activeTab === 'sequence' ? 'Focus editor' : 'Edit sequence';
  } else if (readiness.nextAction.tab === 'leads') {
    title = 'No leads yet';
    description = readiness.nextAction.reason ?? 'Add leads to this campaign before launching.';
    actionLabel = 'Add leads';
  } else if (readiness.nextAction.tab === 'schedule') {
    title = 'Schedule incomplete';
    description = readiness.nextAction.reason ?? 'Choose sending days and hours before launching.';
    actionLabel = 'Set schedule';
  } else if (readiness.nextAction.tab === 'settings') {
    title = 'Tracking setting conflict';
    description = readiness.nextAction.reason ?? 'Update tracking settings before launching.';
    actionLabel = 'Open settings';
  } else {
    targetTab = 'review';
    actionLabel = 'Review blockers';
  }

  const handleAction = () => {
    if (targetTab === 'sequence' && activeTab === 'sequence') {
      focusSequenceEditor();
      return;
    }
    onNavigate(targetTab);
  };

  return (
    <div
      role="status"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-white px-4 py-2 sm:mb-5 sm:gap-4 sm:px-5 sm:py-3"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex shrink-0 items-center gap-2 text-sm font-semibold text-amber-800">
          <CircleAlert className="size-4 shrink-0 text-amber-600" />
          {title}
        </span>
        <span className="text-sm text-slate-500 max-sm:sr-only">{description}</span>
        {extraCount > 0 && (
          <Link
            to={`/campaigns/${campaign.id}/review`}
            className="text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-900"
          >
            +{extraCount} more in Review
          </Link>
        )}
      </div>
      <button
        type="button"
        onClick={handleAction}
        className="inline-flex min-h-9 shrink-0 items-center gap-1.5 self-start text-sm font-semibold text-[#354fe7] transition-colors hover:text-[#2c44cf] sm:self-auto"
      >
        {actionLabel}
        <ArrowRight className="size-4" />
      </button>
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

  if (q.isLoading) return <Page wide><Loading /></Page>;
  if (q.isError) {
    return (
      <Page wide>
        <Alert
          tone="red"
          title="Could not load campaign"
          action={<Button onClick={() => void q.refetch()} loading={q.isFetching}>Retry</Button>}
        >
          {errorMessage(q.error)}
        </Alert>
      </Page>
    );
  }
  if (!q.data) {
    return (
      <Page wide>
        <EmptyState
          title="Campaign not found"
          description="It may have been deleted."
          action={<Button onClick={() => navigate('/campaigns')}>Back to campaigns</Button>}
        />
      </Page>
    );
  }

  const c = q.data;
  const defaultTab: TabId = c.status === 'draft' ? 'sequence' : 'leads';
  const tab = (ALL_TAB_IDS.find((t) => t === params.tab) ?? defaultTab) as TabId;
  const activeOverflow = OVERFLOW_TABS.find((t) => t.id === tab);
  const readiness = evaluateLaunchReadiness(c, check.data);

  const goTab = (next: TabId) => navigate(`/campaigns/${c.id}/${next}`);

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
        <Button variant="primary" onClick={() => goTab('review')}>
          Review
          <ArrowRight className="size-4" />
        </Button>
      )
      : c.status === 'archived' ? null
        : (
          <Button variant="primary" icon={<Play className="size-4" />} loading={busy} onClick={() => handleLaunchOrResume('resume')}>
            {c.status === 'completed' ? 'Reactivate campaign' : 'Resume campaign'}
          </Button>
        );

  const primaryTabItems: TabItem[] = PRIMARY_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.id === 'sequence' && hasDraft ? (
      <span
        className="size-2 rounded-full bg-amber-500"
        title="Unsaved sequence changes"
        aria-label="Unsaved sequence changes"
      />
    ) : undefined,
    count: t.id === 'leads'
      ? (c.stats.total_leads > 0 ? c.stats.total_leads : undefined)
      : t.id === 'replies'
        ? (c.stats.total_replies > 0 ? c.stats.total_replies : undefined)
        : undefined,
  }));

  const draftPromptOpen = !!pendingLeave || !!pendingLaunchDraft;

  return (
    <Page wide>
      <PageHeader
        crumbs={[{ label: 'Home', to: '/' }, { label: 'Email campaigns', to: '/campaigns' }]}
        title={c.name}
        badge={<CampaignStatus status={c.status} />}
        actions={isViewer ? (
          <ReadOnlyNotice action="edit or launch campaigns" />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => goTab('settings')}
              aria-label="Campaign settings"
              title="Campaign settings"
              className={cx(
                'inline-flex size-10 items-center justify-center rounded-[13px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
                tab === 'settings'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:bg-white/80 hover:text-slate-900',
              )}
            >
              <Settings2 className="size-4" />
            </button>
            <Menu
              trigger={(toggle) => (
                <button
                  type="button"
                  onClick={toggle}
                  aria-label="More campaign actions"
                  title="More campaign actions"
                  className="inline-flex size-10 items-center justify-center rounded-[13px] text-slate-600 transition-colors hover:bg-white/80 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
                >
                  <MoreHorizontal className="size-4" />
                </button>
              )}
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
            {primaryButton}
          </div>
        )}
      />

      {/* Primary tabs + overflow for less-used routes */}
      <div className="mb-4 flex items-center gap-1 sm:mb-5 sm:gap-2">
        <Tabs className="min-w-0" items={primaryTabItems} value={tab} onChange={(t) => goTab(t as TabId)} />
        <Menu
          align="left"
          trigger={(toggle) => (
            <button
              type="button"
              onClick={toggle}
              aria-haspopup="menu"
              className={cx(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[13px] px-2 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] sm:px-3',
                activeOverflow
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:bg-white/70 hover:text-slate-900',
              )}
            >
              {activeOverflow ? (
                <>
                  <activeOverflow.icon className="size-4 text-[#354fe7]" />
                  <span className="max-sm:sr-only">{activeOverflow.label}</span>
                </>
              ) : (
                <span>More</span>
              )}
              <ChevronDown className="size-3.5 text-slate-400" />
            </button>
          )}
          items={OVERFLOW_TABS.map((t) => ({
            label: (
              <span className="flex w-full items-center justify-between gap-3">
                <span className={tab === t.id ? 'font-semibold text-slate-900' : undefined}>{t.label}</span>
                {t.id === 'sender-emails' && (
                  <span className="rounded-full bg-[#f2f3f5] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-600">
                    {fmtNumber(c.sender_emails_count)}
                  </span>
                )}
              </span>
            ),
            icon: <t.icon className={cx('size-4', tab === t.id ? 'text-[#354fe7]' : 'text-slate-400')} />,
            onClick: () => goTab(t.id),
          }))}
        />
      </div>

      {check.isError && (
        <div className="mb-5">
          <Alert
            tone="red"
            title="Could not check campaign setup"
            action={<Button onClick={() => void check.refetch()} loading={check.isFetching}>Retry</Button>}
          >
            Check your connection and try again before starting this campaign.
          </Alert>
        </div>
      )}

      {(c.status !== 'draft' || tab === 'review') && launchProblems.length > 0 && (
        <div className="mb-5">
          <Alert tone="red" title="This campaign can't start yet">
            <ul className="mt-1 list-disc space-y-0.5 pl-4">{launchProblems.map((p) => <li key={p}>{p}</li>)}</ul>
          </Alert>
        </div>
      )}

      {c.status === 'draft' && tab !== 'review' && (
        <DraftBlockerBar
          campaign={c}
          activeTab={tab}
          check={check.data}
          readiness={readiness}
          extraProblems={launchProblems}
          onNavigate={goTab}
        />
      )}

      {c.status === 'active' && c.next_window && Date.parse(c.next_window.start) > Date.now() && (
        <div className="mb-5">
          <Alert tone="blue">Outside sending hours — the next window opens {fmtDateTime(c.next_window.start)}.</Alert>
        </div>
      )}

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
