import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Kanban, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../lib/api.ts';
import { fmtNumber, fmtRelative, fullName } from '../lib/format.ts';
import { Page, PageHeader } from '../components/Layout.tsx';
import { Badge, Button, EmptyState, IconButton, Input, Loading, Select, cx, useUi, type Tone } from '../components/ui.tsx';

/**
 * Deals: replies open them (interested → meeting); the rest is moved here by hand.
 * One column per stage; drag a card or use its stage menu.
 */

export const DEAL_STAGES = [
  { id: 'interested', label: 'Interested', tone: 'yellow' },
  { id: 'meeting', label: 'Meeting booked', tone: 'blue' },
  { id: 'proposal', label: 'Proposal sent', tone: 'purple' },
  { id: 'won', label: 'Won', tone: 'green' },
  { id: 'lost', label: 'Lost', tone: 'gray' },
] as const satisfies readonly { id: string; label: string; tone: Tone }[];

type StageId = (typeof DEAL_STAGES)[number]['id'];
const STAGE_IDS = new Set<string>(DEAL_STAGES.map((s) => s.id));
const DAY_PRESETS = [7, 30, 90] as const;

export interface Deal {
  id: number;
  stage: string;
  value: number | null;
  currency: string | null;
  lost_reason: string | null;
  lead: { id: number; email: string; first_name?: string; last_name?: string; company?: string; title?: string };
  campaign_id: number | null;
  campaign_name: string | null;
  stage_changed_at: string;
  meeting_at?: string | null;
  created_at?: string;
}

const money = (v: number | null, cur: string | null) => (v == null ? '' : `${cur ? `${cur} ` : ''}${fmtNumber(v)}`);

function parseStage(v: string | null): StageId | '' {
  if (!v) return '';
  const normalized = v === 'meetings' ? 'meeting' : v;
  return STAGE_IDS.has(normalized) ? (normalized as StageId) : '';
}

function parseDays(v: string | null): number | null {
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 365 ? n : null;
}

function daysLabel(days: number): string {
  return `Last ${days} ${days === 1 ? 'day' : 'days'}`;
}

function withinCutoff(iso: string | null | undefined, cutoffMs: number | null): boolean {
  if (cutoffMs === null) return true;
  if (!iso) return false;
  const ts = Date.parse(iso);
  return !Number.isNaN(ts) && ts >= cutoffMs;
}

function dealInWindow(d: Deal, cutoffMs: number | null, stageOverride?: StageId | ''): boolean {
  const effectiveStage = stageOverride || d.stage;
  if (effectiveStage === 'meeting') return withinCutoff(d.meeting_at ?? d.stage_changed_at, cutoffMs);
  return withinCutoff(d.stage_changed_at, cutoffMs);
}

function buildPipelineParams(stage: StageId | '', days: number | null): URLSearchParams {
  const next = new URLSearchParams();
  if (stage) next.set('stage', stage);
  if (days != null) next.set('days', String(days));
  return next;
}

