import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, History, MoreHorizontal, Pause, Play, RefreshCw, Search, Square, Table2, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtDateTime, fmtRelative } from '../../lib/format.ts';
import {
  Alert, Badge, Button, Drawer, EmptyState, IconButton, Input, Loading, Menu, ProgressBar, Select, Table, Td, Th, useUi,
} from '../../components/ui.tsx';
import { NetworkIcon, StatusBadge, type Job, type Run } from './shared.tsx';

export type JobAction = 'start' | 'pause' | 'resume' | 'cancel' | 'run-now' | 'delete';

export function useJobActions() {
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const m = useMutation({
    mutationFn: ({ id, action }: { id: number; action: JobAction }) =>
      action === 'delete' ? api.del(`/api/automations/jobs/${id}`) : api.post(`/api/automations/jobs/${id}/${action}`),
    onSuccess: (_r, v) => {
      void qc.invalidateQueries({ queryKey: ['automations'] });
      toast({ start: 'Started', pause: 'Paused', resume: 'Resumed', cancel: 'Cancelled', 'run-now': 'Queued a new run', delete: 'Deleted' }[v.action]);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return async (job: Job, action: JobAction) => {
    if (action === 'start' && job.category === 'action' && !(await confirm({
      title: `Start “${job.name}”?`,
      message: 'The extension will act on your account (visit, connect, message, like or comment) at human pace within your daily limits and working hours.',
      confirmLabel: 'Start automation',
    }))) return;
    if (action === 'delete' && !(await confirm({ title: `Delete “${job.name}”?`, message: 'Its queued tasks and run history are deleted. The results table is kept.', confirmLabel: 'Delete', danger: true }))) return;
    if (action === 'cancel' && !(await confirm({ title: `Cancel “${job.name}”?`, message: 'Queued tasks are dropped. Results already collected stay in the table.', confirmLabel: 'Cancel automation', danger: true }))) return;
    m.mutate({ id: job.id, action });
  };
}

const EVERY: Record<string, string> = { hourly: 'Hourly', daily: 'Daily', weekly: 'Weekly' };

export function JobsList({ filter, emptyAction }: { filter?: { phantom?: string; category?: string }; emptyAction?: ReactNode }) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const jobs = useQuery({
    queryKey: ['automations', 'jobs', filter ?? {}],
    queryFn: () => api.get<{ data: Job[] }>('/api/automations/jobs', filter).then((r) => r.data),
    refetchInterval: 10_000,
  });
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const act = useJobActions();

  if (jobs.isLoading) return <Loading label="Loading run history…" />;
  if (jobs.isError) {
    return (
      <Alert
        tone="red"
        title="Could not load run history"
        action={<Button size="sm" onClick={() => void jobs.refetch()}>Retry</Button>}
      >
        {errorMessage(jobs.error)}
      </Alert>
    );
  }

  const allJobs = jobs.data ?? [];
  if (!allJobs.length) {
    return (
      <div className="rounded-[23px] bg-white">
        <EmptyState
          icon={<History className="size-5" />}
          title="No runs yet"
          description="Choose a task in the library to collect data into a table you can enrich and send to campaigns."
          action={emptyAction}
        />
      </div>
    );
  }

  const query = q.trim().toLowerCase();
  const rows = allJobs.filter((j) =>
    (!status || j.status === status)
    && (!query || `${j.name} ${j.phantom_label} ${j.network}`.toLowerCase().includes(query)),
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="">All statuses</option>
            {['draft', 'queued', 'running', 'paused', 'completed', 'failed', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
          <span className="text-[13px] text-slate-500">{rows.length} {rows.length === 1 ? 'task' : 'tasks'}</span>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search history" aria-label="Search history" className="pl-9 pr-8" />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQ('')}
              className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-[23px] bg-white">
          <EmptyState
            icon={<Search className="size-5" />}
            title="No matching runs"
            description="Try a different search term or reset the status filter."
            action={<Button icon={<X className="size-4" />} onClick={() => { setStatus(''); setQ(''); }}>Clear filters</Button>}
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-[23px] bg-white">
          <Table>
            <thead>
              <tr>
                <Th>Task</Th><Th>Status</Th><Th>Progress</Th><Th>Schedule</Th><Th>Results</Th><Th>Last run</Th><Th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {rows.map((j) => {
                const total = j.progress.total ?? (j.tasks.pending + j.tasks.leased + j.tasks.done + j.tasks.failed + j.tasks.skipped);
                const done = j.progress.done ?? (j.tasks.done + j.tasks.failed + j.tasks.skipped);
                return (
                  <tr
                    key={j.id}
                    className="cursor-pointer text-[13.5px] transition-colors hover:bg-[#f2f3f5]/60"
                    onClick={() => setOpenId(j.id)}
                  >
                    <Td className="py-3.5">
                      <div className="flex items-center gap-3">
                        <NetworkIcon network={j.network} size={32} />
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-900">{j.name}</div>
                          <div className="truncate text-[12px] text-slate-500">{j.phantom_label}</div>
                        </div>
                      </div>
                    </Td>
                    <Td className="py-3.5">
                      <StatusBadge status={j.status} />
                      {j.error && <div className="mt-1 max-w-48 truncate text-[11.5px] text-red-600" title={j.error}>{j.error}</div>}
                    </Td>
                    <Td className="w-44 py-3.5">
                      {total > 0 ? (
                        <>
                          <ProgressBar value={(done / total) * 100} tone={j.status === 'failed' ? 'red' : 'blue'} />
                          <div className="mt-1 text-[11.5px] text-slate-500">{done} / {total}{j.progress.message ? ` · ${j.progress.message}` : ''}</div>
                        </>
                      ) : <span className="text-[12px] text-slate-400">{j.progress.message ?? '—'}</span>}
                    </Td>
                    <Td className="py-3.5">
                      {j.schedule.every ? <Badge tone="purple">{EVERY[j.schedule.every]}{j.watcher ? ' · new only' : ''}</Badge> : <span className="text-slate-400">Once</span>}
                      {j.next_run_at && <div className="mt-0.5 text-[11.5px] text-slate-400">next {fmtRelative(j.next_run_at)}</div>}
                    </Td>
                    <Td className="py-3.5">
                      {j.table_id ? (
                        <Link to={`/tables/${j.table_id}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1.5 font-medium text-slate-800 hover:text-[#354fe7] hover:underline">
                          <Table2 className="size-3.5 text-slate-400" />
                          {j.results_count.toLocaleString()}
                        </Link>
                      ) : j.results_count.toLocaleString()}
                    </Td>
                    <Td className="py-3.5 text-[12.5px] text-slate-500">{fmtRelative(j.last_run_at)}</Td>
                    <Td className="py-3.5" onClick={() => {}}>
                      <span onClick={(e) => e.stopPropagation()}>
                        <JobMenu job={j} isViewer={isViewer} act={act} onOpen={() => setOpenId(j.id)} />
                      </span>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
      <JobDrawer id={openId} onClose={() => setOpenId(null)} />
    </div>
  );
}

function JobMenu({ job: j, isViewer, act, onOpen }: { job: Job; isViewer: boolean; act: ReturnType<typeof useJobActions>; onOpen: () => void }) {
  const items: Parameters<typeof Menu>[0]['items'] = [{ label: 'Details', icon: <Eye className="size-4" />, onClick: onOpen }];
  if (!isViewer) {
    if (j.status === 'draft') items.push({ label: 'Start', icon: <Play className="size-4" />, onClick: () => void act(j, 'start') });
    if (j.status === 'queued' || j.status === 'running') items.push({ label: 'Pause', icon: <Pause className="size-4" />, onClick: () => void act(j, 'pause') });
    if (j.status === 'paused') items.push({ label: 'Resume', icon: <Play className="size-4" />, onClick: () => void act(j, 'resume') });
    if (['completed', 'failed', 'cancelled'].includes(j.status)) items.push({ label: 'Run again', icon: <RefreshCw className="size-4" />, onClick: () => void act(j, 'run-now') });
    if (['draft', 'queued', 'running', 'paused'].includes(j.status)) items.push({ label: 'Cancel', icon: <Square className="size-4" />, onClick: () => void act(j, 'cancel') });
    items.push('divider', { label: 'Delete', icon: <Trash2 className="size-4" />, danger: true, onClick: () => void act(j, 'delete') });
  }
  return <Menu trigger={(open) => <IconButton label="Task actions" onClick={open}><MoreHorizontal className="size-4" /></IconButton>} items={items} />;
}

interface TaskRow { id: number; kind: string; status: string; target: Record<string, any>; error: string | null; attempts: number; results_count: number; not_before: string | null; updated_at: string }

export function JobDrawer({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const job = useQuery({
    queryKey: ['automations', 'job', id], enabled: !!id, refetchInterval: 8000,
    queryFn: () => api.get<{ data: Job & { runs: Run[] } }>(`/api/automations/jobs/${id}`).then((r) => r.data),
  });
  const tasks = useQuery({
    queryKey: ['automations', 'job', id, 'tasks'], enabled: !!id, refetchInterval: 8000,
    queryFn: () => api.get<{ data: TaskRow[] }>(`/api/automations/jobs/${id}/tasks`).then((r) => r.data),
  });
  const act = useJobActions();
  const j = job.data;

  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      width="max-w-3xl"
      title={j ? <span className="flex items-center gap-2.5"><NetworkIcon network={j.network} size={26} /> {j.name}</span> : 'Automation'}
      subtitle={j?.phantom_label}
      actions={j && !isViewer ? (
        <>
          {j.status === 'draft' && <Button size="sm" variant="primary" icon={<Play className="size-3.5" />} onClick={() => void act(j, 'start')}>Start</Button>}
          {(j.status === 'queued' || j.status === 'running') && <Button size="sm" icon={<Pause className="size-3.5" />} onClick={() => void act(j, 'pause')}>Pause</Button>}
          {j.status === 'paused' && <Button size="sm" icon={<Play className="size-3.5" />} onClick={() => void act(j, 'resume')}>Resume</Button>}
          {['completed', 'failed', 'cancelled'].includes(j.status) && <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => void act(j, 'run-now')}>Run again</Button>}
        </>
      ) : undefined}
    >
      {job.isError ? (
        <Alert tone="red" title="Could not load task details" action={<Button size="sm" onClick={() => void job.refetch()}>Retry</Button>}>
          {errorMessage(job.error)}
        </Alert>
      ) : !j ? <Loading /> : (
        <div className="space-y-6 text-[13px]">
          <div className="grid grid-cols-2 gap-4 rounded-[13px] bg-[#f2f3f5] p-4 sm:grid-cols-4">
            <Info label="Status"><StatusBadge status={j.status} /></Info>
            <Info label="Results">
              {j.table_id ? (
                <Link className="font-medium text-[#354fe7] hover:underline" to={`/tables/${j.table_id}`}>
                  {j.results_count.toLocaleString()} in {j.table_name ?? 'table'}
                </Link>
              ) : j.results_count.toLocaleString()}
            </Info>
            <Info label="Schedule">{j.schedule.every ? `${EVERY[j.schedule.every]}${j.watcher ? ', new only' : ''}` : 'Once'}</Info>
            <Info label="Next run">{fmtDateTime(j.next_run_at)}</Info>
          </div>

          {j.error && <Alert tone="red">{j.error}</Alert>}

          <div>
            <div className="mb-2 font-semibold text-slate-900">Inputs</div>
            <pre className="max-h-48 overflow-auto rounded-[13px] bg-[#f2f3f5] p-3.5 text-[12px] text-slate-700">{JSON.stringify(j.params, null, 2)}</pre>
          </div>

          <div>
            <div className="mb-2 font-semibold text-slate-900">Runs</div>
            {!j.runs.length ? <p className="text-slate-500">No runs yet.</p> : (
              <div className="overflow-hidden rounded-[13px] bg-[#f2f3f5]/60">
                <Table>
                  <thead><tr><Th>Started</Th><Th>Status</Th><Th>Results</Th><Th>New</Th><Th>Actions</Th><Th>Finished</Th></tr></thead>
                  <tbody>
                    {j.runs.map((r) => (
                      <tr key={r.id} className="text-[12.5px]">
                        <Td className="py-2">{fmtDateTime(r.started_at)}</Td>
                        <Td className="py-2"><StatusBadge status={r.status} />{r.error && <div className="text-[11.5px] text-red-600">{r.error}</div>}</Td>
                        <Td className="py-2">{r.results}</Td>
                        <Td className="py-2">{r.new_results}</Td>
                        <Td className="py-2">{r.actions}</Td>
                        <Td className="py-2">{fmtDateTime(r.finished_at)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 font-semibold text-slate-900">
              Tasks <span className="font-normal text-slate-400">({j.tasks.pending} pending · {j.tasks.leased} running · {j.tasks.done} done · {j.tasks.failed} failed)</span>
            </div>
            {!tasks.data?.length ? <p className="text-slate-500">No tasks.</p> : (
              <div className="overflow-hidden rounded-[13px] bg-[#f2f3f5]/60">
                <Table>
                  <thead><tr><Th>Target</Th><Th>Status</Th><Th>Results</Th><Th>Updated</Th></tr></thead>
                  <tbody>
                    {tasks.data.slice(0, 200).map((t) => (
                      <tr key={t.id} className="text-[12.5px]">
                        <Td className="max-w-72 truncate py-2">{t.target?.url ?? t.target?.profileUrl ?? t.target?.postUrl ?? t.kind}</Td>
                        <Td className="py-2">
                          <StatusBadge status={t.status} />
                          {t.error && <div className="max-w-60 truncate text-[11.5px] text-red-600" title={t.error}>{t.error}</div>}
                          {t.status === 'pending' && t.not_before && <div className="text-[11.5px] text-slate-400">after {fmtRelative(t.not_before)}</div>}
                        </Td>
                        <Td className="py-2">{t.results_count}</Td>
                        <Td className="py-2 text-slate-500">{fmtRelative(t.updated_at)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return <div><div className="text-[11.5px] text-slate-500">{label}</div><div className="mt-1 text-slate-900">{children}</div></div>;
}
