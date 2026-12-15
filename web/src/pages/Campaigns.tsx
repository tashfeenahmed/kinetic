import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { Archive, Copy, FileText, MoreHorizontal, Pause, Play, Plus, Search, Trash2 } from 'lucide-react';
import { api, errorMessage, type Paginated } from '../lib/api.ts';
import { fmtDate, fmtNumber, fmtPct } from '../lib/format.ts';
import { Page, PageHeader } from '../components/Layout.tsx';
import { Button, Card, EmptyState, Field, IconButton, Input, Loading, Menu, Modal, Pagination, ProgressBar, Table, Td, Th, cx, useUi } from '../components/ui.tsx';
import { CampaignStatus } from '../components/status.tsx';
import type { Campaign } from './campaign/types.ts';
import { LaunchVerificationModal, type LaunchCheckData, type LeadVerificationSummary } from './campaign/LaunchVerificationModal.tsx';
import { ReadOnlyNotice, useCampaignPermissions } from './campaign/permissions.tsx';

const STATUSES = [
  { id: '', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'draft', label: 'Draft' },
  { id: 'paused', label: 'Paused' },
  { id: 'completed', label: 'Completed' },
  { id: 'archived', label: 'Archived' },
];

export function NewCampaignModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<'outbound' | 'reply_followup'>('outbound');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast } = useUi();
  const { isViewer } = useCampaignPermissions();
  const create = useMutation({
    mutationFn: () => api.post('/api/campaigns', { name: name.trim(), type }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['campaigns'] });
      onClose();
      setName('');
      navigate(`/campaigns/${r.data.id}/sequence`);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (isViewer) {
    return (
      <Modal
        open={open}
        onClose={onClose}
        title="Read-only workspace access"
        description="Viewers can read campaigns and stats, but cannot create or edit campaigns."
        size="sm"
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <ReadOnlyNotice action="create campaigns" />
      </Modal>
    );
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New campaign"
      description="Give it a name — you'll write the sequence, pick mailboxes and add leads next."
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={create.isPending} disabled={!name.trim()} onClick={() => create.mutate()}>Create campaign</Button>
      </>}
    >
      <div className="space-y-4 [--control:var(--canvas)]">
        <Field label="Campaign name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="[SaaS outreach] Companies with 100+ employees" onKeyDown={(e) => e.key === 'Enter' && name.trim() && create.mutate()} />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-slate-700">Type</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {([
              ['outbound', 'Outbound', 'Cold sequence to a list of leads.'],
              ['reply_followup', 'Reply follow-up', 'Continue conversations pushed from the Master Inbox, in the same thread.'],
            ] as const).map(([id, label, desc]) => (
              <button
                key={id}
                type="button"
                onClick={() => setType(id)}
                className={cx('rounded-[15px] p-3.5 text-left transition-colors', type === id ? 'bg-[#eef1ff] ring-1 ring-inset ring-[#354fe7]/35' : 'bg-[#f2f3f5] hover:bg-[#e4e6ec]/75')}
              >
                <div className="text-sm font-semibold text-slate-900">{label}</div>
                <div className="mt-0.5 text-xs text-slate-500">{desc}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** Shared lifecycle actions for the list and the detail page. */
export function useCampaignActions() {
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const refresh = (id?: number) => {
    qc.invalidateQueries({ queryKey: ['campaigns'] });
    if (id) qc.invalidateQueries({ queryKey: ['campaign', id] });
  };
  const run = async (fn: () => Promise<unknown>, ok: string, id?: number) => {
    try {
      await fn();
      toast(ok);
      refresh(id);
      return true;
    } catch (e: any) {
      const problems: string[] = e?.problems ?? [];
      toast(problems.length > 1 ? `${e.message} (+${problems.length - 1} more)` : errorMessage(e), 'error');
      return false;
    }
  };
  return {
    pause: (c: Campaign) => run(() => api.patch(`/api/campaigns/${c.id}/pause`), 'Campaign paused', c.id),
    resume: (c: Campaign) => run(() => api.patch(`/api/campaigns/${c.id}/resume`), c.status === 'draft' ? 'Campaign launched' : 'Campaign resumed', c.id),
    launch: (c: Campaign) => run(() => api.post(`/api/campaigns/${c.id}/launch`), 'Campaign launched — sending starts in the next window', c.id),
    duplicate: async (c: Campaign) => {
      try {
        const r = await api.post(`/api/campaigns/${c.id}/duplicate`);
        toast('Campaign duplicated');
        refresh();
        return r.data as Campaign;
      } catch (e) {
        toast(errorMessage(e), 'error');
        return null;
      }
    },
    archive: async (c: Campaign) => {
      if (!(await confirm({ title: 'Archive campaign?', message: 'Scheduled emails are cancelled. You can still view its stats.', confirmLabel: 'Archive' }))) return false;
      return run(() => api.patch(`/api/campaigns/${c.id}/archive`), 'Campaign archived', c.id);
    },
    remove: async (c: Campaign) => {
      if (!(await confirm({ title: `Delete "${c.name}"?`, message: 'This permanently deletes the campaign, its sequence and its stats. Leads stay in your workspace.', confirmLabel: 'Delete campaign', danger: true }))) return false;
      return run(() => api.del(`/api/campaigns/${c.id}`), 'Campaign deleted');
    },
  };
}

export function CampaignsPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [verifyPrompt, setVerifyPrompt] = useState<{ campaign: Campaign; mode: 'launch' | 'resume'; counts: LeadVerificationSummary } | null>(null);
  const actions = useCampaignActions();
  const { isViewer } = useCampaignPermissions();
  const { toast } = useUi();
  const navigate = useNavigate();

  const tryStart = async (c: Campaign) => {
    if (isViewer) return;
    const mode: 'launch' | 'resume' = c.status === 'draft' ? 'launch' : 'resume';
    try {
      const check = await api.get(`/api/campaigns/${c.id}/launch-check`).then((r) => r.data as LaunchCheckData);
      if (mode === 'launch' && check.problems?.length) {
        toast(check.problems.length > 1 ? `${check.problems[0]} (+${check.problems.length - 1} more)` : check.problems[0]!, 'error');
        return;
      }
      const lv = check.lead_verification;
      if (lv && (lv.unverified > 0 || lv.risky > 0)) {
        setVerifyPrompt({ campaign: c, mode, counts: lv });
        return;
      }
    } catch {
      // Fall through to launch/resume which reports server errors directly.
    }
    if (mode === 'launch') await actions.launch(c);
    else await actions.resume(c);
  };

  const list = useQuery({
    queryKey: ['campaigns', { search, status, page }],
    queryFn: () => api.get<Paginated<Campaign>>('/api/campaigns', { search, status, page, per_page: 25 }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });

  const rows = list.data?.data ?? [];
  const filtered = !!search || !!status;
  const campaignHref = (c: Campaign) => `/campaigns/${c.id}/${c.status === 'draft' ? 'sequence' : 'leads'}`;

  return (
    <Page wide>
      <PageHeader
        title="Campaigns"
        subtitle="Multi-step email sequences sent from your mailboxes"
        actions={isViewer ? (
          <ReadOnlyNotice action="create or manage campaigns" />
        ) : (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New campaign</Button>
        )}
      />

      <Card padded={false}>
        <div className="flex flex-col gap-3 px-4 pb-3 pt-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search campaigns" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          <div className="flex h-10 items-center gap-1 overflow-x-auto rounded-[13px] bg-[#f2f3f5] p-1">
            {STATUSES.map((s) => (
              <button
                key={s.id}
                onClick={() => { setStatus(s.id); setPage(1); }}
                className={cx('h-8 whitespace-nowrap rounded-[10px] px-3 text-[13px] transition-colors', status === s.id ? 'bg-white font-semibold text-slate-900' : 'font-medium text-slate-600 hover:text-slate-900')}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {list.isLoading ? <Loading /> : rows.length === 0 ? (
          filtered ? (
            <EmptyState icon={<Search className="size-5" />} title="No campaigns match" description="Try a different search or status." />
          ) : isViewer ? (
            <EmptyState
              icon={<FileText className="size-5" />}
              title="No campaigns yet"
              description="You have view-only access in this workspace. Ask a workspace admin for editor permissions to create campaigns."
            />
          ) : (
            <EmptyState
              icon={<FileText className="size-5" />}
              title="Create your first campaign"
              description={<>1. Write a sequence &nbsp;·&nbsp; 2. Attach sender emails &nbsp;·&nbsp; 3. Add leads &nbsp;·&nbsp; 4. Review & launch. Emails go out inside your schedule, within each mailbox's daily limit.</>}
              action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New campaign</Button>}
            />
          )
        ) : (
          <>
            <div className="px-2 pb-2 sm:px-3">
            <Table>
              <thead>
                <tr className="bg-[#f2f3f5]">
                  <Th className="rounded-l-[13px]">Name</Th>
                  <Th>Status</Th>
                  <Th className="min-w-40">Progress</Th>
                  <Th className="text-right">Sent</Th>
                  <Th className="text-right">Replies</Th>
                  <Th className="text-right">Interested</Th>
                  <Th className="text-right">Bounced</Th>
                  <Th className={cx(isViewer && 'rounded-r-[13px]')}>Created</Th>
                  {!isViewer && <Th className="rounded-r-[13px]" />}
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="cursor-pointer transition-colors hover:bg-[#f2f3f5]/60" onClick={() => navigate(campaignHref(c))}>
                    <Td>
                      <Link to={campaignHref(c)} onClick={(e) => e.stopPropagation()} className="font-medium text-slate-900 hover:text-brand-600">{c.name}</Link>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {c.type === 'reply_followup' ? 'Reply follow-up · ' : ''}{c.sequence_steps_count} {c.sequence_steps_count === 1 ? 'step' : 'steps'} · {c.sender_emails_count} {c.sender_emails_count === 1 ? 'mailbox' : 'mailboxes'}
                      </div>
                    </Td>
                    <Td><CampaignStatus status={c.status} /></Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <ProgressBar value={c.stats.progress_percentage} tone={c.status === 'completed' ? 'green' : 'blue'} />
                        <span className="w-10 shrink-0 text-right text-xs text-slate-500">{Math.round(c.stats.progress_percentage)}%</span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{fmtNumber(c.stats.total_leads)} leads</div>
                    </Td>
                    <Td className="text-right tabular-nums">{fmtNumber(c.stats.emails_sent)}</Td>
                    <Td className="text-right tabular-nums">
                      {fmtNumber(c.stats.unique_replies_per_contact)}
                      {c.stats.unique_replies_per_contact > 0 && <span className="ml-1.5 text-xs text-slate-400">{fmtPct(c.stats.unique_replies_per_contact_percentage)}</span>}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {fmtNumber(c.stats.interested)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {fmtNumber(c.stats.bounced)}
                      {c.stats.bounced > 0 && <span className={cx('ml-1.5 text-xs', c.stats.bounced_percentage > 3 ? 'text-red-600' : 'text-slate-400')}>{fmtPct(c.stats.bounced_percentage)}</span>}
                    </Td>
                    <Td className="whitespace-nowrap text-slate-500">{fmtDate(c.created_at)}</Td>
                    {!isViewer && (
                      <Td className="text-right">
                        <div onClick={(e) => e.stopPropagation()}>
                          <Menu
                            trigger={(toggle) => <IconButton label="Campaign actions" onClick={toggle}><MoreHorizontal className="size-4" /></IconButton>}
                            items={[
                              c.status === 'active'
                                ? { label: 'Pause', icon: <Pause className="size-4" />, onClick: () => actions.pause(c) }
                                : c.status === 'draft'
                                  ? { label: 'Review campaign', icon: <Play className="size-4" />, onClick: () => navigate(`/campaigns/${c.id}/review`) }
                                  : { label: 'Resume', icon: <Play className="size-4" />, onClick: () => tryStart(c) },
                              { label: 'Duplicate', icon: <Copy className="size-4" />, onClick: async () => { const d = await actions.duplicate(c); if (d) navigate(`/campaigns/${d.id}/sequence`); } },
                              { label: 'Archive', icon: <Archive className="size-4" />, onClick: () => actions.archive(c), disabled: c.status === 'archived' },
                              'divider',
                              { label: 'Delete', icon: <Trash2 className="size-4" />, danger: true, onClick: () => actions.remove(c) },
                            ]}
                          />
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
            </div>
            <Pagination sticky meta={list.data?.meta} onPage={setPage} />
          </>
        )}
      </Card>

      {!isViewer && <NewCampaignModal open={creating} onClose={() => setCreating(false)} />}
      {verifyPrompt && !isViewer && (
        <LaunchVerificationModal
          campaign={verifyPrompt.campaign}
          mode={verifyPrompt.mode}
          counts={verifyPrompt.counts}
          open
          onClose={() => setVerifyPrompt(null)}
          onProceed={async () => {
            if (verifyPrompt.mode === 'launch') await actions.launch(verifyPrompt.campaign);
            else await actions.resume(verifyPrompt.campaign);
          }}
        />
      )}
    </Page>
  );
}
