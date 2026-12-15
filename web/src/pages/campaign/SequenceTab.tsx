import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Braces, Check, CheckCheck, ChevronDown, Clock3, CornerDownRight, FlaskConical, GitBranch,
  HelpCircle, Loader2, Mail, Paperclip, Plus, RefreshCw, Reply, Send, SlidersHorizontal, Trash2, Trophy, X,
} from 'lucide-react';
import { api, errorMessage, type Paginated } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Alert, Badge, Button, Field, Input, Loading, Modal, Pagination, Popover, Select, Toggle, cx, useUi } from '../../components/ui.tsx';
import { AB_DEFAULTS, type Action, type AssetRef, type Campaign, type Step, type Variant, variantLetter } from './types.ts';
import { hasRules, RuleSummary, StepRulesEditor } from './StepRules.tsx';
import { AbTestPanel } from './AbTestPanel.tsx';
import { EmailHtml, fmtSize, ImageButton, uploadAsset, useImageInsert } from '../inbox/shared.tsx';
import { ReadOnlyNotice, useCampaignPermissions } from './permissions.tsx';
import { buildReturnToUrl } from './launchChecks.ts';
import {
  clearSequenceDraft, getSequenceDraft,
  sequenceDraftKey, setSequenceDraft, updateSequenceDraft, useSequenceDraft, useSaveSequenceDraft,
} from './sequenceDraft.ts';

const BUILTINS = [
  ['FIRST_NAME', 'First name'], ['LAST_NAME', 'Last name'], ['EMAIL', 'Email'], ['COMPANY', 'Company'], ['TITLE', 'Title'],
  ['SENDER_NAME', 'Sender name'], ['SENDER_FIRST_NAME', 'Sender first name'], ['SIGNATURE', 'Sender signature'], ['UNSUBSCRIBE_LINK', 'Unsubscribe link'],
] as const;

const DELAY_PRESETS = [1, 2, 3, 5, 7] as const;

const varKey = (name: string) => name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

const emptyStep = (order: number): Step => ({
  email_subject: '',
  email_body: '',
  wait_in_days: order === 1 ? 0 : 2,
  thread_reply: order > 1,
  active: true,
  variants: [],
});
const EMPTY_STEPS: Step[] = [emptyStep(1)];

function getVariant(step: Step, vi: number): Variant {
  return vi === 0 ? step : step.variants[vi - 1]!;
}

function VariablePicker({ onPick }: { onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const vars = useQuery({
    queryKey: ['custom-variables'],
    queryFn: () => api.get('/api/custom-variables').then((r) => r.data as { id: number; name: string }[]),
  });
  const closeMenu = useCallback(() => setOpen(false), []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-[13px] px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-[#f2f3f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
      >
        <Braces className="size-3.5 text-slate-500" />
        <span>Insert variable</span>
      </button>
      <Popover
        anchor={ref.current}
        open={open}
        onClose={closeMenu}
        align="left"
        className="max-h-80 w-64 overflow-y-auto rounded-[16px] border border-slate-200/80 bg-white py-1.5 shadow-lg scroll-thin"
      >
        <div className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Lead &amp; sender</div>
        {BUILTINS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { onPick(k); setOpen(false); }}
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-[#f2f3f5]"
          >
            <span className="text-slate-800">{label}</span>
            <code className="text-[11px] text-slate-400">{`{${k}}`}</code>
          </button>
        ))}
        {!!vars.data?.length && (
          <div className="mt-1 border-t border-slate-100 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Custom variables
          </div>
        )}
        {vars.data?.map((v) => (
          <button
            key={v.id}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => { onPick(varKey(v.name)); setOpen(false); }}
            className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-[#f2f3f5]"
          >
            <span className="truncate text-slate-800">{v.name}</span>
            <code className="ml-2 text-[11px] text-slate-400">{`{${varKey(v.name)}}`}</code>
          </button>
        ))}
      </Popover>
    </div>
  );
}

