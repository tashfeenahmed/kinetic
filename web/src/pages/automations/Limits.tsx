import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Pause, Play, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Alert, Button, Card, Field, Input, Loading, Select, Toggle, cx, useUi } from '../../components/ui.tsx';
import { useCompanionStatus, usePhantoms, type CompanionSettings, type DaysMap } from './shared.tsx';

const DAYS: (keyof DaysMap)[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** Limits & safety: per-action caps, working hours, pacing and the global pause switch. */
export function Limits() {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const qc = useQueryClient();
  const { toast } = useUi();
  const phantoms = usePhantoms();
  const companion = useCompanionStatus();
  const settings = useQuery({ queryKey: ['automations', 'settings'], queryFn: () => api.get<{ data: CompanionSettings }>('/api/automations/settings').then((r) => r.data) });
  const [draft, setDraft] = useState<CompanionSettings | null>(null);
  useEffect(() => { if (settings.data) setDraft(structuredClone(settings.data)); }, [settings.data]);
  const timezones = useMemo(() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return ['UTC']; } }, []);

  const save = useMutation({
    mutationFn: (body: Partial<CompanionSettings>) => api.put<{ data: CompanionSettings }>('/api/automations/settings', body),
    onSuccess: () => { toast('Saved'); void qc.invalidateQueries({ queryKey: ['automations'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const pauseAll = useMutation({
    mutationFn: (paused: boolean) => api.post('/api/companion/pause-all', { paused }),
    onSuccess: (_r, paused) => { toast(paused ? 'All automations paused' : 'Automations resumed'); void qc.invalidateQueries({ queryKey: ['automations'] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (settings.isLoading) return <Loading label="Loading safety settings…" />;
  if (settings.isError || !draft) {
    return (
      <Alert tone="red" title="Could not load limits and safety settings" action={<Button size="sm" onClick={() => void settings.refetch()}>Retry</Button>}>
        {settings.error ? errorMessage(settings.error) : 'Try again in a moment.'}
      </Alert>
    );
  }

  const labels = phantoms.data?.limits ?? {};
  const set = (fn: (d: CompanionSettings) => void) => setDraft((d) => { const c = structuredClone(d!); fn(c); return c; });
  const num = (v: string) => (v === '' ? 0 : Math.max(0, Number(v)));
  const actions = Object.keys({ ...labels, ...draft.limits });
  const devices = companion.data?.devices.length ?? 0;
  const online = !!companion.data?.online;

  const statusSummary = draft.paused
    ? 'All automations are paused. No browser tasks or scheduled jobs will start until you resume.'
    : companion.isSuccess && !devices
      ? <>Global pause is off, but no browser is paired yet. Limits apply once you <Link to="/automations/extension" className="font-medium text-[#354fe7] underline">pair the Companion</Link> (server exports still run).</>
      : companion.isSuccess && !online
        ? <>Global pause is off, and your paired browser is currently offline. Browser actions wait until Chrome is open (<Link to="/automations/extension" className="font-medium text-[#354fe7] underline">check browser</Link>).</>
        : 'Browser is online and automation dispatch is active. Pause everything instantly if something looks wrong.';

  return (
    <div className="space-y-6">
      {isViewer && (
        <Alert tone="yellow" title="Read-only access">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3.5 shrink-0" />
            You can inspect workspace limits and safety settings, but only Editors and Admins can change them.
          </span>
        </Alert>
      )}

      <div className={cx('flex flex-wrap items-center gap-3.5 rounded-[23px] px-5 py-4 text-[13.5px]', draft.paused ? 'bg-amber-50' : 'bg-white')}>
        <span className={cx('flex size-9 shrink-0 items-center justify-center rounded-[11px]', draft.paused ? 'bg-amber-100 text-amber-800' : 'bg-[#f2f3f5] text-slate-700')}>
          <ShieldCheck className="size-4" />
        </span>
        <span className="min-w-0 flex-1 text-slate-700">{statusSummary}</span>
        {!isViewer && (
          <Button
            variant={draft.paused ? 'primary' : 'danger'}
            size="sm"
            icon={draft.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            loading={pauseAll.isPending}
            onClick={() => pauseAll.mutate(!draft.paused)}
          >
            {draft.paused ? 'Resume all' : 'Pause all'}
          </Button>
        )}
      </div>

      <Card title="Daily and weekly browser limits" description="Applied to Companion browser automations and LinkedIn campaigns. Email campaign schedules live in Sending Schedule; Reddit reply projects always post manually.">
        <div className="divide-y divide-slate-100">
          <div className="hidden grid-cols-[1fr_110px_110px] gap-3 pb-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400 sm:grid">
            <span>Action</span><span>Per day</span><span>Per week</span>
          </div>
          {actions.map((a) => {
            const l = draft.limits[a] ?? { daily: labels[a]?.daily ?? 0, weekly: labels[a]?.weekly ?? null };
            return (
              <div key={a} className="grid grid-cols-2 items-center gap-2 py-3 text-[13px] sm:grid-cols-[1fr_110px_110px] sm:gap-3 sm:py-2.5">
                <span className="col-span-2 text-slate-700 sm:col-span-1">
                  <span className="font-medium text-slate-900">{labels[a]?.label ?? a}</span>
                  <span className="ml-2 text-[11.5px] text-slate-400">{a}</span>
                </span>
                <div>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400 sm:hidden">Per day</div>
                  <Input type="number" min={0} disabled={isViewer} aria-label={`${labels[a]?.label ?? a} per day`} value={l.daily} onChange={(e) => set((d) => { d.limits[a] = { ...l, daily: num(e.target.value) }; })} />
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400 sm:hidden">Per week</div>
                  <Input type="number" min={0} disabled={isViewer} aria-label={`${labels[a]?.label ?? a} per week`} placeholder="—" value={l.weekly ?? ''} onChange={(e) => set((d) => { d.limits[a] = { ...l, weekly: e.target.value === '' ? null : num(e.target.value) }; })} />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="Working hours" description="Actions only run inside these hours, in this timezone. Daily limits reset at local midnight.">
        <div className="space-y-4">
          <Toggle checked={draft.working_hours.enabled} disabled={isViewer} onChange={(v) => set((d) => { d.working_hours.enabled = v; })} label="Only run during working hours" />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Timezone">
              <Select disabled={isViewer} value={draft.working_hours.timezone} onChange={(e) => set((d) => { d.working_hours.timezone = e.target.value; })}>
                {timezones.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label="From"><Input type="time" disabled={isViewer} value={draft.working_hours.start} onChange={(e) => set((d) => { d.working_hours.start = e.target.value; })} /></Field>
            <Field label="Until"><Input type="time" disabled={isViewer} value={draft.working_hours.end} onChange={(e) => set((d) => { d.working_hours.end = e.target.value; })} /></Field>
          </div>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((day) => (
              <button
                key={day}
                type="button"
                disabled={isViewer}
                aria-pressed={draft.working_hours.days[day]}
                onClick={() => set((d) => { d.working_hours.days[day] = !d.working_hours.days[day]; })}
                className={cx(
                  'min-h-9 rounded-[11px] px-3.5 text-[13px] font-medium capitalize transition-colors disabled:opacity-50',
                  draft.working_hours.days[day] ? 'bg-[#354fe7] text-white' : 'bg-[#f2f3f5] text-slate-600 hover:bg-[#e8eaef]',
                )}
              >
                {day.slice(0, 3)}
              </button>
            ))}
          </div>
          <Toggle
            checked={draft.scrape_outside_hours}
            disabled={isViewer}
            onChange={(v) => set((d) => { d.scrape_outside_hours = v; })}
            label="Allow scraping outside working hours"
            description="Data exports may run any time; actions (connect, message, visit, like, comment) still wait for working hours."
          />
        </div>
      </Card>

      <Card title="Pacing" description="Randomised delays make activity look human. The extension also scrolls and pauses like a person.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Field label="Between actions, min (s)"><Input type="number" disabled={isViewer} min={5} value={draft.delays.action_min_sec} onChange={(e) => set((d) => { d.delays.action_min_sec = num(e.target.value); })} /></Field>
          <Field label="Between actions, max (s)"><Input type="number" disabled={isViewer} min={5} value={draft.delays.action_max_sec} onChange={(e) => set((d) => { d.delays.action_max_sec = num(e.target.value); })} /></Field>
          <Field label="Between pages, min (s)"><Input type="number" disabled={isViewer} min={1} value={draft.delays.page_min_sec} onChange={(e) => set((d) => { d.delays.page_min_sec = num(e.target.value); })} /></Field>
          <Field label="Between pages, max (s)"><Input type="number" disabled={isViewer} min={1} value={draft.delays.page_max_sec} onChange={(e) => set((d) => { d.delays.page_max_sec = num(e.target.value); })} /></Field>
          <Field label="Max actions / hour"><Input type="number" disabled={isViewer} min={1} value={draft.max_actions_per_hour} onChange={(e) => set((d) => { d.max_actions_per_hour = num(e.target.value); })} /></Field>
        </div>
        {draft.delays.action_min_sec > draft.delays.action_max_sec && <div className="mt-3"><Alert tone="yellow">The minimum delay is larger than the maximum.</Alert></div>}
      </Card>

      {!isViewer && (
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => settings.data && setDraft(structuredClone(settings.data))}>Reset</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => { const { paused: _p, ...rest } = draft; save.mutate(rest); }}>Save settings</Button>
        </div>
      )}
    </div>
  );
}
