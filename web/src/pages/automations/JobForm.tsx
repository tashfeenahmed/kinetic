import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Eye, Lock, Monitor, Pause, Puzzle, Server, Table2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Alert, Badge, Button, Drawer, Field, Input, Select, Textarea, Toggle, cx, useUi } from '../../components/ui.tsx';
import {
  CategoryChip, NetworkIcon, useCompanionStatus, useTableColumns, useTables, splitLines,
  type Job, type Phantom, type PhantomField,
} from './shared.tsx';

type Targets = { mode: 'urls'; text: string } | { mode: 'table'; table_id: number | null; column: string };

function initialValues(p: Phantom, initial?: Record<string, any>) {
  const v: Record<string, any> = {};
  for (const f of p.fields) {
    if (f.type === 'targets') continue;
    v[f.key] = initial?.[f.key] ?? f.default ?? (f.type === 'boolean' ? false : '');
  }
  return v;
}

/** New-automation drawer, generated from the phantom's field schema. */
export function JobForm({ phantom, open, onClose, onCreated, onPairBrowser, initial }: {
  phantom: Phantom | null;
  open: boolean;
  onClose: () => void;
  onCreated?: (job: Job) => void;
  onPairBrowser?: () => void;
  initial?: { name?: string; params?: Record<string, any>; schedule?: 'hourly' | 'daily' | 'weekly' };
}) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const loc = useLocation();
  const qc = useQueryClient();
  const { toast } = useUi();
  const status = useCompanionStatus();
  const [name, setName] = useState('');
  const [values, setValues] = useState<Record<string, any>>({});
  const [targets, setTargets] = useState<Targets>({ mode: 'urls', text: '' });
  const [output, setOutput] = useState<{ mode: 'new' | 'existing'; table_name: string; table_id: number | null }>({ mode: 'new', table_name: '', table_id: null });
  const [schedule, setSchedule] = useState<'' | 'hourly' | 'daily' | 'weekly'>('');
  const [alerts, setAlerts] = useState({ slack: false, slack_channel: '', webhook_url: '' });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!phantom || !open) return;
    setName(initial?.name ?? phantom.label);
    setValues(initialValues(phantom, initial?.params));
    const t = initial?.params?.targets;
    setTargets(t?.table_id ? { mode: 'table', table_id: t.table_id, column: t.column ?? '' } : { mode: 'urls', text: (t?.urls ?? []).join('\n') });
    setOutput({ mode: 'new', table_name: '', table_id: null });
    setSchedule(initial?.schedule ?? (phantom.category === 'monitor' ? 'daily' : ''));
    setAlerts({ slack: false, slack_channel: '', webhook_url: '' });
    setError(null);
  }, [phantom, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string, v: unknown) => setValues((s) => ({ ...s, [k]: v }));

  const buildParams = () => {
    const params: Record<string, any> = {};
    for (const f of phantom!.fields) {
      if (f.type === 'targets') {
        params[f.key] = targets.mode === 'urls' ? { urls: splitLines(targets.text) } : { table_id: targets.table_id, column: targets.column };
      } else if (f.type === 'number') {
        const n = values[f.key];
        if (n !== '' && n != null) params[f.key] = Number(n);
      } else if (values[f.key] !== '' && values[f.key] != null) params[f.key] = values[f.key];
    }
    return params;
  };

  const create = useMutation({
    mutationFn: (start: boolean) => api.post<{ data: Job }>('/api/automations/jobs', {
      phantom: phantom!.id, name: name.trim() || phantom!.label, params: buildParams(),
      ...(output.mode === 'existing' && output.table_id ? { table_id: output.table_id } : { table_name: output.table_name.trim() || undefined }),
      ...(schedule ? { schedule: { every: schedule }, watcher: true } : {}),
      alerts: { ...(alerts.slack ? { slack: true, slack_channel: alerts.slack_channel || undefined } : {}), ...(alerts.webhook_url ? { webhook_url: alerts.webhook_url } : {}) },
      start,
    }),
    onSuccess: (r, start) => {
      void qc.invalidateQueries({ queryKey: ['automations'] });
      void qc.invalidateQueries({ queryKey: ['gtm-tables'] });
      toast(start ? 'Automation started' : 'Saved as draft — review and start it from Run history');
      onCreated?.(r.data);
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  if (!phantom) return null;
  const sends = !!phantom.sends;
  const needsBrowser = phantom.needs_extension || phantom.runner === 'extension';
  const devices = status.data?.devices.length ?? 0;
  const paired = devices > 0;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;
  const readyNow = !paused && (!needsBrowser || (paired && online));
  const needsAi = phantom.id === 'linkedin.ai_post_responder' && phantom.ai_ready === false;
  const aiHref = `/integrations?returnTo=${encodeURIComponent(`${loc.pathname}${loc.search}`)}#ai`;
  const outputColumns = phantom.outputs.map((o) => o.label).join(', ');

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={<span className="flex items-center gap-2.5"><NetworkIcon network={phantom.network} size={28} /> {phantom.label}</span>}
      subtitle={phantom.description}
      actions={<CategoryChip category={phantom.category} />}
    >
      <div className="space-y-5 text-[13.5px]">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={needsBrowser ? 'blue' : 'green'}>
            {needsBrowser ? <><Monitor className="size-3" /> Runs in browser</> : <><Server className="size-3" /> Runs on server</>}
          </Badge>
          {paused ? (
            <Badge tone="yellow"><Pause className="size-3" /> Automations paused</Badge>
          ) : readyNow ? (
            <Badge tone="green"><Check className="size-3" /> Ready now</Badge>
          ) : paired ? (
            <Badge tone="yellow"><Monitor className="size-3" /> Browser offline</Badge>
          ) : (
            <Badge tone="gray"><Puzzle className="size-3" /> Pair browser</Badge>
          )}
        </div>

        {outputColumns && (
          <div className="flex items-start gap-3 rounded-[13px] bg-[#f2f3f5] px-4 py-3">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-white text-[#354fe7]">
              <Table2 className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[12px] font-semibold text-slate-900">Table columns</div>
              <div className="mt-0.5 text-[12.5px] leading-relaxed text-slate-600">{outputColumns}</div>
            </div>
          </div>
        )}

        {isViewer && (
          <Alert tone="yellow" title="Read-only access">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="size-3.5 shrink-0" />
              Ask a workspace admin for Editor access to create or run automations.
            </span>
          </Alert>
        )}

        {paused && status.isSuccess && (
          <Alert
            tone="yellow"
            title="All automations are paused"
            action={<Link to="/automations/limits" onClick={onClose} className="shrink-0 text-[13px] font-medium underline">Resume</Link>}
          >
            New tasks will stay paused until you resume automations on Limits &amp; safety.
          </Alert>
        )}

        {!paused && needsBrowser && status.isSuccess && !paired && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[13px] bg-[#f2f3f5] p-4">
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-slate-900">Pair a browser first</div>
              <p className="mt-0.5 text-[13px] text-slate-600">
                This task runs through your paired Chrome Companion session, at human pace within your limits.
              </p>
            </div>
            {onPairBrowser ? (
              <Button variant="primary" size="sm" icon={<Puzzle className="size-3.5" />} onClick={onPairBrowser}>
                Pair browser
              </Button>
            ) : (
              <Link to="/automations/extension" onClick={onClose}>
                <Button variant="primary" size="sm" icon={<Puzzle className="size-3.5" />}>Pair browser</Button>
              </Link>
            )}
          </div>
        )}

        {!paused && needsBrowser && status.isSuccess && paired && !online && (
          <Alert
            tone="yellow"
            title="Paired browser is offline"
            action={onPairBrowser ? (
              <Button size="sm" onClick={onPairBrowser}>Check browser</Button>
            ) : (
              <Link to="/automations/extension" onClick={onClose} className="shrink-0 text-[13px] font-medium underline">Check browser</Link>
            )}
          >
            You can configure and queue this task now — it will start once Chrome with Kinetic Companion is open.
          </Alert>
        )}

        {needsAi && (
          <Alert
            tone="yellow"
            title="AI provider needed"
            action={<Link to={aiHref} onClick={onClose} className="shrink-0 text-[13px] font-medium underline">Connect AI</Link>}
          >
            Connect an AI key in Integrations so Kinetic can draft comments for your approval queue.
          </Alert>
        )}

        {sends && (
          <Alert tone="yellow" title="This automation acts on your account">
            It sends, follows, likes or comments as you. Daily limits and working hours always apply, and you can save as a draft first.
          </Alert>
        )}

        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} disabled={isViewer} /></Field>

        {phantom.fields.map((f) => f.type === 'targets'
          ? <TargetsInput key={f.key} field={f} value={targets} onChange={setTargets} disabled={isViewer} />
          : <FieldInput key={f.key} field={f} value={values[f.key]} onChange={(v) => set(f.key, v)} aiInstructions={values.ai_instructions} disabled={isViewer} />)}

        <div className="space-y-3 rounded-[13px] bg-[#f2f3f5] p-4">
          <div className="text-[13px] font-semibold text-slate-900">Destination table</div>
          <div className="inline-flex gap-1 rounded-[11px] bg-white/80 p-1">
            {(['new', 'existing'] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={isViewer}
                onClick={() => setOutput((o) => ({ ...o, mode: m }))}
                className={cx(
                  'rounded-[9px] px-3 py-1.5 text-[13px] font-medium transition-colors disabled:opacity-50',
                  output.mode === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900',
                )}
              >
                {m === 'new' ? 'New table' : 'Existing table'}
              </button>
            ))}
          </div>
          {output.mode === 'new'
            ? <Field hint="Columns are created from the results; rows are deduped by the profile/post URL."><Input disabled={isViewer} placeholder={name || phantom.label} value={output.table_name} onChange={(e) => setOutput((o) => ({ ...o, table_name: e.target.value }))} /></Field>
            : <TablePicker value={output.table_id} onChange={(id) => setOutput((o) => ({ ...o, table_id: id }))} disabled={isViewer} />}
        </div>

        {phantom.watchable && (
          <div className="space-y-3 rounded-[13px] bg-[#f2f3f5] p-4">
            <Toggle
              checked={!!schedule}
              disabled={isViewer}
              onChange={(v) => setSchedule(v ? 'daily' : '')}
              label="Watcher mode"
              description="Re-run on a schedule and add only new results to the table."
            />
            {schedule && (
              <>
                <Select value={schedule} disabled={isViewer} onChange={(e) => setSchedule(e.target.value as any)} className="w-48">
                  <option value="hourly">Every hour</option><option value="daily">Every day</option><option value="weekly">Every week</option>
                </Select>
                <Toggle checked={alerts.slack} disabled={isViewer} onChange={(v) => setAlerts((a) => ({ ...a, slack: v }))} label="Slack alert on new results" description="Uses the Slack webhook or bot token from Integrations." />
                {alerts.slack && <Input disabled={isViewer} placeholder="#channel (optional, needs a bot token)" value={alerts.slack_channel} onChange={(e) => setAlerts((a) => ({ ...a, slack_channel: e.target.value }))} />}
                <Field label="Webhook URL (optional)" hint="POSTed with the new results after each run."><Input disabled={isViewer} placeholder="https://…" value={alerts.webhook_url} onChange={(e) => setAlerts((a) => ({ ...a, webhook_url: e.target.value }))} /></Field>
              </>
            )}
          </div>
        )}

        {error && <Alert tone="red">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
          <Button onClick={onClose}>Cancel</Button>
          {!isViewer && (sends || (needsBrowser && !paired)) && (
            <Button loading={create.isPending && create.variables === false} onClick={() => create.mutate(false)}>
              Save as draft
            </Button>
          )}
          {!isViewer && (
            <Button variant="primary" loading={create.isPending && create.variables === true} onClick={() => create.mutate(true)}>
              {sends ? 'Start now' : needsBrowser && (!paired || !online) ? 'Create & queue' : 'Create & run'}
            </Button>
          )}
        </div>
      </div>
    </Drawer>
  );
}

function FieldInput({ field: f, value, onChange, aiInstructions, disabled }: { field: PhantomField; value: any; onChange: (v: any) => void; aiInstructions?: string; disabled?: boolean }) {
  const label = <>{f.label}{f.required && <span className="text-red-500"> *</span>}</>;
  switch (f.type) {
    case 'boolean':
      return <Toggle checked={!!value} disabled={disabled} onChange={onChange} label={f.label} description={f.help} />;
    case 'select':
      return (
        <Field label={label} hint={f.help}>
          <Select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
            {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
      );
    case 'number':
      return <Field label={label} hint={f.help}><Input type="number" disabled={disabled} min={f.min} max={f.max} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="w-40" /></Field>;
    case 'textarea':
      return <Field label={label} hint={f.help}><Textarea rows={3} disabled={disabled} placeholder={f.placeholder} value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></Field>;
    case 'template':
      return <TemplateInput field={f} value={value ?? ''} onChange={onChange} aiInstructions={aiInstructions} disabled={disabled} />;
    default:
      return <Field label={label} hint={f.help}><Input type={f.type === 'url' ? 'url' : 'text'} disabled={disabled} placeholder={f.placeholder} value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></Field>;
  }
}

const SAMPLE_PROFILE = { firstName: 'Alex', lastName: 'Rivera', fullName: 'Alex Rivera', company: 'Northwind', title: 'Head of Growth', location: 'Austin, Texas', headline: 'Head of Growth at Northwind' };

/** Template textarea with a live preview rendered by the server (variables, spintax, AI line). */
export function TemplateInput({ field: f, value, onChange, aiInstructions, label, disabled }: {
  field: Pick<PhantomField, 'label' | 'help' | 'placeholder' | 'max' | 'required'>;
  value: string;
  onChange: (v: string) => void;
  aiInstructions?: string;
  label?: string;
  disabled?: boolean;
}) {
  const [preview, setPreview] = useState<{ text: string; missing: string[]; ai_used: boolean } | null>(null);
  const [aiPreview, setAiPreview] = useState(false);
  const [loading, setLoading] = useState(false);
  const usesAi = /\{ai_message\}/i.test(value);
  useEffect(() => {
    if (!value.trim()) { setPreview(null); return; }
    const t = setTimeout(() => {
      // AI previews cost a call; only when asked.
      const tpl = usesAi && !aiPreview ? value.replace(/\{ai_message\}/gi, '[AI-written line]') : value;
      setLoading(true);
      api.post<{ data: { text: string; missing: string[]; ai_used: boolean } }>('/api/automations/preview-message', { template: tpl, profile: SAMPLE_PROFILE, ai_instructions: aiInstructions || undefined })
        .then((r) => setPreview(r.data)).catch(() => setPreview(null)).finally(() => setLoading(false));
    }, 400);
    return () => clearTimeout(t);
  }, [value, aiPreview, aiInstructions, usesAi]);
  const over = !!f.max && value.length > f.max;
  return (
    <Field label={<>{label ?? f.label}{f.required && <span className="text-red-500"> *</span>}</>} hint={f.help}>
      <Textarea rows={4} disabled={disabled} placeholder={f.placeholder} value={value} onChange={(e) => onChange(e.target.value)} className="font-mono text-[13px]" />
      <div className="mt-1 flex items-center justify-between text-[11.5px] text-slate-400">
        <span>{usesAi && <button type="button" onClick={(e) => { e.preventDefault(); setAiPreview((v) => !v); }} className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900"><Eye className="size-3" />{aiPreview ? 'Hide AI preview' : 'Preview AI line'}</button>}</span>
        {f.max ? <span className={cx(over && 'text-red-600')}>{value.length} / {f.max}</span> : null}
      </div>
      {preview && (
        <div className="mt-2 rounded-[13px] bg-[#f2f3f5] px-3.5 py-2.5 text-[13px] text-slate-700">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Preview for {SAMPLE_PROFILE.fullName}{loading && ' …'}</div>
          <div className="whitespace-pre-wrap">{preview.text}</div>
          {preview.missing.length > 0 && <div className="mt-1 text-[12px] text-amber-700">Unknown variables: {preview.missing.join(', ')}</div>}
        </div>
      )}
    </Field>
  );
}

function TablePicker({ value, onChange, disabled }: { value: number | null; onChange: (id: number | null) => void; disabled?: boolean }) {
  const tables = useTables();
  return (
    <Select value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Choose a table…</option>
      {(tables.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.row_count})</option>)}
    </Select>
  );
}

export function TargetsInput({ field, value, onChange, disabled }: { field: Pick<PhantomField, 'label' | 'placeholder' | 'help' | 'required'>; value: Targets; onChange: (t: Targets) => void; disabled?: boolean }) {
  const cols = useTableColumns(value.mode === 'table' ? value.table_id : null);
  const count = useMemo(() => (value.mode === 'urls' ? splitLines(value.text).length : 0), [value]);
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{field.label}{field.required && <span className="text-red-500"> *</span>}</span>
        <div className="flex gap-1 rounded-[9px] bg-[#f2f3f5] p-0.5 text-[12px]">
          {(['urls', 'table'] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={disabled}
              onClick={() => onChange(m === 'urls' ? { mode: 'urls', text: '' } : { mode: 'table', table_id: null, column: '' })}
              className={cx('rounded-[7px] px-2.5 py-1 font-medium transition-colors disabled:opacity-50', value.mode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900')}
            >
              {m === 'urls' ? 'Paste a list' : 'From a table'}
            </button>
          ))}
        </div>
      </div>
      {value.mode === 'urls' ? (
        <>
          <Textarea rows={5} disabled={disabled} placeholder={field.placeholder} value={value.text} onChange={(e) => onChange({ mode: 'urls', text: e.target.value })} className="font-mono text-[12.5px]" />
          <div className="mt-1 text-xs text-slate-500">{count ? `${count} ${count === 1 ? 'entry' : 'entries'}` : field.help}</div>
        </>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <TablePicker value={value.table_id} disabled={disabled} onChange={(id) => onChange({ mode: 'table', table_id: id, column: '' })} />
          <Select value={value.column} disabled={disabled || !value.table_id} onChange={(e) => onChange({ ...value, column: e.target.value })}>
            <option value="">Column…</option>
            {(cols.data ?? []).map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
          </Select>
          <div className="col-span-2 text-xs text-slate-500">Every non-empty value in the column becomes a target; the row's other columns are available as template variables.</div>
        </div>
      )}
    </div>
  );
}
