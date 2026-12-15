import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, ChevronRight, Info } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Badge, Button, Field, Input, Modal, Select, Textarea, Toggle, useUi } from '../../components/ui.tsx';
import { useGtmTables } from '../../gtm/lib/queries.ts';
import {
  buildSearchPreview,
  cleanParamsForSubmit,
  FALLBACK_SOURCES,
  getExtraAdvancedKeys,
  getSourceSchema,
  hasStructuredListValue,
  isPlainObject,
  PARAM_HINTS,
  parsePrefillQuery,
  readFieldValue,
  SCHEDULE_LABELS,
  transferParamsOnSourceChange,
  updateFieldInParams,
  validateSourceParams,
  type SourceFieldSpec,
} from './sourceParams.ts';

export { PARAM_HINTS, SCHEDULE_LABELS };

export interface SearchDraft {
  name: string;
  source: string;
  params: Record<string, unknown>;
  max_results?: number;
}

export interface SavedSearchRecord {
  id: number;
  name: string;
  source: string;
  source_label: string;
  params: Record<string, unknown>;
  table_id: number | null;
  table_name: string | null;
  schedule: string;
  next_run_at: string | null;
  apply_exclusions?: boolean;
  alert?: { kind?: 'slack' | 'webhook'; channel?: string; webhookUrl?: string; url?: string };
  max_results: number;
}

interface SourceOption {
  id: string;
  label: string;
  ready: boolean;
}

/**
 * Create or edit a saved search ("watcher") with plain fields for every supported source,
 * Advanced JSON under a disclosure, validation, and a one-sentence run/destination preview.
 */