function TimelineDelayControl({
  days,
  readOnly,
  onChange,
}: {
  days: number;
  readOnly: boolean;
  onChange: (days: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const label = `Wait ${days} day${days === 1 ? '' : 's'}`;

  if (readOnly) {
    return (
      <div className="flex items-center gap-1.5 py-2 pl-4 text-xs font-medium text-slate-500">
        <Clock3 className="size-3.5 text-slate-400" />
        <span>{label}</span>
      </div>
    );
  }

  return (
    <div className="relative flex items-center py-1.5 pl-3" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Change wait time (${label})`}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-white/80 px-3 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
      >
        <Clock3 className="size-3.5 text-slate-400" />
        <span>{label}</span>
      </button>
      <Popover
        anchor={ref.current}
        open={open}
        onClose={close}
        align="left"
        className="w-64 rounded-[18px] border border-slate-200/80 bg-white p-3.5 shadow-lg"
      >
        <div className="text-xs font-semibold text-slate-900">Wait before sending</div>
        <p className="mt-0.5 text-[11.5px] text-slate-500">Calendar days after the previous step.</p>
        <div className="mt-2.5 flex items-center gap-2">
          <Input
            type="number"
            min={0}
            max={365}
            aria-label="Wait days"
            className="w-24"
            value={days}
            onChange={(e) => onChange(Math.min(365, Math.max(0, Number(e.target.value) || 0)))}
          />
          <span className="text-sm text-slate-600">days</span>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {DELAY_PRESETS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => { onChange(d); setOpen(false); }}
              className={cx(
                'rounded-[10px] px-2.5 py-1 text-xs font-medium transition-colors',
                days === d ? 'bg-[#354fe7] text-white' : 'bg-[#f2f3f5] text-slate-700 hover:bg-slate-200',
              )}
            >
              {d}d
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

function VariantSelector({
  step,
  vIndex,
  readOnly,
  onSelect,
  onAdd,
  onRemove,
  onToggleActive,
}: {
  step: Step;
  vIndex: number;
  readOnly: boolean;
  onSelect: (vi: number) => void;
  onAdd: () => void;
  onRemove: () => void;
  onToggleActive: (active: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const variants = [step, ...step.variants];
  const current = variants[vIndex] ?? step;
  const currentIsWinner = !!current.id && step.ab_winner_step_id === current.id;

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cx(
          'inline-flex min-h-9 items-center gap-1.5 rounded-[13px] px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-[#f2f3f5] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
          !current.active && 'line-through opacity-60',
        )}
      >
        {currentIsWinner && <Trophy className="size-3.5 text-amber-500" />}
        <span>Variant {variantLetter(vIndex)}</span>
        {variants.length > 1 && (
          <span className="rounded-full bg-[#f2f3f5] px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
            {vIndex + 1}/{variants.length}
          </span>
        )}
        <ChevronDown className="size-3.5 text-slate-400" />
      </button>

      <Popover
        anchor={ref.current}
        open={open}
        onClose={close}
        align="right"
        className="w-60 rounded-[16px] border border-slate-200/80 bg-white py-1.5 shadow-lg"
      >
        <div className="px-3 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Variants (A/B test)
        </div>
        {variants.map((v, i) => {
          const winner = !!v.id && step.ab_winner_step_id === v.id;
          return (
            <button
              key={i}
              type="button"
              onClick={() => { onSelect(i); setOpen(false); }}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[#f2f3f5]"
            >
              <span className={cx('flex items-center gap-2 font-medium text-slate-800', !v.active && 'line-through opacity-60')}>
                <span>Variant {variantLetter(i)}</span>
                {winner && <Trophy className="size-3.5 text-amber-500" />}
                {!v.active && <span className="text-xs font-normal text-slate-400">(off)</span>}
              </span>
              {i === vIndex && <Check className="size-4 text-[#354fe7]" />}
            </button>
          );
        })}

        {!readOnly && (
          <>
            {variants.length > 1 && (
              <div className="my-1 border-t border-slate-100 px-3 py-2">
                <Toggle
                  checked={current.active}
                  onChange={onToggleActive}
                  label={`Variant ${variantLetter(vIndex)} active`}
                />
              </div>
            )}
            <div className="mt-1 border-t border-slate-100 pt-1">
              <button
                type="button"
                onClick={() => { setOpen(false); onAdd(); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-[#354fe7] hover:bg-[#f2f3f5]"
              >
                <Plus className="size-4" />
                Add variant
              </button>
              {vIndex > 0 && (
                <button
                  type="button"
                  onClick={() => { setOpen(false); onRemove(); }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                >
                  <X className="size-4" />
                  Delete variant {variantLetter(vIndex)}
                </button>
              )}
            </div>
          </>
        )}
      </Popover>
    </div>
  );
}

type Issue = { code: string; message: string; excerpt?: string };

interface PreviewResponse {
  subject: string;
  text: string;
  html: string | null;
  missing_variables: string[];
  errors?: Issue[];
  warnings?: Issue[];
  lead: { id: number; email: string };
  attachments?: AssetRef[];
}

function PreviewRecipient({ campaignId, onPick, close }: {
  campaignId: number;
  onPick: (id: number) => void;
  close: () => void;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const leads = useQuery({
    queryKey: ['preview-recipients', campaignId, page, search],
    queryFn: () => api.get<Paginated<{ id: number; email: string; company?: string }>>(
      `/api/campaigns/${campaignId}/leads`, { search, page, per_page: 8 },
    ),
  });
  return (
    <Modal open onClose={close} title="Preview for a lead" size="sm">
      <Input autoFocus aria-label="Search campaign leads" placeholder="Search by name, email or company"
        value={search} onChange={(e) => { setPage(1); setSearch(e.target.value); }} />
      {leads.isError ? <Alert tone="red" title="Could not load leads">{errorMessage(leads.error)}</Alert>
        : !leads.data ? <Loading /> : (
          <div className="mt-3">
            {!leads.data.data.length && <p className="text-sm">No matching leads in this campaign.</p>}
            {leads.data.data.map((lead) => (
              <button key={lead.id} type="button" className="block w-full truncate rounded-xl px-3 py-2 text-left text-sm hover:bg-slate-100"
                onClick={() => onPick(lead.id)}>
                {lead.email}{lead.company && <span className="text-slate-600"> · {lead.company}</span>}
              </button>
            ))}
            <Pagination meta={leads.data.meta} onPage={setPage} />
          </div>
        )}
    </Modal>
  );
}

function StepPreview({
  campaign,
  step,
  stepIndex,
  variant,
  variantIndex,
  previousSubject,
}: {
  campaign: Campaign;
  step: Step;
  stepIndex: number;
  variant: Variant;
  variantIndex: number;
  previousSubject: string;
}) {
  const [data, setData] = useState<PreviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [leadId, setLeadId] = useState<number>();
  const threaded = stepIndex > 0 && step.thread_reply;
  const fileIds = (variant.attachments ?? []).map((f) => f.id).join(',');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const run = async () => {
      try {
        const r = await api.post(`/api/campaigns/${campaign.id}/preview`, {
          lead_id: leadId,
          email_subject: threaded ? previousSubject : variant.email_subject,
          email_body: variant.email_body,
          thread_reply: !!threaded,
          step_order: stepIndex + 1,
          attachments: fileIds ? fileIds.split(',').map((id) => ({ id: Number(id) })) : [],
        });
        if (cancelled) return;
        setData(r.data);
        setError('');
      } catch (e) {
        if (cancelled) return;
        setError(errorMessage(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const t = setTimeout(run, reloadTick > 0 ? 0 : 120);
    return () => { cancelled = true; clearTimeout(t); };
  }, [campaign.id, leadId, variant.email_subject, variant.email_body, threaded, previousSubject, stepIndex, fileIds, reloadTick]);

  return (
    <div className="space-y-4 px-5 py-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[13px] bg-[#f2f3f5] px-4 py-2.5 text-sm">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-slate-600">
          {data?.lead.id ? (
            <button type="button" className="flex min-w-0 items-center gap-2 font-semibold" onClick={() => setChoosing(true)}>
              <span className="truncate">Preview for {data.lead.email}</span><ChevronDown className="size-4 shrink-0" />
            </button>
          ) : <span>{data ? 'Preview with sample lead' : 'Email preview'}</span>}
          {choosing && <PreviewRecipient campaignId={campaign.id} close={() => setChoosing(false)}
            onPick={(id) => { setLeadId(id); setChoosing(false); }} />}
          {step.variants.length > 0 && (
            <Badge tone="purple">Variant {variantLetter(variantIndex)}</Badge>
          )}
        </div>
        <button
          type="button"
          onClick={() => setReloadTick((n) => n + 1)}
          disabled={loading}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-50"
        >
          <RefreshCw className={cx('size-3.5', loading && 'animate-spin')} />
          Refresh
        </button>
      </div>

      {error ? (
        <Alert
          tone="red"
          title="Could not render preview"
          action={<Button size="sm" onClick={() => setReloadTick((n) => n + 1)}>Retry</Button>}
        >
          {error}
        </Alert>
      ) : !data ? (
        <Loading label="Rendering preview…" />
      ) : (
        <div className="space-y-4">
          {data.missing_variables.length > 0 && (
            <Alert tone="yellow" title="Unknown variables">
              {data.missing_variables.map((v) => `{${v}}`).join(', ')} won&apos;t be replaced, so emails to leads without them are held back. Add a fallback like {'{'}{data.missing_variables[0]}|there{'}'} or check the spelling.
            </Alert>
          )}
          {!!data.errors?.length && (
            <Alert tone="red" title="This email won't be sent">
              {data.errors.map((e) => e.message).join(' ')}
            </Alert>
          )}
          {!!data.warnings?.length && (
            <Alert tone="yellow" title="Pre-send check">
              <ul className="list-disc pl-4">{data.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
            </Alert>
          )}

          <div className="space-y-3 pt-1">
            <div>
              <div className="text-xs font-medium text-slate-400">Subject</div>
              <h2 className="mt-1 text-lg font-semibold tracking-tight text-slate-900">
                {threaded
                  ? `Re: ${data.subject || previousSubject}`
                  : data.subject || <span className="font-normal text-slate-400">No subject</span>}
              </h2>
            </div>

            <div className="min-h-[200px] border-t border-slate-100 pt-4">
              {data.html && data.text.trim() ? (
                <EmailHtml html={data.html} collapseQuotes={false} />
              ) : (
                <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">
                  {data.text || <span className="text-slate-400">Start writing in Write mode to see a preview.</span>}
                </div>
              )}

              {threaded && (
                <div className="mt-4 border-l-2 border-slate-200 pl-3 text-xs text-slate-400">
                  Previous email quoted below, as in a normal reply.
                </div>
              )}

              {!!data.attachments?.length && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {data.attachments.map((f) => (
                    <span key={f.id} className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#f2f3f5] px-2.5 py-1 text-xs text-slate-700">
                      <Paperclip className="size-3.5 text-slate-400" />
                      <span>{f.filename}</span>
                      <span className="text-slate-400">{fmtSize(f.size)}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TestEmailModal({ campaign, stepId, onClose }: { campaign: Campaign; stepId: number; onClose: () => void }) {
  const { me } = useAuth();
  const { toast } = useUi();
  const [to, setTo] = useState(me?.email ?? '');
  const [sender, setSender] = useState('');
  const senders = useQuery({
    queryKey: ['campaign', campaign.id, 'test-senders'],
    queryFn: async () => {
      const attached = (await api.get(`/api/campaigns/${campaign.id}/sender-emails`)).data as { id: number; email: string; status: string }[];
      if (attached.length) return attached;
      return (await api.get('/api/sender-emails')).data as { id: number; email: string; status: string }[];
    },
  });
  useEffect(() => { if (!sender && senders.data?.[0]) setSender(String(senders.data[0].id)); }, [senders.data, sender]);
  const send = useMutation({
    mutationFn: () => api.post(`/api/campaigns/sequence-steps/${stepId}/test-email`, { sender_email_id: Number(sender), to_email: to }),
    onSuccess: () => { toast(`Test email sent to ${to}`); onClose(); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const connectMailboxHref = buildReturnToUrl('/sender-emails', `/campaigns/${campaign.id}/sender-emails`);
  return (
    <Modal open onClose={onClose} title="Send a test email" description="Uses sample lead data. The subject is prefixed with [Test]." size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" icon={<Send className="size-4" />} disabled={!sender || !to} loading={send.isPending} onClick={() => send.mutate()}>Send test</Button></>}>
      <div className="space-y-4">
        {senders.data && senders.data.length === 0 && (
          <Alert tone="yellow">
            Connect a sender email first.{' '}
            <Link to={connectMailboxHref} className="font-medium underline">Connect a mailbox</Link>
          </Alert>
        )}
        <Field label="Send from">
          <Select value={sender} onChange={(e) => setSender(e.target.value)}>
            {senders.data?.map((s) => <option key={s.id} value={s.id}>{s.email}{s.status !== 'Connected' ? ` (${s.status})` : ''}</option>)}
          </Select>
        </Field>
        <Field label="Send to"><Input type="email" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

type AdvancedPanel = 'followup' | 'conditions' | 'ab' | 'help' | null;

export function SequenceTab({ campaign }: { campaign: Campaign }) {
  const { me } = useAuth();
  const { isViewer } = useCampaignPermissions();
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const draftKey = sequenceDraftKey(me?.id, me?.current_workspace_id ?? campaign.workspace_id, campaign.id);
  const storedDraft = useSequenceDraft(draftKey);
  const { isSaving, save } = useSaveSequenceDraft(draftKey, campaign.id);

  const seq = useQuery({
    queryKey: ['campaign', campaign.id, 'sequence'],
    queryFn: () => api.get(`/api/campaigns/${campaign.id}/sequence`).then((r) => r.data as { title: string; steps: Step[] }),
  });

  const activeDraft = !isViewer && storedDraft?.dirty ? storedDraft : undefined;
  const dirty = !!activeDraft;
  const savedSteps = seq.data ? (seq.data.steps.length ? seq.data.steps : EMPTY_STEPS) : null;
  const steps = activeDraft ? activeDraft.steps : savedSteps;

  const [selection, setSelection] = useState<{ key: string; si: number; vi: number }>(() => ({
    key: draftKey,
    si: activeDraft?.si ?? 0,
    vi: activeDraft?.vi ?? 0,
  }));
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [openPanel, setOpenPanel] = useState<AdvancedPanel>(null);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const lastSelectionRef = useRef(selection);
  const [testStep, setTestStep] = useState<number | null>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const lastField = useRef<'subject' | 'body'>('body');
  const bodySetter = useRef<(v: string) => void>(() => {});
  const bodyValue = useRef('');
  const latestAttachments = useRef<AssetRef[]>([]);
  const img = useImageInsert(bodyRef, () => bodyValue.current, (v) => bodySetter.current(v));

  if (seq.isError && !steps) {
    return (
      <Alert
        tone="red"
        title="Could not load email sequence"
        action={<Button onClick={() => void seq.refetch()} loading={seq.isFetching}>Retry</Button>}
      >
        {errorMessage(seq.error)}
      </Alert>
    );
  }
  if (!steps) return <Loading />;

  const rawSi = activeDraft
    ? activeDraft.si
    : selection.key === draftKey
      ? selection.si
      : lastSelectionRef.current.key === draftKey
        ? lastSelectionRef.current.si
        : 0;
  const rawVi = activeDraft
    ? activeDraft.vi
    : selection.key === draftKey
      ? selection.vi
      : lastSelectionRef.current.key === draftKey
        ? lastSelectionRef.current.vi
        : 0;
  const safeSi = Math.min(Math.max(0, rawSi), Math.max(0, steps.length - 1));
  const step = steps[safeSi] ?? steps[0]!;
  const vIndex = Math.min(Math.max(0, rawVi), step.variants.length);
  lastSelectionRef.current = { key: draftKey, si: safeSi, vi: vIndex };
  const variant = getVariant(step, vIndex);
  const threaded = safeSi > 0 && step.thread_reply;
  const previousSubject = (() => {
    for (let i = safeSi - 1; i >= 0; i--) if (!(i > 0 && steps[i]!.thread_reply)) return steps[i]!.email_subject;
    return '';
  })();
  const allInactive = [step, ...step.variants].every((v) => !v.active);
  const attachments = variant.attachments ?? [];
  const totalAttachmentSize = attachments.reduce((n, f) => n + f.size, 0);
  const stepRuleCount = step.branching?.rules.length ?? 0;
  const stepHasRules = hasRules(step.branching);
  latestAttachments.current = attachments;

  const effectivePanel: AdvancedPanel =
    (openPanel === 'followup' && safeSi === 0) || (openPanel === 'ab' && step.variants.length === 0)
      ? null
      : openPanel;

  const togglePanel = (p: Exclude<AdvancedPanel, null>) => setOpenPanel((cur) => (cur === p ? null : p));

  const selectStep = (nextSi: number, nextVi = 0) => {
    setSelection({ key: draftKey, si: nextSi, vi: nextVi });
    if (dirty && !isViewer) updateSequenceDraft(draftKey, { si: nextSi, vi: nextVi });
    if (nextSi === 0 && openPanel === 'followup') setOpenPanel(null);
  };

  const selectVariant = (nextVi: number) => {
    setSelection({ key: draftKey, si: safeSi, vi: nextVi });
    if (dirty && !isViewer) updateSequenceDraft(draftKey, { vi: nextVi });
  };

  const update = (fn: (draftSteps: Step[]) => boolean | void, nextSel?: { si?: number; vi?: number }) => {
    if (isViewer) return;
    const cur = getSequenceDraft(draftKey);
    const cached = qc.getQueryData<{ title: string; steps: Step[] }>(['campaign', campaign.id, 'sequence'])?.steps;
    const base = cur?.dirty ? cur.steps : (cached?.length ? cached : savedSteps);
    if (!base) return;
    const next = structuredClone(base);
    if (fn(next) === false) return;
    const curSel = cur?.dirty ? cur : (lastSelectionRef.current.key === draftKey ? lastSelectionRef.current : { si: safeSi, vi: vIndex });
    const nextSi = Math.min(Math.max(0, nextSel?.si ?? curSel.si), Math.max(0, next.length - 1));
    const nextVi = Math.min(Math.max(0, nextSel?.vi ?? curSel.vi), next[nextSi]?.variants.length ?? 0);
    setSequenceDraft(draftKey, { steps: next, si: nextSi, vi: nextVi, dirty: true });
    setSelection({ key: draftKey, si: nextSi, vi: nextVi });
  };

  const updateVariant = (patch: Partial<Variant>) => update((d) => {
    const s = d[safeSi];
    if (!s) return false;
    if (vIndex === 0) Object.assign(s, patch);
    else if (s.variants[vIndex - 1]) Object.assign(s.variants[vIndex - 1]!, patch);
    else return false;
  });

  const updateStepAt = (index: number, patch: Partial<Step>) => update((d) => {
    const s = d[index];
    if (!s) return false;
    Object.assign(s, patch);
  });

  const updateStep = (patch: Partial<Step>) => updateStepAt(safeSi, patch);

  bodyValue.current = variant.email_body;
  bodySetter.current = (v) => updateVariant({ email_body: v });

  const uploadAttachments = async (list: FileList | null) => {
    if (isViewer || !list?.length) return;
    setUploadingFiles(true);
    try {
      for (const f of Array.from(list)) {
        if (latestAttachments.current.length >= 10) {
          toast('Up to 10 files per email.', 'error');
          break;
        }
        try {
          const a = await uploadAsset(f, 'attachment');
          const next = [...latestAttachments.current, { id: a.id, filename: a.filename, size: a.size, content_type: a.content_type }];
          latestAttachments.current = next;
          updateVariant({ attachments: next });
        } catch (e) {
          toast(errorMessage(e), 'error');
        }
      }
    } finally {
      setUploadingFiles(false);
    }
  };

  const insertVar = (key: string) => {
    if (isViewer) return;
    const token = `{${key}}`;
    const target = lastField.current === 'subject' && !threaded ? subjectRef.current : bodyRef.current;
    const field = target === subjectRef.current ? 'email_subject' : 'email_body';
    const value = variant[field];
    const start = target?.selectionStart ?? value.length;
    const end = target?.selectionEnd ?? value.length;
    updateVariant({ [field]: value.slice(0, start) + token + value.slice(end) });
    requestAnimationFrame(() => {
      target?.focus();
      target?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const addStep = () => {
    if (isViewer) return;
    const cur = getSequenceDraft(draftKey);
    const nextIndex = (cur?.dirty ? cur.steps : steps).length;
    update((d) => { d.push(emptyStep(d.length + 1)); }, { si: nextIndex, vi: 0 });
    setMode('write');
  };

  const removeStep = async (i: number) => {
    if (isViewer || steps.length === 1) return;
    if (!(await confirm({ title: `Delete step ${i + 1}?`, message: 'Leads who have not reached this step will skip it. Changes apply when you save.', confirmLabel: 'Delete step', danger: true }))) return;
    const nextIndex = Math.max(0, i - 1);
    update((d) => {
      if (d.length <= 1 || i < 0 || i >= d.length) return false;
      d.splice(i, 1);
      // Keep "go to step N" targets pointing at the same emails; jumps to the deleted step continue instead.
      const fix = (a: Action): Action => (a.type !== 'jump' ? a : a.step === i + 1 ? { type: 'continue' } : a.step > i + 1 ? { ...a, step: a.step - 1 } : a);
      for (const s of d) if (s.branching) s.branching = { ...s.branching, else: fix(s.branching.else), rules: s.branching.rules.map((r) => ({ ...r, then: fix(r.then) })) };
    }, { si: nextIndex, vi: 0 });
  };

  const addVariant = () => {
    if (isViewer) return;
    const nextVi = step.variants.length + 1;
    update((d) => {
      const s = d[safeSi];
      if (!s) return false;
      s.variants.push({ email_subject: s.email_subject, email_body: s.email_body, active: true, attachments: [...(s.attachments ?? [])] });
      if (!s.ab_test) s.ab_test = { ...AB_DEFAULTS };
    }, { vi: nextVi });
  };

  const removeVariant = async () => {
    if (isViewer || vIndex === 0) return;
    if (!(await confirm({ title: `Delete variant ${variantLetter(vIndex)}?`, confirmLabel: 'Delete', danger: true }))) return;
    update((d) => {
      const s = d[safeSi];
      if (!s || vIndex - 1 >= s.variants.length) return false;
      s.variants.splice(vIndex - 1, 1);
    }, { vi: vIndex - 1 });
  };

  const discardDraft = () => {
    const targetSteps = savedSteps ?? EMPTY_STEPS;
    const nextSi = Math.min(safeSi, Math.max(0, targetSteps.length - 1));
    const nextVi = Math.min(vIndex, targetSteps[nextSi]?.variants.length ?? 0);
    setSelection({ key: draftKey, si: nextSi, vi: nextVi });
    clearSequenceDraft(draftKey);
  };

  const onSave = () => {
    if (isViewer || isSaving) return;
    setSelection({ key: draftKey, si: safeSi, vi: vIndex });
    void save();
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(205px,25%)_minmax(0,1fr)] lg:items-start lg:gap-6">
      {/* Left column: Sequence timeline */}
      <aside className="min-w-0 space-y-3" aria-label="Email sequence steps">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[15px] font-semibold text-slate-900">Email sequence</h2>
          <span className="text-xs font-medium text-slate-500">
            {steps.length} step{steps.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto py-1 scroll-thin lg:block lg:space-y-1.5 lg:overflow-visible">
          {steps.map((s, i) => {
            const chosen = i === safeSi;
            const stepAllOff = [s, ...s.variants].every((v) => !v.active);
            return (
              <div key={i} className="flex min-w-0 flex-1 items-center gap-2 max-lg:shrink-0 max-lg:grow-0 max-lg:basis-[70%] lg:block">
                {i > 0 && (
                  <TimelineDelayControl
                    days={s.wait_in_days}
                    readOnly={isViewer}
                    onChange={(days) => updateStepAt(i, { wait_in_days: days })}
                  />
                )}
                <button
                  type="button"
                  onClick={() => selectStep(i, 0)}
                  aria-current={chosen ? 'step' : undefined}
                  className={cx(
                    'flex min-w-0 flex-1 items-start gap-2 rounded-[18px] px-3 py-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] lg:w-full lg:gap-3 lg:p-3.5',
                    chosen ? 'bg-[#e8ecfc]' : 'bg-white hover:bg-white/80',
                  )}
                >
                  <span
                    className={cx(
                      'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[12px]',
                      chosen ? 'bg-white text-[#354fe7]' : 'bg-[#f2f3f5] text-slate-600',
                    )}
                  >
                    <Mail className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className={cx('truncate text-sm font-semibold', chosen ? 'text-[#354fe7]' : 'text-slate-900')}>
                        {i === 0 ? 'First email' : `Follow-up ${i}`}
                      </span>
                      <span className="flex shrink-0 items-center gap-1">
                        {stepAllOff && <Badge tone="yellow">Off</Badge>}
                        {s.variants.length > 0 && (
                          <span className="rounded-full bg-white/80 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            {s.variants.length + 1}v
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[13px] text-slate-500">
                      {i > 0 && s.thread_reply ? (
                        <span className="inline-flex items-center gap-1">
                          <CornerDownRight className="size-3 shrink-0" />
                          Same thread
                        </span>
                      ) : s.email_subject ? (
                        s.email_subject
                      ) : (
                        <span className="italic text-slate-400">No subject</span>
                      )}
                    </span>
                    <RuleSummary branching={s.branching} />
                  </span>
                </button>
              </div>
            );
          })}
          {!isViewer && (
          <button
            type="button"
            onClick={addStep}
            className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-[13px] bg-[#e4e6eb] px-2 text-xs font-medium text-slate-900 transition-colors hover:bg-[#dadde4] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7] lg:mt-3 lg:w-full lg:text-sm"
          >
            <Plus className="size-4" />
            Add step
          </button>
          )}
        </div>

        <div className="hidden items-start gap-2 px-1 pt-1 text-xs leading-relaxed text-slate-500 lg:flex">
          <Reply className="mt-0.5 size-3.5 shrink-0 text-slate-400" />
          <span>
            {campaign.stop_on_reply
              ? 'Stop sending when a lead replies.'
              : 'Continues sending if a lead replies (change in Settings).'}
          </span>
        </div>
      </aside>

      {/* Right column: Full-width white borderless editor card */}
      <section className="min-w-0 rounded-[23px] bg-white">
        {/* Card top bar: Step counter + Write/Preview toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-baseline gap-1 text-[15px]">
              <span className="font-semibold text-slate-900">Step {safeSi + 1}</span>
              <span className="text-slate-400">/ {steps.length}</span>
            </div>
            {safeSi > 0 && (
              <span className="rounded-full bg-[#f2f3f5] px-2.5 py-0.5 text-xs font-medium text-slate-600">
                Wait {step.wait_in_days}d · {threaded ? 'Same thread' : 'New subject'}
              </span>
            )}
            {isViewer && <ReadOnlyNotice action="edit the sequence" />}
          </div>

          <div className="inline-flex rounded-[13px] bg-[#f2f3f5] p-1" role="tablist" aria-label="Editor view">
            <button
              type="button"
              role="tab"
              data-sequence-write
              aria-selected={mode === 'write'}
              onClick={() => setMode('write')}
              className={cx(
                'min-h-8 rounded-[10px] px-3.5 text-[13px] font-medium transition-colors',
                mode === 'write' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900',
              )}
            >
              Write
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'preview'}
              onClick={() => setMode('preview')}
              className={cx(
                'min-h-8 rounded-[10px] px-3.5 text-[13px] font-medium transition-colors',
                mode === 'preview' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900',
              )}
            >
              Preview
            </button>
          </div>
        </div>

        {mode === 'preview' ? (
          <StepPreview
            campaign={campaign}
            step={step}
            stepIndex={safeSi}
            variant={variant}
            variantIndex={vIndex}
            previousSubject={previousSubject}
          />
        ) : (
          <div className="space-y-2 pb-4">
            {/* Subject bar: gray panel INSIDE white card */}
            <div className="px-5">
              <div className="flex min-h-12 items-center gap-3 rounded-[13px] bg-[#f2f3f5] px-4 py-2">
                <label htmlFor={`seq-subject-${campaign.id}`} className="shrink-0 text-sm font-medium text-slate-500">
                  Subject
                </label>
                {threaded ? (
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                    <span className="truncate text-sm text-slate-500">
                      Re: {previousSubject || 'previous subject'}
                    </span>
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => updateStep({ thread_reply: false })}
                        className="shrink-0 rounded-[9px] px-2 py-1 text-xs font-medium text-[#354fe7] hover:bg-white"
                      >
                        Custom subject
                      </button>
                    )}
                  </div>
                ) : (
                  <input
                    id={`seq-subject-${campaign.id}`}
                    ref={subjectRef}
                    data-sequence-subject
                    disabled={isViewer}
                    value={variant.email_subject}
                    onFocus={() => (lastField.current = 'subject')}
                    onChange={(e) => updateVariant({ email_subject: e.target.value })}
                    placeholder={safeSi > 0 ? 'Add subject or reply in the same thread' : '{Quick|Short} question, {FIRST_NAME}'}
                    className="min-w-0 flex-1 bg-transparent text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:text-slate-500"
                  />
                )}
              </div>
            </div>

            {/* Formatting / variable / attachments / variant toolbar */}
            <div className="flex flex-wrap items-center gap-1 px-4 pt-1">
              {!isViewer && (
                <>
                  <VariablePicker onPick={insertVar} />
                  <ImageButton img={img} className="min-h-9 rounded-[13px] px-2.5 text-[13px] font-medium text-slate-700 hover:bg-[#f2f3f5]" />
                  <button
                    type="button"
                    disabled={uploadingFiles}
                    onClick={() => attachInputRef.current?.click()}
                    aria-label="Attach files"
                    title="Attach files"
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-[13px] px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-[#f2f3f5] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
                  >
                    {uploadingFiles ? <Loader2 className="size-4 animate-spin text-slate-500" /> : <Paperclip className="size-4 text-slate-500" />}
                    <span className="hidden sm:inline">{uploadingFiles ? 'Uploading…' : 'Attach'}</span>
                    {attachments.length > 0 && (
                      <span className="rounded-full bg-[#f2f3f5] px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
                        {attachments.length}
                      </span>
                    )}
                  </button>
                  <input
                    ref={attachInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => { void uploadAttachments(e.target.files); e.target.value = ''; }}
                  />
                </>
              )}

              <div className="ml-auto flex flex-wrap items-center gap-1">
                <VariantSelector
                  step={step}
                  vIndex={vIndex}
                  readOnly={isViewer}
                  onSelect={selectVariant}
                  onAdd={addVariant}
                  onRemove={() => void removeVariant()}
                  onToggleActive={(active) => updateVariant({ active })}
                />
                {!isViewer && steps.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void removeStep(safeSi)}
                    aria-label={`Delete step ${safeSi + 1}`}
                    title={`Delete step ${safeSi + 1}`}
                    className="inline-flex size-9 items-center justify-center rounded-[13px] text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
            </div>

            {allInactive && (
              <div className="px-5 pt-1">
                <Alert tone="yellow">All variants of this step are off — leads will skip this step.</Alert>
              </div>
            )}

            {/* Inline attachment chips when files exist */}
            {(attachments.length > 0 || totalAttachmentSize > 10 * 1024 * 1024) && (
              <div className="flex flex-wrap items-center gap-2 px-5 pt-1">
                {attachments.map((f, i) => (
                  <span key={f.id} className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#f2f3f5] py-1 pl-2.5 pr-1.5 text-xs text-slate-700">
                    <Paperclip className="size-3 text-slate-400" />
                    <a href={`/api/email-assets/${f.id}/download`} className="font-medium hover:underline">{f.filename}</a>
                    <span className="text-slate-400">{fmtSize(f.size)}</span>
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => updateVariant({ attachments: attachments.filter((_, j) => j !== i) })}
                        className="rounded-md p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                        aria-label={`Remove ${f.filename}`}
                      >
                        <X className="size-3" />
                      </button>
                    )}
                  </span>
                ))}
                {totalAttachmentSize > 10 * 1024 * 1024 && (
                  <span className="text-xs font-medium text-red-600">Attachments are limited to 10 MB in total.</span>
                )}
              </div>
            )}

            {/* Message body */}
            <div className="px-5">
              <textarea
                ref={bodyRef}
                data-sequence-body
                aria-label="Message body"
                rows={12}
                disabled={isViewer}
                value={variant.email_body}
                onFocus={() => (lastField.current = 'body')}
                onChange={(e) => updateVariant({ email_body: e.target.value })}
                {...(isViewer ? {} : img.textareaProps)}
                placeholder={'Write your email…\n\nUse {FIRST_NAME} or {COMPANY} to personalize.'}
                className="min-h-[260px] w-full resize-y bg-transparent py-2 text-[15px] leading-relaxed text-slate-900 placeholder:text-slate-400 focus:outline-none disabled:text-slate-600"
              />
            </div>

            {/* Secondary step controls: Follow-up timing/threading, Conditions, A/B test, Formatting guide */}
            <div className="px-5 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {safeSi > 0 && (
                  <button
                    type="button"
                    onClick={() => togglePanel('followup')}
                    aria-expanded={effectivePanel === 'followup'}
                    className={cx(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-[11px] px-3 py-1 text-xs font-medium transition-colors',
                      effectivePanel === 'followup' ? 'bg-[#e8ecfc] text-[#354fe7]' : 'bg-[#f2f3f5] text-slate-700 hover:bg-slate-200/70',
                    )}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    Follow-up timing &amp; thread
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => togglePanel('conditions')}
                  aria-expanded={effectivePanel === 'conditions'}
                  className={cx(
                    'inline-flex min-h-8 items-center gap-1.5 rounded-[11px] px-3 py-1 text-xs font-medium transition-colors',
                    effectivePanel === 'conditions'
                      ? 'bg-[#e8ecfc] text-[#354fe7]'
                      : stepHasRules
                        ? 'bg-violet-50 text-violet-700 hover:bg-violet-100'
                        : 'bg-[#f2f3f5] text-slate-700 hover:bg-slate-200/70',
                  )}
                >
                  <GitBranch className="size-3.5" />
                  <span>Conditions &amp; branching</span>
                  {stepRuleCount > 0 && (
                    <span className="rounded-full bg-white/80 px-1.5 text-[11px] font-semibold">
                      {stepRuleCount}
                    </span>
                  )}
                </button>

                {step.variants.length > 0 && (
                  <button
                    type="button"
                    onClick={() => togglePanel('ab')}
                    aria-expanded={effectivePanel === 'ab'}
                    className={cx(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-[11px] px-3 py-1 text-xs font-medium transition-colors',
                      effectivePanel === 'ab' ? 'bg-[#e8ecfc] text-[#354fe7]' : 'bg-[#f2f3f5] text-slate-700 hover:bg-slate-200/70',
                    )}
                  >
                    <FlaskConical className="size-3.5" />
                    <span>A/B test</span>
                    {step.ab_winner_step_id && <Trophy className="size-3 text-amber-500" />}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => togglePanel('help')}
                  aria-expanded={effectivePanel === 'help'}
                  className={cx(
                    'inline-flex min-h-8 items-center gap-1.5 rounded-[11px] px-3 py-1 text-xs font-medium transition-colors',
                    effectivePanel === 'help' ? 'bg-[#e8ecfc] text-[#354fe7]' : 'bg-[#f2f3f5] text-slate-600 hover:bg-slate-200/70',
                  )}
                >
                  <HelpCircle className="size-3.5" />
                  <span>Variables &amp; formatting</span>
                </button>
              </div>

              {effectivePanel === 'followup' && safeSi > 0 && (
                <div className="mt-3 grid gap-4 rounded-[16px] bg-[#f2f3f5] p-4 sm:grid-cols-2">
                  <Field label="Wait before sending" hint="Calendar days after the previous step, in the campaign timezone.">
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        min={0}
                        max={365}
                        className="w-24"
                        disabled={isViewer}
                        value={step.wait_in_days}
                        onChange={(e) => updateStep({ wait_in_days: Math.min(365, Math.max(0, Number(e.target.value) || 0)) })}
                      />
                      <span className="text-sm text-slate-600">days</span>
                    </div>
                  </Field>
                  <div className="pt-1">
                    <Toggle
                      disabled={isViewer}
                      checked={step.thread_reply}
                      onChange={(v) => updateStep({ thread_reply: v })}
                      label="Reply in the same thread"
                      description="Sends as “Re:” to the previous email, quoting it."
                    />
                  </div>
                </div>
              )}

              {effectivePanel === 'conditions' && (
                <div className="mt-3">
                  <StepRulesEditor
                    campaign={campaign}
                    branching={step.branching}
                    onChange={(b) => updateStep({ branching: b })}
                    stepIndex={safeSi}
                    stepCount={steps.length}
                    nextWait={steps[safeSi + 1]?.wait_in_days ?? null}
                    readOnly={isViewer}
                  />
                </div>
              )}

              {effectivePanel === 'ab' && step.variants.length > 0 && (
                <div className="mt-3 space-y-3">
                  <div className="rounded-[16px] bg-[#f2f3f5] p-4">
                    <Toggle
                      disabled={isViewer}
                      checked={variant.active}
                      onChange={(v) => updateVariant({ active: v })}
                      label={`Variant ${variantLetter(vIndex)} active`}
                      description="Leads are split evenly across active variants. Compare them in Results."
                    />
                  </div>
                  <AbTestPanel
                    campaign={campaign}
                    stepId={step.id}
                    config={step.ab_test}
                    onConfig={(c) => updateStep({ ab_test: c })}
                    dirty={dirty}
                    readOnly={isViewer}
                    onChanged={() => { qc.invalidateQueries({ queryKey: ['campaign', campaign.id, 'sequence'] }); }}
                  />
                </div>
              )}

              {effectivePanel === 'help' && (
                <div className="mt-3 rounded-[16px] bg-[#f2f3f5] px-4 py-3 text-xs leading-relaxed text-slate-600">
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">{'{FIRST_NAME}'}</code> inserts lead data,{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">{'{FIRST_NAME|there}'}</code> adds a fallback, and{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">{'{Hi|Hello|Hey}'}</code> picks one option per lead. Your mailbox signature is added automatically unless you place{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">{'{SIGNATURE}'}</code>. Format with Markdown:{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">**bold**</code>,{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">_italic_</code>,{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">[link](https://…)</code>,{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-slate-800">- list</code>
                  {campaign.plain_text
                    ? ' (this campaign sends plain text, so formatting and images are omitted; turn off "Send as plain text" in Settings to keep them).'
                    : '. Paste or drop an image to place it in the email.'}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Footer bar: draft status + Send test + Save */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-slate-500">
            {isViewer ? (
              <span>Read-only view</span>
            ) : isSaving ? (
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="size-4 animate-spin text-slate-400" />
                Saving…
              </span>
            ) : dirty ? (
              <>
                <span className="inline-flex items-center gap-2 font-medium text-amber-700">
                  <span className="size-2 rounded-full bg-amber-500" />
                  Unsaved changes
                </span>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={discardDraft}
                  className="text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 hover:text-slate-900 disabled:opacity-50"
                >
                  Discard
                </button>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <CheckCheck className="size-4 text-slate-400" />
                {campaign.status === 'draft' ? 'Draft saved' : 'Sequence saved'}
              </span>
            )}
          </div>

          {!isViewer && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                icon={<Send className="size-3.5" />}
                disabled={!variant.id || dirty}
                title={!variant.id || dirty ? 'Save your draft before sending a test email' : 'Send a test email'}
                onClick={() => setTestStep(variant.id!)}
              >
                Send test
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={!dirty || isSaving}
                loading={isSaving}
                onClick={onSave}
              >
                {campaign.status === 'draft' ? 'Save draft' : 'Save sequence'}
              </Button>
            </div>
          )}
        </div>
      </section>

      {testStep && !isViewer && <TestEmailModal campaign={campaign} stepId={testStep} onClose={() => setTestStep(null)} />}
    </div>
  );
}
