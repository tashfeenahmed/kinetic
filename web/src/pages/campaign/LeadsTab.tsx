import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { ArrowRightLeft, Clock, GitBranch, Pause, Play, Plus, Search, Send, ShieldCheck, Table2, Trash2, Users, Ban } from 'lucide-react';
import { useOpenInTable } from '../../components/openInTable.ts';
import { api, errorMessage, type Paginated } from '../../lib/api.ts';
import { fmtDateTime, fmtNumber, fullName } from '../../lib/format.ts';
import { Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, Loading, Menu, Modal, Pagination, Select, Table, Td, Th, cx, useUi } from '../../components/ui.tsx';
import { CampaignLeadStatus } from '../../components/status.tsx';
import type { Campaign } from './types.ts';
import { AddLeadsModal } from './AddLeadsModal.tsx';
import { LeadPathDrawer } from './LeadPathDrawer.tsx';
import { ReadOnlyNotice, useCampaignPermissions } from './permissions.tsx';

interface CampaignLeadRow {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  title: string;
  lead_status: string;
  campaign_lead_id: number;
  status: string;
  current_step: number;
  last_sent_at: string | null;
  next_due_at: string | null;
  sender_email: string | null;
  emails_sent: number;
  opens: number;
  replies: number;
  next_scheduled_at: string | null;
  last_send_error: string | null;
  failed_tries: number;
  tags: { id: number; name: string }[];
}

const LEAD_FILTERS = [
  ['', 'All statuses'], ['pending', 'Not started'], ['in_sequence', 'In sequence'], ['completed', 'Completed'], ['replied', 'Replied'],
  ['interested', 'Interested'], ['unsubscribed', 'Unsubscribed'], ['bounced', 'Bounced'], ['stopped', 'Stopped'],
] as const;

const STOPPED = new Set(['stopped', 'paused', 'unsubscribed', 'bounced', 'replied', 'interested']);

/** One small round icon per sequence step, like the campaign view in EmailBison. */
function StepDots({ row, steps }: { row: CampaignLeadRow; steps: number }) {
  if (!steps) return <span className="text-xs text-slate-400">No steps</span>;
  return (
    <div className="flex gap-1.5">
      {Array.from({ length: steps }, (_, i) => {
        const order = i + 1;
        const sent = order <= row.current_step;
        const halted = !sent && STOPPED.has(row.status);
        const next = !sent && !halted && order === row.current_step + 1 && row.next_scheduled_at;
        const title = sent ? `Step ${order}: sent` : halted ? `Step ${order}: won't send (${row.status.replace('_', ' ')})` : next ? `Step ${order}: scheduled ${fmtDateTime(row.next_scheduled_at)}` : `Step ${order}: upcoming`;
        return (
          <span
            key={order}
            title={title}
            className={cx(
              'flex size-7 items-center justify-center rounded-md ring-1 ring-inset',
              sent ? 'bg-emerald-50 text-emerald-600 ring-emerald-200' : halted ? 'bg-amber-50 text-amber-600 ring-amber-200' : next ? 'bg-blue-50 text-brand-600 ring-blue-200' : 'bg-slate-50 text-slate-400 ring-slate-200',
            )}
          >
            {sent ? <Send className="size-3.5" /> : halted ? <Pause className="size-3.5" /> : <Clock className="size-3.5" />}
          </span>
        );
      })}
    </div>
  );
}

