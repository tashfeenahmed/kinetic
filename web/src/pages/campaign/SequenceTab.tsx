import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Braces, ChevronDown, Clock, CornerDownRight, Eye, Loader2, Paperclip, Plus, Save, Send, Trash2, Trophy, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Alert, Badge, Button, Card, Field, Input, Loading, Modal, Popover, Select, Textarea, Toggle, cx, useUi } from '../../components/ui.tsx';
import { AB_DEFAULTS, type Action, type AssetRef, type Campaign, type Step, type Variant, variantLetter } from './types.ts';
import { RuleSummary, StepRulesEditor } from './StepRules.tsx';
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

const varKey = (name: string) => name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '');

const emptyStep = (order: number): Step => ({ email_subject: '', email_body: '', wait_in_days: order === 1 ? 0 : 2, thread_reply: order > 1, active: true, variants: [] });
const EMPTY_STEPS: Step[] = [emptyStep(1)];

function getVariant(step: Step, vi: number): Variant {
  return vi === 0 ? step : step.variants[vi - 1]!;
}

function VariablePicker({ onPick }: { onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const vars = useQuery({ queryKey: ['custom-variables'], queryFn: () => api.get('/api/custom-variables').then((r) => r.data as { id: number; name: string }[]) });
  const closeMenu = useCallback(() => setOpen(false), []);
  return (
    <div className="relative" ref={ref}>
      <Button size="sm" icon={<Braces className="size-3.5" />} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        Insert variable <ChevronDown className="size-3.5" />
      </Button>
      <Popover anchor={ref.current} open={open} onClose={closeMenu} align="right" className="max-h-80 w-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg scroll-thin">
          <div className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Lead & sender</div>
          {BUILTINS.map(([k, label]) => (
            <button key={k} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(k); setOpen(false); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-slate-50">
              <span className="text-slate-700">{label}</span><code className="text-[11px] text-slate-400">{`{${k}}`}</code>
            </button>
          ))}
          {!!vars.data?.length && <div className="mt-1 border-t border-slate-100 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Custom variables</div>}
          {vars.data?.map((v) => (
            <button key={v.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(varKey(v.name)); setOpen(false); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-sm hover:bg-slate-50">
              <span className="truncate text-slate-700">{v.name}</span><code className="ml-2 text-[11px] text-slate-400">{`{${varKey(v.name)}}`}</code>
            </button>
          ))}
      </Popover>
    </div>
  );
}

/** Files attached to the variant: uploaded right away, saved with the sequence. */
function StepAttachments({ files, onChange, readOnly }: { files: AssetRef[]; onChange: (f: AssetRef[]) => void; readOnly?: boolean }) {
  const { toast } = useUi();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(files);
  latest.current = files;
  const add = async (list: FileList | null) => {
    if (readOnly || !list?.length) return;
    setBusy(true);
    try {
      for (const f of Array.from(list)) {
        if (latest.current.length >= 10) { toast('Up to 10 files per email.', 'error'); break; }
        try {
          const a = await uploadAsset(f, 'attachment');
          const next = [...latest.current, { id: a.id, filename: a.filename, size: a.size, content_type: a.content_type }];
          latest.current = next;
          onChange(next);
        } catch (e) { toast(errorMessage(e), 'error'); }
      }
    } finally { setBusy(false); }
  };
  const total = files.reduce((n, f) => n + f.size, 0);
  if (readOnly && files.length === 0) {
    return <span className="text-xs text-slate-400">No attachments</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!readOnly && (
        <>
          <Button size="sm" icon={busy ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />} disabled={busy} onClick={() => ref.current?.click()}>
            {busy ? 'Uploading' : 'Attach files'}
          </Button>
          <input ref={ref} type="file" multiple className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
        </>
      )}
      {files.map((f, i) => (
        <span key={f.id} className="inline-flex items-center gap-1 rounded-md bg-slate-100 py-0.5 pl-2 pr-1 text-xs text-slate-700">
          <a href={`/api/email-assets/${f.id}/download`} className="hover:underline">{f.filename}</a> <span className="text-slate-400">{fmtSize(f.size)}</span>
          {!readOnly && (
            <button onClick={() => onChange(files.filter((_, j) => j !== i))} className="rounded p-0.5 hover:bg-slate-200" aria-label={`Remove ${f.filename}`}><X className="size-3" /></button>
          )}
        </span>
      ))}
      {total > 10 * 1024 * 1024 && <span className="text-xs text-red-600">Attachments are limited to 10 MB in total.</span>}
    </div>
  );
}

type Issue = { code: string; message: string; excerpt?: string };

function Preview({ campaign, step, stepIndex, variant, previousSubject }: { campaign: Campaign; step: Step; stepIndex: number; variant: Variant; previousSubject: string }) {
  const [data, setData] = useState<{ subject: string; text: string; html: string | null; missing_variables: string[]; errors?: Issue[]; warnings?: Issue[]; lead: { email: string }; attachments?: AssetRef[] } | null>(null);
  const [error, setError] = useState('');
  const threaded = stepIndex > 0 && step.thread_reply;
  const fileIds = (variant.attachments ?? []).map((f) => f.id).join(',');
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const r = await api.post(`/api/campaigns/${campaign.id}/preview`, { email_subject: threaded ? previousSubject : variant.email_subject, email_body: variant.email_body, thread_reply: !!threaded, step_order: stepIndex + 1, attachments: fileIds ? fileIds.split(',').map((id) => ({ id: Number(id) })) : [] });
        setData(r.data);
        setError('');
      } catch (e) {
        setError(errorMessage(e));
      }
    }, 450);
    return () => clearTimeout(t);
  }, [campaign.id, variant.email_subject, variant.email_body, threaded, previousSubject, stepIndex, fileIds]);

  return (
    <Card title={<span className="flex items-center gap-2"><Eye className="size-4 text-slate-400" />Preview</span>} description={data ? `As ${data.lead.email} would see it` : 'Rendered with a real lead from this campaign'}>
      {error ? <Alert tone="red">{error}</Alert> : !data ? <Loading label="Rendering…" /> : (
        <div className="space-y-3">
          {data.missing_variables.length > 0 && (
            <Alert tone="yellow" title="Unknown variables">
              {data.missing_variables.map((v) => `{${v}}`).join(', ')} won't be replaced, so emails to leads without them are held back. Add a fallback like {'{'}{data.missing_variables[0]}|there{'}'} or check the spelling.
            </Alert>
          )}
          {!!data.errors?.length && <Alert tone="red" title="This email won't be sent">{data.errors.map((e) => e.message).join(' ')}</Alert>}
          {!!data.warnings?.length && (
            <Alert tone="yellow" title="Pre-send check">
              <ul className="list-disc pl-4">{data.warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
            </Alert>
          )}
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-slate-400">Subject</div>
            <div className="mt-1 text-sm font-medium text-slate-900">{threaded ? `Re: ${data.subject || previousSubject}` : data.subject || <span className="text-slate-400">No subject</span>}</div>
          </div>
          <div className="border-t border-slate-100 pt-3">
            {data.html && data.text.trim() ? <EmailHtml html={data.html} collapseQuotes={false} />
              : <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{data.text || <span className="text-slate-400">Start writing to see a preview.</span>}</div>}
            {threaded && <div className="mt-3 border-l-2 border-slate-200 pl-3 text-xs text-slate-400">Previous email quoted below, as in a normal reply.</div>}
            {!!data.attachments?.length && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {data.attachments.map((f) => (
                  <span key={f.id} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                    <Paperclip className="size-3 text-slate-400" />{f.filename} <span className="text-slate-400">{fmtSize(f.size)}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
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

export function SequenceTab({ campaign }: { campaign: Campaign }) {
  const { me } = useAuth();
  const { isViewer } = useCampaignPermissions();
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const draftKey = sequenceDraftKey(me?.id, me?.current_workspace_id ?? campaign.workspace_id, campaign.id);
  const storedDraft = useSequenceDraft(draftKey);
  const { isSaving, save } = useSaveSequenceDraft(draftKey, campaign.id);

  const seq = useQuery({ queryKey: ['campaign', campaign.id, 'sequence'], queryFn: () => api.get(`/api/campaigns/${campaign.id}/sequence`).then((r) => r.data as { title: string; steps: Step[] }) });
  const activeDraft = !isViewer && storedDraft?.dirty ? storedDraft : undefined;
  const dirty = !!activeDraft;
  const savedSteps = seq.data ? (seq.data.steps.length ? seq.data.steps : EMPTY_STEPS) : null;
  const steps = activeDraft ? activeDraft.steps : savedSteps;

  const [selection, setSelection] = useState<{ key: string; si: number; vi: number }>(() => ({
    key: draftKey,
    si: activeDraft?.si ?? 0,
    vi: activeDraft?.vi ?? 0,
  }));
  const lastSelectionRef = useRef(selection);
  const [testStep, setTestStep] = useState<number | null>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const lastField = useRef<'subject' | 'body'>('body');
  const bodySetter = useRef<(v: string) => void>(() => {});
  const bodyValue = useRef('');
  const img = useImageInsert(bodyRef, () => bodyValue.current, (v) => bodySetter.current(v));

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

  const selectStep = (nextSi: number, nextVi = 0) => {
    setSelection({ key: draftKey, si: nextSi, vi: nextVi });
    if (dirty && !isViewer) updateSequenceDraft(draftKey, { si: nextSi, vi: nextVi });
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
  const updateStep = (patch: Partial<Step>) => update((d) => {
    const s = d[safeSi];
    if (!s) return false;
    Object.assign(s, patch);
  });
  bodyValue.current = variant.email_body;
  bodySetter.current = (v) => updateVariant({ email_body: v });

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-slate-600">
          {steps.length} step{steps.length === 1 ? '' : 's'} · each lead gets them in order and stops when they reply.
        </div>
        {isViewer ? (
          <ReadOnlyNotice action="edit the sequence" />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {dirty && (
              <span className="flex items-center gap-1 text-xs font-medium text-amber-600">
                <span className="size-1.5 rounded-full bg-amber-500" />
                Unsaved changes (not used for sending until saved)
              </span>
            )}
            {dirty && <Button variant="ghost" disabled={isSaving} onClick={discardDraft}>Discard</Button>}
            <Button variant="primary" icon={<Save className="size-4" />} disabled={!dirty || isSaving} loading={isSaving} onClick={onSave}>Save sequence</Button>
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_minmax(0,380px)]">
        {/* Steps list */}
        <div className="space-y-2">
          {steps.map((s, i) => (
            <div key={i}>
              {i > 0 && (
                <div className="flex items-center gap-1.5 py-1.5 pl-4 text-xs text-slate-500">
                  <Clock className="size-3.5" /> Wait {s.wait_in_days} day{s.wait_in_days === 1 ? '' : 's'}
                </div>
              )}
              <button
                onClick={() => selectStep(i, 0)}
                className={cx('w-full rounded-xl border px-4 py-3 text-left transition-colors', i === safeSi ? 'border-brand-500 bg-white ring-1 ring-brand-500' : 'border-slate-200 bg-white hover:bg-slate-50')}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">Step {i + 1}</span>
                  <span className="flex gap-1">
                    {i > 0 && s.thread_reply && <Badge tone="blue">Reply</Badge>}
                    {s.variants.length > 0 && <Badge tone="purple">{s.variants.length + 1} variants</Badge>}
                  </span>
                </div>
                <div className="mt-1 truncate text-[13px] text-slate-500">
                  {i > 0 && s.thread_reply ? <span className="flex items-center gap-1"><CornerDownRight className="size-3" />Same thread</span> : s.email_subject || <span className="italic text-slate-400">No subject</span>}
                </div>
                <RuleSummary branching={s.branching} />
              </button>
            </div>
          ))}
          {!isViewer && <Button className="mt-2 w-full" icon={<Plus className="size-4" />} onClick={addStep}>Add step</Button>}
        </div>

        {/* Editor */}
        <Card padded={false}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-1">
              {[step, ...step.variants].map((v, i) => (
                <button key={i} onClick={() => selectVariant(i)} className={cx('flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium', i === vIndex ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100', !v.active && 'line-through opacity-60')}>
                  Variant {variantLetter(i)}{!!v.id && step.ab_winner_step_id === v.id && <Trophy className="size-3.5 text-amber-500" />}
                </button>
              ))}
              {!isViewer && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={addVariant} title="A/B test this step">Add variant</Button>}
            </div>
            {!isViewer && (
              <div className="flex flex-wrap items-center gap-1">
                <Button size="sm" icon={<Send className="size-3.5" />} disabled={!variant.id || dirty} title={!variant.id || dirty ? 'Save first' : undefined} onClick={() => setTestStep(variant.id!)}>Send test</Button>
                {vIndex > 0 && <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={removeVariant}>Delete variant</Button>}
                {steps.length > 1 && <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => removeStep(safeSi)}>Delete step</Button>}
              </div>
            )}
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            {safeSi > 0 && (
              <div className="grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
                <Field label="Wait before sending" hint="Calendar days after the previous step, in the campaign timezone.">
                  <div className="flex items-center gap-2">
                    <Input type="number" min={0} max={365} className="w-24" disabled={isViewer} value={step.wait_in_days} onChange={(e) => updateStep({ wait_in_days: Math.max(0, Number(e.target.value) || 0) })} />
                    <span className="text-sm text-slate-600">days</span>
                  </div>
                </Field>
                <div className="pt-1">
                  <Toggle disabled={isViewer} checked={step.thread_reply} onChange={(v) => updateStep({ thread_reply: v })} label="Reply in the same thread" description="Sends as “Re:” to the previous email, quoting it." />
                </div>
              </div>
            )}

            {step.variants.length > 0 && (
              <Toggle disabled={isViewer} checked={variant.active} onChange={(v) => updateVariant({ active: v })} label={`Variant ${variantLetter(vIndex)} active`} description="Leads are split evenly across active variants. Compare them in Stats." />
            )}
            {allInactive && <Alert tone="yellow">All variants of this step are off — leads will skip this step.</Alert>}

            <Field label="Subject">
              {threaded ? (
                <div className="flex h-9 items-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-sm text-slate-500">
                  Re: {previousSubject || 'previous subject'}
                </div>
              ) : (
                <Input
                  ref={subjectRef}
                  data-sequence-subject
                  disabled={isViewer}
                  value={variant.email_subject}
                  onFocus={() => (lastField.current = 'subject')}
                  onChange={(e) => updateVariant({ email_subject: e.target.value })}
                  placeholder="{Quick|Short} question, {FIRST_NAME}"
                />
              )}
            </Field>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-700">Body</span>
                {!isViewer && (
                  <div className="flex flex-wrap items-center gap-1">
                    <ImageButton img={img} />
                    <VariablePicker onPick={insertVar} />
                  </div>
                )}
              </div>
              <Textarea
                ref={bodyRef}
                data-sequence-body
                rows={14}
                disabled={isViewer}
                value={variant.email_body}
                onFocus={() => (lastField.current = 'body')}
                onChange={(e) => updateVariant({ email_body: e.target.value })}
                {...(isViewer ? {} : img.textareaProps)}
                placeholder={'Hi {FIRST_NAME},\n\nI noticed {COMPANY} is hiring SDRs…\n\n{SENDER_FIRST_NAME}'}
                className="min-h-72"
              />
              <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-500">
                <AlertTriangle className="mt-px size-3.5 shrink-0 text-slate-400" />
                <span>
                  <code className="rounded bg-slate-100 px-1">{'{FIRST_NAME}'}</code> inserts lead data, <code className="rounded bg-slate-100 px-1">{'{FIRST_NAME|there}'}</code> adds a fallback,
                  {' '}<code className="rounded bg-slate-100 px-1">{'{Hi|Hello|Hey}'}</code> picks one option per lead. Your mailbox signature is added automatically unless you place <code className="rounded bg-slate-100 px-1">{'{SIGNATURE}'}</code>.
                  {' '}Format with Markdown: <code className="rounded bg-slate-100 px-1">**bold**</code>, <code className="rounded bg-slate-100 px-1">_italic_</code>, <code className="rounded bg-slate-100 px-1">[link](https://…)</code>, <code className="rounded bg-slate-100 px-1">- list</code>
                  {campaign.plain_text ? ' (this campaign sends plain text, so the formatting and images are left out; turn off "Send as plain text" in Settings to keep them).' : '. Paste or drop an image to place it in the email.'}
                </span>
              </p>
            </div>

            <div>
              <div className="mb-1.5 text-sm font-medium text-slate-700">Attachments</div>
              <StepAttachments readOnly={isViewer} files={variant.attachments ?? []} onChange={(f) => updateVariant({ attachments: f })} />
            </div>

            {step.variants.length > 0 && (
              <AbTestPanel
                campaign={campaign}
                stepId={step.id}
                config={step.ab_test}
                onConfig={(c) => updateStep({ ab_test: c })}
                dirty={dirty}
                readOnly={isViewer}
                onChanged={() => { qc.invalidateQueries({ queryKey: ['campaign', campaign.id, 'sequence'] }); }}
              />
            )}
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
        </Card>

        {/* Preview */}
        <div className="lg:col-span-2 xl:col-span-1">
          <Preview campaign={campaign} step={step} stepIndex={safeSi} variant={variant} previousSubject={previousSubject} />
        </div>
      </div>

      {testStep && !isViewer && <TestEmailModal campaign={campaign} stepId={testStep} onClose={() => setTestStep(null)} />}
    </div>
  );
}
