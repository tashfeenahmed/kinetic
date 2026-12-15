import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, History, Mail, MessagesSquare, Monitor, Server, Table2 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { errorMessage } from '../../lib/api.ts';
import { fmtDateTime } from '../../lib/format.ts';
import { Alert, Badge, Button, Card, Loading, Stat, Table, Td, Th } from '../../components/ui.tsx';
import { JobDrawer } from './Jobs.tsx';
import { Meter, SectionTitle, StatusBadge, useAutomationStats, useCompanionStatus } from './shared.tsx';

/** Stats dashboard: unified readiness banner, tool distinctions, limits used, 14-day activity, recent runs. */
export function Overview({ onPairBrowser }: { onPairBrowser?: () => void }) {
  const stats = useAutomationStats();
  const status = useCompanionStatus();
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);

  if (stats.isLoading) return <Loading label="Loading automation overview…" />;
  const s = stats.data;
  if (stats.isError || !s) {
    return (
      <Alert
        tone="red"
        title="Could not load automation stats"
        action={<Button size="sm" onClick={() => void stats.refetch()}>Retry</Button>}
      >
        {stats.error ? errorMessage(stats.error) : 'Try again in a moment.'}
      </Alert>
    );
  }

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
        <Alert
          tone="yellow"
          title="No browser paired yet — server exports are available now"
          action={onPairBrowser
            ? <Button size="sm" onClick={onPairBrowser}>Pair browser</Button>
            : <Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Pair browser</Link>}
        >
          Server-side GitHub and Reddit exports (Search Export, User Profile &amp; Activity) work without the Companion extension. Browser-based exports, LinkedIn campaigns, and Reddit reply projects need a paired Chrome browser.
        </Alert>
      )}
      {!paused && status.isSuccess && devices > 0 && !online && (
        <Alert
          tone="yellow"
          title="Paired browser is offline"
          action={onPairBrowser
            ? <Button size="sm" onClick={onPairBrowser}>Check browser</Button>
            : <Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Check browser</Link>}
        >
          Server-side exports can still run now. Browser exports and LinkedIn campaign actions queue until Chrome with Kinetic Companion is open.
        </Alert>
      )}
      {s.pending_approvals > 0 && (
        <Alert tone="blue" title={`${s.pending_approvals} AI comment${s.pending_approvals === 1 ? '' : 's'} waiting for approval`}
          action={<Link to="/automations/approvals" className="shrink-0 text-[13px] font-medium underline">Review</Link>} />
      )}

      <div className="grid grid-cols-2 gap-4 rounded-[23px] bg-white p-5 sm:grid-cols-5 sm:p-6">
        <Stat
          label="Paired browser"
          value={paused ? 'Paused' : devices ? (online ? 'Online' : 'Offline') : 'Not paired'}
          sub={devices ? `${devices} browser${devices === 1 ? '' : 's'}` : <Link to="/automations/extension" className="underline">Pair Companion</Link>}
          tone={devices && !online ? 'red' : undefined}
        />
        <Stat label="Running" value={s.jobs.running + s.jobs.queued} sub={`${s.jobs.queued} queued`} />
        <Stat label="Paused" value={s.jobs.paused} />
        <Stat label="Completed" value={s.jobs.completed} />
        <Stat label="Failed" value={s.jobs.failed} tone={s.jobs.failed ? 'red' : undefined} />
      </div>

      {/* Clear runtime & output map across exports, Reddit reply projects, LinkedIn campaigns and Email campaigns */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-[23px] bg-white p-5 text-[13.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><Table2 className="size-4 text-slate-500" />Reddit exports</span>
            <Link to="/automations/catalogue?platform=reddit" className="inline-flex items-center gap-1 text-[13px] font-medium text-[#354fe7] hover:underline">Open library <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1.5 text-slate-600">Exports Reddit posts, comments, or user profiles into Kinetic tables.</p>
          <div className="mt-3 flex flex-wrap gap-1.5 rounded-[13px] bg-[#f2f3f5] p-2.5">
            <Badge tone="green"><Server className="size-3" />Server: Search &amp; Users (ready now)</Badge>
            <Badge tone={online ? 'green' : 'yellow'}><Monitor className="size-3" />Browser: Subreddits &amp; Commenters</Badge>
          </div>
        </div>

        <div className="rounded-[23px] bg-white p-5 text-[13.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><MessagesSquare className="size-4 text-slate-500" />Reddit reply projects</span>
            <Link to="/reddit" className="inline-flex items-center gap-1 text-[13px] font-medium text-[#354fe7] hover:underline">Open Reddit <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1.5 text-slate-600">Scans conversations for your offer and writes manual reply drafts you review and post by hand.</p>
          <div className="mt-3 flex flex-wrap gap-1.5 rounded-[13px] bg-[#f2f3f5] p-2.5">
            <Badge tone={online ? 'green' : 'yellow'}><Monitor className="size-3" />Paired browser + AI</Badge>
            <Badge tone="gray">Output: Manual reply drafts</Badge>
          </div>
        </div>

        <div className="rounded-[23px] bg-white p-5 text-[13.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><Monitor className="size-4 text-slate-500" />LinkedIn campaigns</span>
            <Link to="/automations/campaigns" className="inline-flex items-center gap-1 text-[13px] font-medium text-[#354fe7] hover:underline">Open LinkedIn <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1.5 text-slate-600">Automated profile visits, connection invites, and LinkedIn DMs within your daily caps.</p>
          <div className="mt-3 flex flex-wrap gap-1.5 rounded-[13px] bg-[#f2f3f5] p-2.5">
            <Badge tone={online ? 'green' : 'yellow'}>Paired Chrome browser</Badge>
            <Badge tone="gray">Output: LinkedIn outreach</Badge>
          </div>
        </div>

        <div className="rounded-[23px] bg-white p-5 text-[13.5px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900"><Mail className="size-4 text-slate-500" />Email campaigns</span>
            <Link to="/campaigns" className="inline-flex items-center gap-1 text-[13px] font-medium text-[#354fe7] hover:underline">Open Campaigns <ArrowRight className="size-3.5" /></Link>
          </div>
          <p className="mt-1.5 text-slate-600">Multi-step cold email sequences sent from your connected sender mailboxes.</p>
          <div className="mt-3 flex flex-wrap gap-1.5 rounded-[13px] bg-[#f2f3f5] p-2.5">
            <Badge tone="green"><Server className="size-3" />Server mailboxes (no extension)</Badge>
            <Badge tone="gray">Output: Email sequences</Badge>
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <Card title="Last 14 days" description="Runs, results collected and actions performed.">
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={s.days.map((d) => ({ ...d, label: d.date.slice(5) }))} margin={{ left: -18, right: 4, top: 4 }}>
                <CartesianGrid vertical={false} stroke="#f1f1f4" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#71717a' }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: '#f2f3f5' }} contentStyle={{ fontSize: 12, borderRadius: 12, border: 'none', boxShadow: '0 8px 24px rgba(15,23,42,0.12)' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="results" name="Results" fill="#18181b" radius={[4, 4, 0, 0]} />
                <Bar dataKey="actions" name="Actions" fill="#354fe7" radius={[4, 4, 0, 0]} />
                <Bar dataKey="runs" name="Runs" fill="#a1a1aa" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Limits used" description="Today, and this rolling week where set.">
          <div className="space-y-3.5">
            {s.limits.map((l) => (
              <Meter key={l.action} label={l.label} used={l.used_today} limit={l.daily}
                sub={l.weekly ? `${l.used_week.toLocaleString()} / ${l.weekly.toLocaleString()} this week` : undefined} />
            ))}
          </div>
        </Card>
      </div>

      <section className="rounded-[23px] bg-white p-5 sm:p-6">
        <SectionTitle actions={
          <Link to="/automations/jobs" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-600 hover:text-slate-900">
            <History className="size-4" /> View history
          </Link>
        }>Recent runs</SectionTitle>
        {!s.recent_runs.length ? (
          <p className="rounded-[13px] bg-[#f2f3f5] px-4 py-6 text-center text-[13px] text-slate-500">
            Nothing has run yet. Start in the <Link to="/automations" className="font-medium text-[#354fe7] hover:underline">Task library</Link>.
          </p>
        ) : (
          <Table>
            <thead><tr><Th>Task</Th><Th>Status</Th><Th>Results</Th><Th>New</Th><Th>Actions</Th><Th>Started</Th></tr></thead>
            <tbody>
              {s.recent_runs.map((r) => (
                <tr key={r.id} className="cursor-pointer text-[13px] hover:bg-[#f2f3f5]/60" onClick={() => setSelectedJobId(r.job_id)}>
                  <Td className="py-2.5 font-medium text-slate-900">{r.job_name}</Td>
                  <Td className="py-2.5"><StatusBadge status={r.status} /></Td>
                  <Td className="py-2.5">{r.results}</Td>
                  <Td className="py-2.5">{r.new_results}</Td>
                  <Td className="py-2.5">{r.actions}</Td>
                  <Td className="py-2.5 text-slate-500">{fmtDateTime(r.started_at)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>

      <JobDrawer id={selectedJobId} onClose={() => setSelectedJobId(null)} />
    </div>
  );
}