function MoveModal({ campaign, leadIds, onClose, onDone }: { campaign: Campaign; leadIds: number[]; onClose: () => void; onDone: () => void }) {
  const [target, setTarget] = useState('');
  const [includeBad, setIncludeBad] = useState(false);
  const { toast } = useUi();
  const campaigns = useQuery({
    queryKey: ['campaigns', 'all-for-move'],
    queryFn: () => api.get<Paginated<Campaign>>('/api/campaigns', { per_page: 200 }).then((r) => r.data.filter((c) => c.id !== campaign.id)),
  });
  const move = useMutation({
    mutationFn: () => api.post(`/api/campaigns/${campaign.id}/leads/move-to-another-campaign`, { target_campaign_id: Number(target), lead_ids: leadIds, include_bounced_and_unsubscribed: includeBad }),
    onSuccess: (r) => { toast(`Moved ${r.data.moved} lead${r.data.moved === 1 ? '' : 's'}`); onDone(); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <Modal open onClose={onClose} title={`Move ${leadIds.length} lead${leadIds.length === 1 ? '' : 's'}`} description="They are removed from this campaign and start the other campaign's sequence from step 1." size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!target} loading={move.isPending} onClick={() => move.mutate()}>Move leads</Button></>}>
      <div className="space-y-4">
        <Field label="Target campaign">
          <Select value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose a campaign…</option>
            {campaigns.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <Checkbox checked={includeBad} onChange={setIncludeBad} /> Include bounced and unsubscribed leads
        </label>
      </div>
    </Modal>
  );
}

export function LeadsTab({ campaign }: { campaign: Campaign }) {
  const [showFilters, setShowFilters] = useState(false);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState<number[] | null>(null);
  const [pathLead, setPathLead] = useState<number | null>(null);
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const { isViewer } = useCampaignPermissions();

  const list = useQuery({
    queryKey: ['campaign', campaign.id, 'leads', { search, status, page }],
    queryFn: () => api.get<Paginated<CampaignLeadRow>>(`/api/campaigns/${campaign.id}/leads`, { search, status, page, per_page: 25 }),
    placeholderData: keepPreviousData,
  });
  const rows = list.data?.data ?? [];
  const steps = campaign.sequence_steps_count;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['campaign', campaign.id] });
    qc.invalidateQueries({ queryKey: ['campaigns'] });
    setSelected(new Set());
  };

  const act = async (kind: 'stop' | 'resume' | 'remove', ids: number[]) => {
    if (isViewer) return;
    if (kind === 'remove' && !(await confirm({ title: `Remove ${ids.length} lead${ids.length === 1 ? '' : 's'} from this campaign?`, message: 'Their progress in this campaign is deleted. The leads stay in your workspace.', confirmLabel: 'Remove', danger: true }))) return;
    try {
      if (kind === 'stop') await api.post(`/api/campaigns/${campaign.id}/leads/stop-future-emails`, { lead_ids: ids });
      if (kind === 'resume') await api.post(`/api/campaigns/${campaign.id}/leads/resume`, { lead_ids: ids });
      if (kind === 'remove') await api.del(`/api/campaigns/${campaign.id}/leads`, { lead_ids: ids });
      toast(kind === 'stop' ? 'Future emails stopped' : kind === 'resume' ? 'Leads resumed' : 'Leads removed');
      refresh();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const [verifyingId, setVerifyingId] = useState<number | null>(null);

  const verify = useMutation({
    mutationFn: (leadIds?: number[]) =>
      api.post(`/api/campaigns/${campaign.id}/leads/verify`, leadIds?.length ? { lead_ids: leadIds, mode: 'all' } : { mode: 'unverified' })
        .then((r) => r.data as { checked: number; verified: number; invalid: number; risky: number; unknown: number; skipped: number; warnings?: string[] }),
    onSuccess: (d) => {
      refresh();
      if (d.warnings?.length) toast(d.warnings[0]!, 'error');
      if (!d.checked) {
        if (!d.warnings?.length) toast(`Nothing to verify (${d.skipped} already verified or suppressed)`, 'info');
        return;
      }
      if (d.warnings?.length && d.verified === 0 && d.invalid === 0 && d.risky === 0) return;
      const parts = [
        d.verified && `${d.verified} verified`,
        d.invalid && `${d.invalid} invalid (stopped)`,
        d.risky && `${d.risky} risky`,
        d.unknown && `${d.unknown} unconfirmed`,
      ].filter(Boolean).join(', ');
      toast(`Checked ${d.checked}: ${parts}`, d.invalid ? 'info' : 'success');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const verifyOne = async (leadId: number) => {
    if (isViewer) return;
    setVerifyingId(leadId);
    try {
      const d = await api.post(`/api/leads/${leadId}/verify`, { force: true })
        .then((r) => r.data as { verification?: { email?: string; verdict: string; provider: string; reason?: string } | null; warnings?: string[] });
      refresh();
      if (d.warnings?.length) {
        toast(d.warnings[0]!, 'error');
        return;
      }
      const v = d.verification;
      if (!v) { toast('Lead skipped (unsubscribed)', 'info'); return; }
      toast(`${v.verdict.replace('_', '-')} via ${v.provider}${v.reason ? ` — ${v.reason}` : ''}`, v.verdict === 'invalid' ? 'error' : v.verdict === 'valid' ? 'success' : 'info');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = (v: boolean) => setSelected((s) => {
    const n = new Set(s);
    rows.forEach((r) => (v ? n.add(r.id) : n.delete(r.id)));
    return n;
  });
  const openInTable = useOpenInTable();
  const ids = useMemo(() => [...selected], [selected]);
  const filtered = !!search || !!status;
  const totalLeads = !filtered && list.data?.meta ? list.data.meta.total : (campaign.stats?.total_leads ?? 0);

  return (
    <div className="min-w-0 space-y-4">
      <Card padded={false}>
        <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6 sm:py-5">
          <span className="text-[15px] font-medium text-slate-900">Filters and Search</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => setShowFilters((v) => !v)}>Toggle Filters</Button>
            {isViewer ? (
              <ReadOnlyNotice action="add or manage leads" />
            ) : (
              <>
                <Button icon={<ShieldCheck className="size-4" />} loading={verify.isPending} onClick={() => verify.mutate(undefined)} title="Verify unverified leads in this campaign and stop invalid addresses before sending">Verify leads</Button>
                {!filtered && <Button icon={<Table2 className="size-4" />} disabled={totalLeads === 0} loading={openInTable.isPending} onClick={() => openInTable.mutate({ campaign_id: campaign.id })} title="Create a table with all leads in this campaign">Create table from all leads ({fmtNumber(totalLeads)})</Button>}
                <Button variant="primary" className="order-first sm:order-none" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add leads</Button>
              </>
            )}
          </div>
        </div>
        {showFilters && (
          <div className="grid gap-3 border-t border-slate-100 px-4 py-4 sm:grid-cols-[1fr_220px] sm:px-6">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <Input className="pl-9" placeholder="Search name, email or company" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
            <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              {LEAD_FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </Select>
          </div>
        )}
      </Card>

      {!isViewer && selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-[18px] bg-[#e8ecfc] px-4 py-3 text-sm">
          <span className="font-semibold text-[#354fe7]">{selected.size} selected</span>
          <div className="flex-1" />
          <Button size="sm" icon={<ShieldCheck className="size-3.5" />} loading={verify.isPending} onClick={() => verify.mutate(ids)}>Verify</Button>
          <Button size="sm" icon={<Ban className="size-3.5" />} onClick={() => act('stop', ids)}>Stop future emails</Button>
          <Button size="sm" icon={<Play className="size-3.5" />} onClick={() => act('resume', ids)}>Resume</Button>
          <Button size="sm" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => setMoving(ids)}>Move</Button>
          <Button size="sm" variant="primary" icon={<Table2 className="size-3.5" />} loading={openInTable.isPending} onClick={() => openInTable.mutate({ lead_ids: ids, name: `${campaign.name} · ${ids.length} leads` })}>Create table from {ids.length} selected</Button>
          <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => act('remove', ids)}>Remove</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
        </div>
      )}

      <div className="min-w-0">
        {list.isLoading ? <Loading /> : list.isError ? (
          <Alert
            tone="red"
            title="Could not load leads"
            action={<Button onClick={() => void list.refetch()} loading={list.isFetching}>Retry</Button>}
          >
            {errorMessage(list.error)}
          </Alert>
        ) : rows.length === 0 ? (
          <Card>
            {filtered ? (
              <EmptyState icon={<Search className="size-5" />} title="No leads match these filters" />
            ) : isViewer ? (
              <EmptyState
                icon={<Users className="size-5" />}
                title="No leads in this campaign yet"
                description="You have view-only access in this workspace. Ask a workspace admin for editor permissions to add leads."
              />
            ) : (
              <EmptyState icon={<Users className="size-5" />} title="No leads in this campaign yet" description="Add existing leads, a lead list, or import a CSV. Each lead goes through the sequence one step at a time."
                action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>Add leads</Button>} />
            )}
          </Card>
        ) : (
          <Card padded={false}>
            <Table>
              <thead>
                <tr>
                  {!isViewer && <Th className="w-10"><Checkbox checked={allOnPage} indeterminate={!allOnPage && rows.some((r) => selected.has(r.id))} onChange={toggleAll} label="Select all" /></Th>}
                  <Th>Lead</Th>
                  <Th>Status</Th>
                  <Th>Tags</Th>
                  <Th>Scheduled Emails</Th>
                  <Th>Sent</Th>
                  <Th>Opens</Th>
                  <Th>Replies</Th>
                  <Th>{isViewer ? 'Path' : 'Manage'}</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.campaign_lead_id} className={!isViewer && selected.has(r.id) ? 'bg-[#e8ecfc]/45' : 'hover:bg-[#f2f3f5]/60'}>
                    {!isViewer && <Td><Checkbox checked={selected.has(r.id)} onChange={(v) => setSelected((s) => { const n = new Set(s); v ? n.add(r.id) : n.delete(r.id); return n; })} label={`Select ${r.email}`} /></Td>}
                    <Td>
                      <div className="font-medium text-slate-900">{fullName(r) === r.email ? r.email.split('@')[0] : fullName(r)}</div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-slate-500">
                        <span>{r.email}</span>
                        {r.lead_status === 'verified' && <Badge tone="green">Verified</Badge>}
                        {r.lead_status === 'risky' && <Badge tone="yellow">Risky</Badge>}
                        {(r.lead_status === 'unverified' || r.lead_status === 'unknown') && <Badge tone="gray">Not verified</Badge>}
                        {!isViewer && (r.lead_status === 'unverified' || r.lead_status === 'unknown' || r.lead_status === 'risky') && (
                          <button
                            type="button"
                            disabled={verifyingId !== null || verify.isPending}
                            onClick={() => verifyOne(r.id)}
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-[#354fe7] hover:bg-[#e8ecfc] disabled:opacity-50"
                            title="Verify this email address in place"
                          >
                            <ShieldCheck className="size-3" />
                            {verifyingId === r.id ? 'Verifying…' : 'Verify'}
                          </button>
                        )}
                      </div>
                    </Td>
                    <Td>
                      <CampaignLeadStatus status={r.status} />
                      {r.status === 'stopped' && r.failed_tries >= 3 && (
                        <div className="mt-1 max-w-48 truncate text-xs text-red-600" title={r.last_send_error ?? undefined}>
                          Not sent after {r.failed_tries} tries: {r.last_send_error}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {r.tags.length ? r.tags.map((t) => <Badge key={t.id}>{t.name}</Badge>) : <span className="text-slate-300">—</span>}
                      </div>
                    </Td>
                    <Td><button type="button" title="View this lead's path" onClick={() => setPathLead(r.id)}><StepDots row={r} steps={steps} /></button></Td>
                    <Td className="tabular-nums">{fmtNumber(r.emails_sent)}</Td>
                    <Td className="tabular-nums">{fmtNumber(r.opens)}</Td>
                    <Td className="tabular-nums">{fmtNumber(r.replies)}</Td>
                    <Td>
                      {isViewer ? (
                        <Button size="sm" icon={<GitBranch className="size-3.5" />} onClick={() => setPathLead(r.id)}>View path</Button>
                      ) : (
                        <Menu
                          trigger={(toggle) => <Button size="sm" onClick={toggle}>Manage</Button>}
                          items={[
                            { label: 'Stop future emails', icon: <Ban className="size-4" />, onClick: () => act('stop', [r.id]), disabled: !['pending', 'in_sequence'].includes(r.status) },
                            { label: 'Resume sequence', icon: <Play className="size-4" />, onClick: () => act('resume', [r.id]), disabled: !['stopped', 'paused', 'replied'].includes(r.status) },
                            { label: 'View path', icon: <GitBranch className="size-4" />, onClick: () => setPathLead(r.id) },
                            { label: 'Move to another campaign', icon: <ArrowRightLeft className="size-4" />, onClick: () => setMoving([r.id]) },
                            'divider',
                            { label: 'Remove from campaign', icon: <Trash2 className="size-4" />, danger: true, onClick: () => act('remove', [r.id]) },
                          ]}
                        />
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination meta={list.data?.meta} onPage={setPage} />
          </Card>
        )}
      </div>

      {!isViewer && filtered && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[18px] bg-white px-4 py-3 text-xs text-slate-600">
          <span>Select rows above to copy only those leads. This button copies the full campaign.</span>
          <Button size="sm" icon={<Table2 className="size-3.5" />} disabled={totalLeads === 0} loading={openInTable.isPending} onClick={() => openInTable.mutate({ campaign_id: campaign.id })} title="Create a table with all leads in this campaign (ignores active filters)">Create table from all leads ({fmtNumber(totalLeads)})</Button>
        </div>
      )}

      {adding && !isViewer && <AddLeadsModal campaign={campaign} onClose={() => setAdding(false)} onDone={refresh} />}
      {pathLead && <LeadPathDrawer campaign={campaign} leadId={pathLead} onClose={() => setPathLead(null)} />}
      {moving && !isViewer && <MoveModal campaign={campaign} leadIds={moving} onClose={() => setMoving(null)} onDone={refresh} />}
    </div>
  );
}