function useDealUpdate() {
  const qc = useQueryClient();
  const { toast } = useUi();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number } & Partial<Deal>) => api.patch(`/api/deals/${id}`, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['deals'] }); qc.invalidateQueries({ queryKey: ['ws-stats'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
}

export function PipelinePage() {
  const [params, setParams] = useSearchParams();
  const stage = parseStage(params.get('stage'));
  const days = parseDays(params.get('days'));

  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const deals = useQuery({ queryKey: ['deals'], queryFn: () => api.get('/api/deals').then((r) => r.data as Deal[]) });
  const update = useDealUpdate();
  const [over, setOver] = useState<string | null>(null);
  const remove = async (d: Deal) => {
    if (!(await confirm({ title: 'Delete this deal?', message: `The deal with ${d.lead.company || fullName(d.lead)} is removed. The lead and its replies stay.`, confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/api/deals/${d.id}`).then(() => qc.invalidateQueries({ queryKey: ['deals'] })).catch((e) => toast(errorMessage(e), 'error'));
  };

  const setFilter = (next: { stage?: StageId | ''; days?: number | null }) => {
    const nextStage = next.stage !== undefined ? next.stage : stage;
    const nextDays = next.days !== undefined ? next.days : days;
    setParams(buildPipelineParams(nextStage, nextDays), { replace: false });
  };

  const clearFilters = () => setParams(new URLSearchParams(), { replace: false });

  const all = deals.data ?? [];
  const cutoff = useMemo(() => (days != null ? Date.now() - days * 86_400_000 : null), [days, deals.dataUpdatedAt]);
  const windowDeals = useMemo(() => all.filter((d) => dealInWindow(d, cutoff)), [all, cutoff]);
  const visibleDeals = useMemo(
    () => (stage ? all.filter((d) => d.stage === stage && dealInWindow(d, cutoff, stage)) : windowDeals),
    [all, stage, cutoff, windowDeals],
  );
  const progressedMeetings = useMemo(
    () => (stage === 'meeting' ? all.filter((d) => d.stage !== 'meeting' && !!d.meeting_at && withinCutoff(d.meeting_at, cutoff)).length : 0),
    [all, stage, cutoff],
  );

  const selectedStageMeta = stage ? DEAL_STAGES.find((s) => s.id === stage) ?? null : null;
  const filtered = Boolean(stage || days != null);
  const wonValue = windowDeals.filter((d) => d.stage === 'won').reduce((n, d) => n + (d.value ?? 0), 0);
  const focusedValue = visibleDeals.reduce((n, d) => n + (d.value ?? 0), 0);

  return (
    <Page wide>
      <PageHeader
        title="Pipeline"
        subtitle="Deals start when a lead replies with interest or asks for a meeting. Move them along as they progress."
        actions={all.length > 0 ? (
          <Select
            aria-label="Time window"
            value={days != null ? String(days) : ''}
            onChange={(e) => setFilter({ days: e.target.value ? Number(e.target.value) : null })}
            className="w-40"
          >
            <option value="">Any time</option>
            {days != null && !(DAY_PRESETS as readonly number[]).includes(days) && (
              <option value={String(days)}>{daysLabel(days)}</option>
            )}
            {DAY_PRESETS.map((d) => <option key={d} value={String(d)}>{daysLabel(d)}</option>)}
          </Select>
        ) : undefined}
      />
      {deals.isLoading ? <Loading /> : !all.length ? (
        <div className="panel-card rounded-[23px] bg-white">
          <EmptyState icon={<Kanban className="size-5" />} title="No deals yet" description="When a lead says they're interested or asks for a meeting, a deal appears here. You can also open one from a conversation in the Master Inbox." />
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by stage">
              <button
                type="button"
                onClick={() => setFilter({ stage: '' })}
                className={cx(
                  'inline-flex h-9 items-center gap-1.5 rounded-[13px] px-3.5 text-[13px] font-semibold transition-colors',
                  !stage ? 'bg-[#354fe7] text-white' : 'bg-white text-slate-700 hover:bg-[#e4e6ec] hover:text-slate-900',
                )}
              >
                All stages
                <span className={cx('tabular-nums text-[11.5px]', !stage ? 'text-white/80' : 'text-slate-400')}>{windowDeals.length}</span>
              </button>
              {DEAL_STAGES.map((s) => {
                const count = all.filter((d) => d.stage === s.id && dealInWindow(d, cutoff, s.id)).length;
                const active = stage === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setFilter({ stage: active ? '' : s.id })}
                    className={cx(
                      'inline-flex h-9 items-center gap-1.5 rounded-[13px] px-3.5 text-[13px] font-semibold transition-colors',
                      active ? 'bg-[#354fe7] text-white' : 'bg-white text-slate-700 hover:bg-[#e4e6ec] hover:text-slate-900',
                    )}
                  >
                    {s.label}
                    <span className={cx('tabular-nums text-[11.5px]', active ? 'text-white/80' : 'text-slate-400')}>{count}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-sm text-slate-500">
              {windowDeals.filter((d) => d.stage !== 'won' && d.stage !== 'lost').length} open · {windowDeals.filter((d) => d.stage === 'won').length} won{wonValue ? ` (${fmtNumber(wonValue)})` : ''}
            </p>
          </div>

          {filtered && (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-[17px] bg-white px-4 py-2.5 text-[13px]">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Filtered</span>
              {selectedStageMeta && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f2f3f5] px-2.5 py-0.5 font-medium text-slate-800">
                  {selectedStageMeta.label}
                  <button type="button" onClick={() => setFilter({ stage: '' })} aria-label={`Remove ${selectedStageMeta.label} filter`} className="rounded-full p-0.5 text-slate-400 hover:bg-[#e4e6ec] hover:text-slate-700">
                    <X className="size-3" />
                  </button>
                </span>
              )}
              {days != null && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#f2f3f5] px-2.5 py-0.5 font-medium text-slate-800">
                  {daysLabel(days)}
                  <button type="button" onClick={() => setFilter({ days: null })} aria-label={`Remove ${daysLabel(days)} filter`} className="rounded-full p-0.5 text-slate-400 hover:bg-[#e4e6ec] hover:text-slate-700">
                    <X className="size-3" />
                  </button>
                </span>
              )}
              <span className="ml-auto flex flex-wrap items-center gap-2 text-slate-500">
                <span className="tabular-nums">
                  {visibleDeals.length} {visibleDeals.length === 1 ? 'deal' : 'deals'}
                  {focusedValue > 0 ? ` · ${fmtNumber(focusedValue)}` : ''}
                  {progressedMeetings > 0 ? ` · ${progressedMeetings} progressed past Meeting` : ''}
                </span>
                <button type="button" onClick={clearFilters} className="font-medium text-brand-600 hover:text-brand-700 hover:underline">
                  Clear
                </button>
              </span>
            </div>
          )}

          {selectedStageMeta ? (
            <section
              onDragOver={(e) => { e.preventDefault(); setOver(selectedStageMeta.id); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const id = Number(e.dataTransfer.getData('text/deal'));
                const d = all.find((x) => x.id === id);
                if (d && d.stage !== selectedStageMeta.id) update.mutate({ id, stage: selectedStageMeta.id });
              }}
              className={cx('flex min-h-40 flex-col rounded-[23px] p-3.5 transition-colors', over === selectedStageMeta.id ? 'bg-[#e8edff] ring-2 ring-[#354fe7]/50' : 'bg-[#e8eaef]/70')}
            >
              <header className="mb-3 flex items-center justify-between px-1">
                <span className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-800">
                  <Badge tone={selectedStageMeta.tone} dot>{selectedStageMeta.label}</Badge>
                  <span className="tabular-nums text-slate-500">{visibleDeals.length}</span>
                </span>
                {focusedValue > 0 && <span className="text-xs font-medium text-slate-500">{fmtNumber(focusedValue)}</span>}
              </header>
              {visibleDeals.length === 0 ? (
                <div className="panel-card rounded-[18px] bg-white">
                  <EmptyState
                    icon={<Kanban className="size-5" />}
                    title={`No ${selectedStageMeta.label.toLowerCase()} deals`}
                    description={days != null ? `No deals in ${selectedStageMeta.label} in the ${daysLabel(days).toLowerCase()}.` : `There are no deals in ${selectedStageMeta.label} right now.`}
                    action={<Button size="sm" onClick={clearFilters}>Show all stages</Button>}
                  />
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleDeals.map((d) => <DealCard key={d.id} deal={d} onRemove={() => remove(d)} />)}
                </div>
              )}
            </section>
          ) : (
            <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
              {DEAL_STAGES.map((s) => {
                const items = all.filter((d) => d.stage === s.id && dealInWindow(d, cutoff, s.id));
                const total = items.reduce((n, d) => n + (d.value ?? 0), 0);
                return (
                  <section key={s.id}
                    onDragOver={(e) => { e.preventDefault(); setOver(s.id); }} onDragLeave={() => setOver(null)}
                    onDrop={(e) => { e.preventDefault(); setOver(null); const id = Number(e.dataTransfer.getData('text/deal')); const d = all.find((x) => x.id === id); if (d && d.stage !== s.id) update.mutate({ id, stage: s.id }); }}
                    className={cx('flex min-h-40 flex-col rounded-[23px] p-2.5 transition-colors', over === s.id ? 'bg-[#e8edff] ring-2 ring-[#354fe7]/50' : 'bg-[#e8eaef]/70')}>
                    <header className="mb-2.5 flex items-center justify-between px-1.5 pt-1">
                      <span className="flex items-center gap-2 text-[13px] font-semibold text-slate-800"><Badge tone={s.tone} dot>{s.label}</Badge><span className="text-slate-500">{items.length}</span></span>
                      {total > 0 && <span className="text-xs font-medium text-slate-500">{fmtNumber(total)}</span>}
                    </header>
                    <div className="flex flex-col gap-2.5">
                      {items.map((d) => <DealCard key={d.id} deal={d} onRemove={() => remove(d)} />)}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </Page>
  );
}

function DealCard({ deal: d, onRemove }: { deal: Deal; onRemove: () => void }) {
  const update = useDealUpdate();
  const save = (field: 'value' | 'currency' | 'lost_reason', raw: string) => {
    const v = field === 'value' ? (raw.trim() === '' ? null : Number(raw)) : raw.trim() || null;
    if (field === 'value' && v !== null && Number.isNaN(v)) return;
    if (v !== (d[field] ?? null)) update.mutate({ id: d.id, [field]: v });
  };
  return (
    <article draggable onDragStart={(e) => e.dataTransfer.setData('text/deal', String(d.id))}
      className="panel-card cursor-grab rounded-[18px] bg-white p-3.5 active:cursor-grabbing">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold text-slate-900">{d.lead.company || fullName(d.lead)}</div>
          <div className="truncate text-xs text-slate-500">{d.lead.company ? fullName(d.lead) : d.lead.title || ''}</div>
        </div>
        <IconButton label="Delete deal" onClick={onRemove}><Trash2 className="size-3.5" /></IconButton>
      </div>
      {d.campaign_name && <Link to={`/campaigns/${d.campaign_id}`} className="mt-1 block truncate text-xs text-slate-500 hover:text-brand-600">{d.campaign_name}</Link>}
      <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_4rem] gap-1.5">
        <Input key={`v${d.value}`} type="number" min={0} placeholder="Value" defaultValue={d.value ?? ''} onBlur={(e) => save('value', e.target.value)} className="h-8 text-[13px]" aria-label="Deal value" />
        <Input key={`c${d.currency}`} placeholder="EUR" defaultValue={d.currency ?? ''} onBlur={(e) => save('currency', e.target.value)} className="h-8 text-[13px]" aria-label="Currency" />
      </div>
      {d.stage === 'lost' && (
        <Input key={`l${d.lost_reason}`} placeholder="Why was it lost?" defaultValue={d.lost_reason ?? ''} onBlur={(e) => save('lost_reason', e.target.value)} className="mt-1.5 h-8 text-[13px]" aria-label="Lost reason" />
      )}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <Select value={d.stage} onChange={(e) => update.mutate({ id: d.id, stage: e.target.value })} className="h-8 w-auto text-[12.5px]" aria-label="Stage">
          {DEAL_STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </Select>
        <span className="shrink-0 text-[11.5px] text-slate-400" title="Last stage change">{fmtRelative(d.stage_changed_at)}</span>
      </div>
    </article>
  );
}

/** Small stage picker for a lead (used in the inbox conversation header). */
export function DealPicker({ leadId }: { leadId: number }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const deal = useQuery({ queryKey: ['deals', 'lead', leadId], queryFn: () => api.get('/api/deals', { lead_id: leadId }).then((r) => (r.data as Deal[])[0] ?? null) });
  const set = useMutation({
    mutationFn: (stage: string) => (deal.data ? api.patch(`/api/deals/${deal.data.id}`, { stage }) : api.post('/api/deals', { lead_id: leadId, stage })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['deals'] }); qc.invalidateQueries({ queryKey: ['ws-stats'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  if (deal.isLoading) return null;
  const d = deal.data;
  return (
    <span className="flex items-center gap-1.5">
      <span className="text-slate-500">Deal:</span>
      <Select value={d?.stage ?? ''} onChange={(e) => e.target.value && set.mutate(e.target.value)} className="h-7 w-auto py-0 text-[12.5px]" aria-label="Deal stage">
        {!d && <option value="">No deal</option>}
        {DEAL_STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </Select>
      {d?.value != null && <span className="text-slate-600">{money(d.value, d.currency)}</span>}
    </span>
  );
}
