import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Mail, MessagesSquare, Monitor, Server, Table2 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../../lib/api.ts';
import { fmtDateTime } from '../../lib/format.ts';
import { Alert, Badge, Card, Loading, Stat, Table, Td, Th } from '../../components/ui.tsx';
import { Meter, SectionTitle, StatusBadge, useCompanionStatus, type LimitUse, type Run } from './shared.tsx';

interface Stats {
  limits: LimitUse[];
  jobs: Record<'draft' | 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled', number>;
  days: { date: string; runs: number; results: number; actions: number }[];
  recent_runs: (Run & { job_id: number; job_name: string; phantom: string })[];
  pending_approvals: number;
}

/** Stats dashboard: unified readiness banner, tool distinctions, limits used, 14-day activity, recent runs. */
export function Overview() {
  const stats = useQuery({ queryKey: ['automations', 'stats'], queryFn: () => api.get<{ data: Stats }>('/api/automations/stats').then((r) => r.data), refetchInterval: 20_000 });
  const status = useCompanionStatus();
  if (stats.isLoading) return <Loading />;
  const s = stats.data;
  if (!s) return <Alert tone="red">Could not load automation stats.</Alert>;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;
  const devices = status.data?.devices.length ?? 0;

  return (
    <div className="space-y-6">
      {paused && (
        <Alert tone="yellow" title="All automations are paused" action={<Link className="shrink-0 text-[13px] font-medium underline" to="/automations/limits">Resume</Link>}>
          No browser or scheduled automation tasks will run until you resume on Limits &amp; safety.
        </Alert>
      )}
      {!paused && status.isSuccess && !devices && (
        <Alert tone="yellow" title="No browser paired yet — server exports are available now"
          action={<Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Pair browser</Link>}>
          Server-side GitHub and Reddit exports (Search Export, User Profile &amp; Activity) work without the Companion extension. Browser-based exports, LinkedIn campaigns, and Reddit reply projects need a paired Chrome browser.
        </Alert>
      )}
      {!paused && status.isSuccess && devices > 0 && !online && (
        <Alert tone="yellow" title="Paired browser is offline"
          action={<Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Check browser</Link>}>
          Server-side exports can still run now. Browser exports and LinkedIn campaign actions queue until Chrome with Kinetic Companion is open.
        </Alert>
      )}
      {s.pending_approvals > 0 && (
        <Alert tone="blue" title={`${s.pending_approvals} AI comment${s.pending_approvals === 1 ? '' : 's'} waiting for approval`}
          action={<Link to="/automations/approvals" className="shrink-0 text-[13px] font-medium underline">Review</Link>} />
      )}

      <div className="grid grid-cols-2 gap-4 rounded-2xl border border-zinc-200 bg-white p-4 sm:grid-cols-5 sm:p-5">
        <Stat label="Paired browser" value={paused ? 'Paused' : devices ? (online ? 'Online' : 'Offline') : 'Not paired'}
          sub={devices ? `${devices} browser${devices === 1 ? '' : 's'}` : <Link to="/automations/extension" className="underline">Pair Companion</Link>}
          tone={devices && !online ? 'red' : undefined} />
        <Stat label="Running" value={s.jobs.running + s.jobs.queued} sub={`${s.jobs.queued} queued`} />
        <Stat label="Paused" value={s.jobs.paused} />
        <Stat label="Completed" value={s.jobs.completed} />
        <Stat label="Failed" value={s.jobs.failed} tone={s.jobs.failed ? 'red' : undefined} />
      </div>

      {/* Clear runtime & output map across exports, Reddit reply projects, LinkedIn campaigns and Email campaigns */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900"><Table2 className="size-4 text-zinc-500" />Reddit exports</span>
            <Link to="/automations/catalogue" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-800 hover:underline">Open catalogue <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1 text-zinc-600">Exports Reddit posts, comments, or user profiles into Kinetic tables.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="green"><Server className="size-3" />Server: Search &amp; Users (ready now)</Badge>
            <Badge tone={online ? 'green' : 'yellow'}><Monitor className="size-3" />Browser: Subreddits &amp; Commenters</Badge>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900"><MessagesSquare className="size-4 text-zinc-500" />Reddit reply projects</span>
            <Link to="/reddit" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-800 hover:underline">Open Reddit <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1 text-zinc-600">Scans conversations for your offer and writes manual reply drafts you review and post by hand.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={online ? 'green' : 'yellow'}><Monitor className="size-3" />Paired browser + AI</Badge>
            <Badge tone="gray">Output: Manual reply drafts</Badge>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900"><Monitor className="size-4 text-zinc-500" />LinkedIn campaigns</span>
            <Link to="/automations/campaigns" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-800 hover:underline">Open LinkedIn <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1 text-zinc-600">Automated profile visits, connection invites, and LinkedIn DMs within your daily caps.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={online ? 'green' : 'yellow'}>Paired Chrome browser</Badge>
            <Badge tone="gray">Output: LinkedIn outreach</Badge>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-[13px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900"><Mail className="size-4 text-zinc-500" />Email campaigns</span>
            <Link to="/campaigns" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-zinc-800 hover:underline">Open Campaigns <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1 text-zinc-600">Multi-step cold email sequences sent from your connected sender mailboxes.</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone="green"><Server className="size-3" />Server mailboxes (no extension)</Badge>
            <Badge tone="gray">Output: Email sequences</Badge>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card title="Last 14 days" description="Runs, results collected and actions performed.">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={s.days.map((d) => ({ ...d, label: d.date.slice(5) }))} margin={{ left: -18, right: 4, top: 4 }}>
                <CartesianGrid vertical={false} stroke="#f1f1f4" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: '#f4f4f5' }} contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="results" name="Results" fill="#27272a" radius={[3, 3, 0, 0]} />
                <Bar dataKey="actions" name="Actions" fill="#3b5bfd" radius={[3, 3, 0, 0]} />
                <Bar dataKey="runs" name="Runs" fill="#a1a1aa" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Limits used" description="Today, and this rolling week where set.">
          <div className="space-y-3">
            {s.limits.map((l) => (
              <Meter key={l.action} label={l.label} used={l.used_today} limit={l.daily}
                sub={l.weekly ? `${l.used_week.toLocaleString()} / ${l.weekly.toLocaleString()} this week` : undefined} />
            ))}
          </div>
        </Card>
      </div>

      <div>
        <SectionTitle>Recent runs</SectionTitle>
        {!s.recent_runs.length ? <p className="text-[13px] text-zinc-500">Nothing has run yet. Start with the <Link to="/automations/catalogue" className="underline">catalogue</Link>.</p> : (
          <div className="rounded-lg border border-zinc-200">
            <Table>
              <thead><tr><Th>Automation</Th><Th>Status</Th><Th>Results</Th><Th>New</Th><Th>Actions</Th><Th>Started</Th></tr></thead>
              <tbody>
                {s.recent_runs.map((r) => (
                  <tr key={r.id} className="text-[13px]">
                    <Td className="py-2"><Link to="/automations/jobs" className="font-medium text-zinc-900 hover:underline">{r.job_name}</Link></Td>
                    <Td className="py-2"><StatusBadge status={r.status} /></Td>
                    <Td className="py-2">{r.results}</Td><Td className="py-2">{r.new_results}</Td><Td className="py-2">{r.actions}</Td>
                    <Td className="py-2 text-zinc-500">{fmtDateTime(r.started_at)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