export function SaveSearchModal({
  open,
  onClose,
  draft,
  editing,
  prefillQuery,
  sources,
  aiReady,
  editParams = false,
}: {
  open: boolean;
  onClose: () => void;
  draft?: SearchDraft;
  editing?: SavedSearchRecord | null;
  prefillQuery?: string;
  sources?: SourceOption[];
  aiReady?: boolean;
  editParams?: boolean;
}) {
  const sourceList = sources?.length ? sources : FALLBACK_SOURCES;

  const [name, setName] = useState('');
  const [source, setSource] = useState('google_maps');
  const [paramsObj, setParamsObj] = useState<Record<string, unknown>>({});
  const [jsonText, setJsonText] = useState('{}');
  const [jsonErr, setJsonErr] = useState('');
  const [rawListText, setRawListText] = useState<Record<string, string>>({});
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [maxResults, setMaxResults] = useState('100');
  const [schedule, setSchedule] = useState('daily');
  const [tableId, setTableId] = useState('');
  const [alertKind, setAlertKind] = useState('');
  const [alertTarget, setAlertTarget] = useState('');
  const [excl, setExcl] = useState(true);
  const [runNow, setRunNow] = useState(true);
  const [prefillNote, setPrefillNote] = useState('');
  const [sourceNotice, setSourceNotice] = useState<{ fromSource: string; fromLabel: string; dropped: string[] } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const draftsBySourceRef = useRef<Record<string, Record<string, unknown>>>({});
  const tables = useGtmTables();
  const qc = useQueryClient();
  const { toast } = useUi();
  const navigate = useNavigate();

  const isEditing = !!editing;
  const canEditParams = editParams || isEditing;

  useEffect(() => {
    if (!open) return;
    draftsBySourceRef.current = {};
    setRawListText({});
    setJsonErr('');
    setSourceNotice(null);
    setSubmitted(false);
    setErr('');
    setAdvancedOpen(false);

    if (editing) {
      const p = isPlainObject(editing.params) ? { ...editing.params } : {};
      setName(editing.name);
      setSource(editing.source);
      setParamsObj(p);
      setJsonText(JSON.stringify(p, null, 2));
      setMaxResults(String(editing.max_results ?? 100));
      setSchedule(editing.schedule ?? 'off');
      setTableId(editing.table_id ? String(editing.table_id) : '');
      const ak = editing.alert?.kind ?? '';
      setAlertKind(ak);
      setAlertTarget(
        ak === 'slack'
          ? (editing.alert?.channel ?? '')
          : ak === 'webhook'
            ? (editing.alert?.url ?? editing.alert?.webhookUrl ?? '')
            : '',
      );
      setExcl(editing.apply_exclusions ?? true);
      setRunNow(false);
      setPrefillNote('');
      return;
    }

    const trimmedPrefill = prefillQuery?.trim() ?? '';
    if (trimmedPrefill) {
      const parsed = parsePrefillQuery(trimmedPrefill);
      const chosen = sourceList.find((s) => s.id === parsed.source);
      const safeSource = chosen && !chosen.ready ? 'google_maps' : parsed.source;
      const safeParams = safeSource === parsed.source ? parsed.params : { query: trimmedPrefill };
      setName(parsed.name);
      setSource(safeSource);
      setParamsObj(safeParams);
      setJsonText(JSON.stringify(safeParams, null, 2));
      setMaxResults('100');
      setSchedule('daily');
      setTableId('');
      setAlertKind('');
      setAlertTarget('');
      setExcl(true);
      setRunNow(true);
      setPrefillNote(trimmedPrefill);
      return;
    }

    const p = isPlainObject(draft?.params) ? { ...draft.params } : {};
    setName(draft?.name ?? '');
    setSource(draft?.source || 'google_maps');
    setParamsObj(p);
    setJsonText(JSON.stringify(p, null, 2));
    setMaxResults(String(draft?.max_results ?? 100));
    setSchedule('daily');
    setTableId('');
    setAlertKind('');
    setAlertTarget('');
    setExcl(true);
    setRunNow(true);
    setPrefillNote('');
    // Reset only when the modal opens (or switches target search), so typing isn't undone by parent re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id, prefillQuery]);

  const schema = useMemo(() => getSourceSchema(source), [source]);
  const extraAdvancedKeys = useMemo(() => getExtraAdvancedKeys(source, paramsObj), [source, paramsObj]);
  const selectedSource = useMemo(() => sourceList.find((s) => s.id === source), [sourceList, source]);
  const sourceLabel = selectedSource?.label ?? editing?.source_label ?? source;

  const selectedTableName = useMemo(() => {
    if (!tableId) return null;
    const found = tables.data?.find((t) => String(t.id) === tableId);
    if (found) return found.name;
    if (editing && editing.table_id && String(editing.table_id) === tableId) return editing.table_name;
    return null;
  }, [tableId, tables.data, editing]);

  const validation = useMemo(() => validateSourceParams(source, paramsObj), [source, paramsObj]);
  const maxResultsNum = Number(maxResults);
  const nameError = !name.trim() ? 'Give this search a name.' : undefined;
  const sourceError = !source
    ? 'Choose a source.'
    : !isEditing && selectedSource && !selectedSource.ready
      ? 'This source needs an API key on Integrations before you can save it.'
      : undefined;
  const maxResultsError = !maxResults.trim() || !Number.isFinite(maxResultsNum) || !Number.isInteger(maxResultsNum) || maxResultsNum < 1 || maxResultsNum > 2000
    ? 'Enter a whole number between 1 and 2,000.'
    : undefined;
  const alertError = alertKind === 'webhook' && (!alertTarget.trim() || !/^https?:\/\//i.test(alertTarget.trim()))
    ? 'Enter a valid http:// or https:// webhook URL.'
    : undefined;

  const previewText = useMemo(
    () => buildSearchPreview({
      source,
      sourceLabel,
      params: paramsObj,
      schedule,
      nextRunAt: editing?.next_run_at,
      scheduleChanged: isEditing ? schedule !== editing?.schedule : true,
      runNow,
      isEditing,
      tableName: selectedTableName,
      searchName: name,
      applyExclusions: excl,
      alertKind,
    }),
    [source, sourceLabel, paramsObj, schedule, editing?.next_run_at, editing?.schedule, runNow, isEditing, selectedTableName, name, excl, alertKind],
  );

  function handleSourceChange(nextSource: string) {
    if (nextSource === source) return;
    draftsBySourceRef.current[source] = paramsObj;
    const prevLabel = (sourceList.find((s) => s.id === source)?.label ?? source).replace(/\s*\([^)]*\)\s*$/, '');
    const { nextParams, unmappedKeys } = transferParamsOnSourceChange(
      source,
      nextSource,
      paramsObj,
      draftsBySourceRef.current[nextSource],
    );
    setSource(nextSource);
    setParamsObj(nextParams);
    setJsonText(JSON.stringify(nextParams, null, 2));
    setJsonErr('');
    setRawListText({});
    setSourceNotice(unmappedKeys.length ? { fromSource: source, fromLabel: prevLabel, dropped: unmappedKeys } : null);
  }

  function handleFieldChange(field: SourceFieldSpec, value: string) {
    if (field.kind === 'list') {
      setRawListText((prev) => ({ ...prev, [field.key]: value }));
    }
    const next = updateFieldInParams(paramsObj, field, value);
    setParamsObj(next);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonErr('');
    setErr('');
  }

  function handleJsonChange(text: string) {
    setJsonText(text);
    setRawListText({});
    setErr('');
    if (!text.trim()) {
      setParamsObj({});
      setJsonErr('');
      return;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (!isPlainObject(parsed)) {
        setJsonErr('Parameters must be a JSON object, e.g. {"query": "…"}.');
        return;
      }
      setParamsObj(parsed);
      setJsonErr('');
    } catch {
      setJsonErr('Invalid JSON — check quotes, commas and braces.');
    }
  }

  async function save() {
    setSubmitted(true);
    setErr('');

    if (jsonErr) {
      setAdvancedOpen(true);
      setErr('Fix the JSON syntax error under Advanced before saving.');
      return;
    }

    const hasParamErrors = canEditParams && (Object.keys(validation.fieldErrors).length > 0 || !!validation.formError);
    if (nameError || sourceError || maxResultsError || alertError || hasParamErrors) {
      setErr(validation.formError ?? 'Fill in the required fields before saving.');
      return;
    }

    setBusy(true);
    try {
      const cleaned = cleanParamsForSubmit(paramsObj);
      const alert = alertKind === 'slack'
        ? { kind: 'slack' as const, channel: alertTarget.trim() || undefined }
        : alertKind === 'webhook'
          ? { kind: 'webhook' as const, url: alertTarget.trim() }
          : {};

      if (isEditing && editing) {
        await api.patch(`/api/saved-searches/${editing.id}`, {
          name: name.trim(),
          params: cleaned,
          max_results: maxResultsNum,
          schedule,
          apply_exclusions: excl,
          alert,
          table_id: tableId ? Number(tableId) : null,
        });
        await qc.invalidateQueries({ queryKey: ['saved-searches'] });
        onClose();
        toast('Saved search updated');
      } else {
        const r = await api.post<{ id: number; run?: { table_id: number | null; new_count: number; status: string; error?: string } }>('/api/saved-searches', {
          name: name.trim(),
          source,
          params: cleaned,
          max_results: maxResultsNum,
          schedule,
          apply_exclusions: excl,
          alert,
          run_now: runNow,
          table_id: tableId ? Number(tableId) : null,
        });
        await qc.invalidateQueries({ queryKey: ['saved-searches'] });
        await qc.invalidateQueries({ queryKey: ['gtm-tables'] });
        onClose();
        if (r.run?.status === 'error') toast(`Saved, but the first run failed: ${r.run.error}`, 'error');
        else if (r.run?.table_id) { toast(`Saved · ${r.run.new_count} rows added`); navigate(`/tables/${r.run.table_id}`); }
        else toast('Search saved');
      }
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function renderField(field: SourceFieldSpec) {
    if (field.showWhen && !field.showWhen(paramsObj)) return null;
    const structuredList = hasStructuredListValue(paramsObj, field);
    const value = field.kind === 'list' && field.key in rawListText
      ? rawListText[field.key]!
      : readFieldValue(paramsObj, field);
    const fieldError = submitted ? validation.fieldErrors[field.key] : undefined;
    const geoHint = source === 'google_maps' && field.key === 'location' && (paramsObj.bbox || paramsObj.center)
      ? 'Using custom map coordinates from Advanced JSON.'
      : field.hint;
    const labelNode = field.required
      ? <>{field.label} <span className="text-red-500" aria-hidden="true">*</span></>
      : field.label;

    return (
      <Field
        key={`${source}:${field.key}`}
        label={labelNode}
        hint={structuredList ? 'Structured seeds are set in Advanced JSON. Editing here replaces them with plain text.' : geoHint}
        error={fieldError}
        className={field.half ? '' : 'sm:col-span-2'}
      >
        {field.kind === 'select' ? (
          <Select value={value} onChange={(e) => handleFieldChange(field, e.target.value)}>
            {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        ) : field.kind === 'table' ? (
          <Select value={value} onChange={(e) => handleFieldChange(field, e.target.value)}>
            <option value="">None</option>
            {tables.data?.map((t) => <option key={t.id} value={String(t.id)}>{t.name} ({t.row_count})</option>)}
          </Select>
        ) : field.kind === 'number' ? (
          <Input
            type="number"
            min={field.min}
            max={field.max}
            invalid={!!fieldError}
            value={value}
            onChange={(e) => handleFieldChange(field, e.target.value)}
            placeholder={field.placeholder}
          />
        ) : (
          <Input
            invalid={!!fieldError}
            value={value}
            onChange={(e) => handleFieldChange(field, e.target.value)}
            placeholder={field.placeholder}
          />
        )}
      </Field>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? 'Saved search settings' : 'Save search'}
      description={isEditing
        ? 'Review or update the search parameters, schedule, destination table and exclusions.'
        : 'Re-run a search on demand or on a schedule. Each run adds only rows it has never added before.'}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>
            {isEditing ? 'Save changes' : runNow ? 'Save and run' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {prefillNote && !isEditing && (
          <div className="flex items-start gap-2.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-[13px] text-blue-900">
            <Info className="mt-0.5 size-4 shrink-0 text-blue-600" />
            <div>
              Prefilled from <span className="font-medium">“{prefillNote}”</span>. Review the source, search fields and schedule below — no AI key needed.
            </div>
          </div>
        )}

        <Field label={<>Name <span className="text-red-500" aria-hidden="true">*</span></>} error={submitted ? nameError : undefined}>
          <Input
            autoFocus={!isEditing}
            invalid={submitted && !!nameError}
            value={name}
            onChange={(e) => { setName(e.target.value); setErr(''); }}
            placeholder="e.g. Local dental clinics"
          />
        </Field>

        {canEditParams && (
          <>
            <Field
              label="Source"
              error={submitted ? sourceError : undefined}
              hint={isEditing
                ? 'Source cannot be changed after creation. Create a new saved search to use a different source.'
                : source === 'find_companies' && aiReady === false
                  ? 'No AI key configured — this source will search the free YC directory.'
                  : undefined}
            >
              <Select value={source} disabled={isEditing} onChange={(e) => handleSourceChange(e.target.value)}>
                {sourceList.map((s) => (
                  <option key={s.id} value={s.id} disabled={!isEditing && !s.ready}>
                    {s.label}{s.ready ? '' : ' (needs a key)'}
                  </option>
                ))}
              </Select>
            </Field>

            {sourceNotice && !isEditing && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                  <span>
                    <span className="font-medium">{sourceNotice.dropped.join(', ')}</span> {sourceNotice.dropped.length === 1 ? 'does not apply' : 'do not apply'} to this source. Your previous {sourceNotice.fromLabel} values are kept if you switch back.
                  </span>
                </div>
                <Button size="sm" variant="ghost" className="shrink-0 text-amber-900 hover:bg-amber-100" onClick={() => handleSourceChange(sourceNotice.fromSource)}>
                  Switch back
                </Button>
              </div>
            )}

            {schema.fields.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {schema.fields.map(renderField)}
              </div>
            ) : schema.emptyNote ? (
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-600">
                {schema.emptyNote}
              </p>
            ) : null}

            <div className="rounded-xl border border-slate-200 bg-slate-50/60">
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13px] font-medium text-slate-700 hover:text-slate-900"
              >
                <span className="inline-flex items-center gap-1.5">
                  {advancedOpen ? <ChevronDown className="size-4 text-slate-400" /> : <ChevronRight className="size-4 text-slate-400" />}
                  Advanced (JSON)
                </span>
                <span className="flex items-center gap-1.5">
                  {jsonErr && <Badge tone="red">Invalid JSON</Badge>}
                  {extraAdvancedKeys.length > 0 && (
                    <Badge tone="blue">{extraAdvancedKeys.length} extra {extraAdvancedKeys.length === 1 ? 'param' : 'params'}</Badge>
                  )}
                </span>
              </button>
              {advancedOpen && (
                <div className="border-t border-slate-200 px-3.5 py-3">
                  <Field
                    label="Raw source parameters"
                    hint={PARAM_HINTS[source] ?? 'Source-specific parameters as a JSON object.'}
                    error={jsonErr || undefined}
                  >
                    <Textarea
                      rows={4}
                      value={jsonText}
                      onChange={(e) => handleJsonChange(e.target.value)}
                      className="font-mono text-[12.5px]"
                    />
                  </Field>
                </div>
              )}
            </div>
          </>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Schedule">
            <Select value={schedule} onChange={(e) => setSchedule(e.target.value)}>
              {Object.entries(SCHEDULE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </Select>
          </Field>
          <Field label="Max results per run" error={submitted ? maxResultsError : undefined}>
            <Input
              type="number"
              min={1}
              max={2000}
              invalid={submitted && !!maxResultsError}
              value={maxResults}
              onChange={(e) => setMaxResults(e.target.value)}
              placeholder="100"
            />
          </Field>
        </div>

        <Field label="Destination table" hint="A new table named after this search is created on the first run with results.">
          <Select value={tableId} onChange={(e) => setTableId(e.target.value)}>
            <option value="">New table</option>
            {tableId && !tables.data?.some((t) => String(t.id) === tableId) && (
              <option value={tableId}>{selectedTableName ?? `Table #${tableId}`}</option>
            )}
            {tables.data?.map((t) => <option key={t.id} value={String(t.id)}>{t.name}</option>)}
          </Select>
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[150px_1fr]">
          <Field label="Alert on new rows">
            <Select value={alertKind} onChange={(e) => { setAlertKind(e.target.value); setAlertTarget(''); }}>
              <option value="">None</option>
              <option value="slack">Slack</option>
              <option value="webhook">Webhook</option>
            </Select>
          </Field>
          {alertKind && (
            <Field label={alertKind === 'slack' ? 'Channel (optional)' : 'Webhook URL'} error={submitted ? alertError : undefined}>
              <Input
                invalid={submitted && !!alertError}
                value={alertTarget}
                onChange={(e) => setAlertTarget(e.target.value)}
                placeholder={alertKind === 'slack' ? '#new-leads (uses default Slack webhook if empty)' : 'https://example.com/webhook'}
              />
            </Field>
          )}
        </div>

        <Toggle
          checked={excl}
          onChange={setExcl}
          label="Apply search exclusions"
          description={
            <>
              Skip companies and people on your <Link to="/settings/searches?tab=exclusions" onClick={onClose} className="font-medium text-slate-700 underline hover:text-slate-900">Exclude from searches</Link> lists. (Email sending blocks live in <Link to="/settings/blacklist" onClick={onClose} className="font-medium text-slate-700 underline hover:text-slate-900">Block email</Link>.)
            </>
          }
        />

        {!isEditing && (
          <Toggle
            checked={runNow}
            onChange={setRunNow}
            label="Run now"
            description="Fill the table straight away; later runs add only new rows."
          />
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[13px] text-slate-700" role="status" aria-live="polite">
          <span className="font-semibold text-slate-900">Preview: </span>
          {previewText}
        </div>

        {err && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900">{err}</p>}
      </div>
    </Modal>
  );
}
