import { useEffect, useState, type ChangeEvent } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Hourglass,
  Loader2,
  MessagesSquare,
  Monitor,
  Pause,
  Play,
  Plus,
  Puzzle,
  Radar,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Alert, Badge, Button, EmptyState, Field, Input, Modal, Select, Textarea, Toggle, cx, useUi } from '../../components/ui.tsx';
import { ActionButton, InnerPanel, SubredditBadge, SurfaceCard } from './shared.tsx';
import {
  POLICIES,
  SOURCES,
  cleanSubredditList,
  useKnowledgeDocs,
  type ActivityData,
  type Overview,
  type Project,
  type ProjectReadiness,
  type ProjectTab,
  type ReadinessView,
  type SubredditRow,
} from './types.ts';

// ---- contextual setup card (shown when project prerequisites are blocked) ----

export function ContextualSetupCard({
  d,
  project,
  readiness,
  view,
  aiHref,
  onSetup,
  onTab,
  compact = false,
}: {
  d: Overview;
  project: Project;
  readiness: ProjectReadiness;
  view: ReadinessView;
  aiHref: string;
  onSetup: () => void;
  onTab: (t: ProjectTab) => void;
  compact?: boolean;
}) {
  const users = d.browsers.online.map((b) => b.reddit_user).filter(Boolean) as string[];
  const enabledSubs = project.subreddits.filter((s) => s.enabled && !s.muted_reason);

  if (compact) {
    return (
      <section className="mb-4 rounded-[20px] bg-white px-5 py-4" aria-label="Setup required">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={view.tone}>{view.label}</Badge>
              <span className="text-[12.5px] text-slate-500">
                AI: {readiness.ai_ready ? 'Ready' : 'Not connected'} · Browsers: {readiness.online_browsers}/{readiness.paired_browsers} online
              </span>
            </div>
            <p className="text-[13.5px] text-slate-700">{view.summary}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!readiness.ai_ready && (
              <Link to={aiHref}>
                <Button size="sm" variant="primary" icon={<Sparkles className="size-3.5" />}>
                  Connect AI
                </Button>
              </Link>
            )}
            {readiness.online_browsers === 0 && (
              <Button
                size="sm"
                variant={readiness.ai_ready ? 'primary' : 'secondary'}
                icon={<Monitor className="size-3.5" />}
                onClick={onSetup}
              >
                {readiness.paired_browsers > 0 ? 'Check browser' : 'Set up Companion'}
              </Button>
            )}
            {!readiness.has_offer && (
              <Button size="sm" variant="secondary" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => onTab('setup')}>
                Offer &amp; style
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<Radar className="size-3.5" />} onClick={() => onTab('subreddits')}>
              Sources
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <SurfaceCard className="p-5 sm:p-7">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.9fr)] lg:items-start">
        <div>
          <div className="mb-4 flex size-11 items-center justify-center rounded-[14px] bg-rose-50 text-rose-600">
            <MessagesSquare className="size-5" />
          </div>
          <h2 className="text-[22px] font-bold tracking-tight text-slate-950">Find conversations worth joining</h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-slate-600">
            Kinetic scans the communities you choose and drafts replies. You review and post manually.
          </p>

          <div className="mt-5 space-y-2.5">
            {/* Step 1: Connect AI */}
            <Link
              to={aiHref}
              className="flex min-h-[60px] items-center gap-3.5 rounded-[16px] bg-[#f2f3f5] px-4 py-3 transition-colors hover:bg-[#e9ecf2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
            >
              <span
                className={cx(
                  'flex size-10 shrink-0 items-center justify-center rounded-[12px]',
                  readiness.ai_ready ? 'bg-emerald-100 text-emerald-700' : 'bg-[#e6eafd] text-[#354fe7]',
                )}
              >
                {readiness.ai_ready ? <Check className="size-4" /> : <Sparkles className="size-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-slate-950">Connect AI</span>
                <span className="block text-[12.5px] text-slate-600">
                  {readiness.ai_ready
                    ? 'AI provider connected and ready to plan searches & draft replies.'
                    : 'Plan searches, judge threads, and draft responses.'}
                </span>
              </span>
              <span className="shrink-0 max-[370px]:hidden">
                {readiness.ai_ready ? (
                  <Badge tone="green">Ready</Badge>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7]">
                    Connect <ArrowRight className="size-3.5" />
                  </span>
                )}
              </span>
            </Link>

            {/* Step 2: Pair Chrome Companion */}
            <button
              type="button"
              onClick={onSetup}
              className="flex min-h-[60px] w-full items-center gap-3.5 rounded-[16px] bg-[#f2f3f5] px-4 py-3 text-left transition-colors hover:bg-[#e9ecf2] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
            >
              <span
                className={cx(
                  'flex size-10 shrink-0 items-center justify-center rounded-[12px]',
                  readiness.online_browsers > 0
                    ? 'bg-emerald-100 text-emerald-700'
                    : readiness.paired_browsers > 0
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-[#e6eafd] text-[#354fe7]',
                )}
              >
                {readiness.online_browsers > 0 ? (
                  <Check className="size-4" />
                ) : readiness.paired_browsers > 0 ? (
                  <Monitor className="size-4" />
                ) : (
                  <Puzzle className="size-4" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-slate-950">
                  {readiness.paired_browsers > 0 && readiness.online_browsers === 0
                    ? 'Open paired Chrome browser'
                    : 'Pair Chrome Companion'}
                </span>
                <span className="block text-[12.5px] text-slate-600">
                  {readiness.online_browsers > 0
                    ? `${readiness.online_browsers} browser${readiness.online_browsers === 1 ? '' : 's'} online${users.length ? ` (${users.map((u) => `u/${u}`).join(', ')})` : ''}`
                    : readiness.paired_browsers > 0
                      ? `${readiness.paired_browsers} paired browser offline. Open Chrome with Kinetic Companion.`
                      : 'Read Reddit through your logged-in Chrome browser.'}
                </span>
              </span>
              <span className="shrink-0 max-[370px]:hidden">
                {readiness.online_browsers > 0 ? (
                  <Badge tone="green">Online</Badge>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7]">
                    {readiness.paired_browsers > 0 ? 'Check' : 'Set up'} <ArrowRight className="size-3.5" />
                  </span>
                )}
              </span>
            </button>

            {/* Step 3: Sources & offer */}
            <div className="flex min-h-[60px] flex-wrap items-center gap-3.5 rounded-[16px] bg-[#f2f3f5] px-4 py-3">
              <span
                className={cx(
                  'flex size-10 shrink-0 items-center justify-center rounded-[12px]',
                  readiness.has_offer || readiness.has_targets
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-[#e6eafd] text-[#354fe7]',
                )}
              >
                {readiness.has_offer || readiness.has_targets ? <Check className="size-4" /> : <Radar className="size-4" />}
              </span>
              <div className="min-w-0 flex-[1_1_150px]">
                <div className="text-[14px] font-semibold text-slate-950">Sources &amp; offer</div>
                <div className="text-[12.5px] text-slate-600">
                  {enabledSubs.length > 0
                    ? `${enabledSubs.length} watched subreddit${enabledSubs.length === 1 ? '' : 's'}`
                    : 'No subreddits yet'}
                  {' · '}
                  {readiness.has_offer ? 'Offer configured' : 'Describe what you offer'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 max-sm:basis-full">
                <Button size="sm" variant="secondary" icon={<Radar className="size-3.5" />} onClick={() => onTab('subreddits')}>
                  Sources
                </Button>
                <Button size="sm" variant="secondary" icon={<SlidersHorizontal className="size-3.5" />} onClick={() => onTab('setup')}>
                  Offer &amp; style
                </Button>
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <ActionButton action={view.primary} size="md" />
            {view.secondary && <ActionButton action={view.secondary} size="md" />}
          </div>
        </div>

        {/* Right column: real project setup summary + Reddit exports shortcut */}
        <InnerPanel className="flex min-w-0 flex-col gap-4 p-5 [overflow-wrap:anywhere]">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[12px] font-semibold uppercase tracking-wide text-slate-500">Project summary</span>
              <Badge tone={view.tone}>{view.label}</Badge>
            </div>
            <div className="text-[13.5px] text-slate-700">
              <div className="font-semibold text-slate-900">What you offer</div>
              <p className="mt-1 line-clamp-3 leading-relaxed text-slate-600">
                {project.offers.trim() || 'No offer description yet. Add what you offer in Offer & style.'}
              </p>
            </div>
            <div className="text-[13px] text-slate-700">
              <div className="font-semibold text-slate-900">Watched sources</div>
              {project.subreddits.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {project.subreddits.slice(0, 6).map((s) => (
                    <span
                      key={s.subreddit}
                      className="inline-flex items-center gap-1.5 rounded-[10px] bg-white px-2.5 py-1 text-[12.5px] font-medium text-slate-800"
                    >
                      <SubredditBadge name={s.subreddit} className="size-4 rounded-[5px] text-[9.5px]" />
                      r/{s.subreddit}
                    </span>
                  ))}
                  {project.subreddits.length > 6 && (
                    <span className="inline-flex items-center rounded-[10px] bg-white px-2.5 py-1 text-[12px] text-slate-500">
                      +{project.subreddits.length - 6} more
                    </span>
                  )}
                </div>
              ) : (
                <p className="mt-1 text-slate-500">None yet — add subreddits in Sources or let AI plan from your offer.</p>
              )}
            </div>
            {(project.search_queries.length > 0 || project.keywords.length > 0) && (
              <div className="text-[13px] text-slate-700">
                <div className="font-semibold text-slate-900">Search signals</div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {(project.search_queries.length ? project.search_queries : project.keywords).slice(0, 5).map((term) => (
                    <span key={term} className="rounded-full bg-white px-2.5 py-1 text-[12px] text-slate-700">
                      {term}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="rounded-[16px] bg-white p-4">
            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-slate-900">
              <Table2 className="size-4 text-[#354fe7]" />
              Need Reddit table exports instead?
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
              Export Reddit posts, comments, or user profiles into Kinetic tables. Search &amp; user exports run on the server with no browser needed.
            </p>
            <Link
              to="/automations/catalogue"
              className="mt-2.5 inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7] hover:underline"
            >
              Open Reddit exports <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </InnerPanel>
      </div>
    </SurfaceCard>
  );
}

// ---- compact status strip for active/actionable non-blocked states ----

export function StatusStrip({
  readiness,
  view,
}: {
  readiness: ProjectReadiness;
  view: ReadinessView;
}) {
  return (
    <section
      className="mb-4 flex flex-col gap-2.5 rounded-[20px] bg-white px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
      aria-label="Project run status"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={view.tone} dot={readiness.state === 'running' || readiness.state === 'processing'}>
            {view.label}
          </Badge>
          <span className="text-[12.5px] font-medium text-slate-500">Last scan: {view.lastRun}</span>
          {readiness.working > 0 && (
            <span className="text-[12.5px] text-slate-500">· {readiness.working} being judged</span>
          )}
        </div>
        <p className="text-[13px] text-slate-700">{view.summary}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {view.secondary && <ActionButton action={view.secondary} size="sm" />}
        <ActionButton action={view.primary} size="sm" />
      </div>
    </section>
  );
}

// ---- Activity panel (below tab content) ----

export function ActivityPanel({
  project,
  readiness,
  view,
  running,
}: {
  project: Project;
  readiness: ProjectReadiness;
  view: ReadinessView;
  running: boolean;
}) {
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const { toast } = useUi();
  const toggle = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/${project.active ? 'stop' : 'resume'}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] });
      toast(project.active ? 'Project paused' : 'Project resumed');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const q = useQuery({
    queryKey: ['reddit-activity', project.id],
    queryFn: () => api.get(`/api/reddit/projects/${project.id}/activity`).then((r) => r.data as ActivityData),
    refetchInterval: (qq) => (running || qq.state.data?.now.length || qq.state.data?.queued || qq.state.data?.waiting.length ? 3000 : 15000),
  });
  const data = q.data;
  if (!data) return null;
  const events = all ? data.events : data.events.slice(0, 6);
  const tone: Record<string, string> = {
    error: 'text-red-600',
    attention: 'text-amber-700',
    draft: 'text-emerald-700',
    retry: 'text-slate-800',
  };
  const canPause =
    project.active &&
    (running || readiness.working > 0 || !!readiness.last_completed_at || (project.auto_scan && readiness.ai_ready && readiness.online_browsers > 0));

  return (
    <SurfaceCard className="mt-5">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[14px] font-semibold text-slate-950">
        <Activity className="size-4 text-slate-500" />
        <span>Activity</span>
        <Badge tone={view.tone}>{view.label}</Badge>
        <span className="text-[12.5px] font-normal text-slate-500">
          · Posted with offer: {project.balance.mentions}/{project.balance.posted}
        </span>
        <span className="ml-auto">
          {!project.active ? (
            <Button size="sm" variant="primary" icon={<Play className="size-3.5" />} loading={toggle.isPending} onClick={() => toggle.mutate()}>
              Resume
            </Button>
          ) : canPause ? (
            <Button
              size="sm"
              icon={<Pause className="size-3.5" />}
              loading={toggle.isPending}
              onClick={() => toggle.mutate()}
              title="Pause judging, reading and drafting for this project"
            >
              Pause project
            </Button>
          ) : null}
        </span>
      </div>

      {data.now.map((x, i) => (
        <div key={i} className="mb-2 flex items-center gap-2.5 rounded-[14px] bg-[#f2f3f5] px-3.5 py-2.5 text-[13.5px]">
          <Loader2 className="size-4 shrink-0 animate-spin text-[#354fe7]" />
          <span className="font-medium text-slate-950">{x.doing}</span>
          <span className="text-slate-500">{x.browser ? `in ${x.browser}` : 'in Kinetic'}</span>
        </div>
      ))}

      {data.waiting.length > 0 && (
        <ul className="mb-3 space-y-1.5 rounded-[14px] bg-[#f2f3f5] px-3.5 py-2.5">
          {data.waiting.map((w, i) => (
            <li key={i} className="flex items-start gap-2 text-[13px] text-slate-700">
              <Hourglass className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              {w}
            </li>
          ))}
        </ul>
      )}

      {!data.now.length && !data.waiting.length && data.events.length > 0 && view.isComplete && (
        <p className="mb-2.5 text-[13px] text-emerald-700">Last scan finished {view.lastRun}.</p>
      )}

      {!events.length ? (
        <p className="text-[13px] text-slate-500">{view.summary}</p>
      ) : (
        <ol className="relative ml-1.5 mt-1">
          <span className="absolute bottom-2 left-[3px] top-2 w-px bg-slate-200" aria-hidden />
          {events.map((e, i) => (
            <li key={i} className="relative flex gap-3 pb-2 pl-5 last:pb-0">
              <span
                className={cx(
                  'absolute left-0 top-[7px] size-[7px] rounded-full',
                  i === 0
                    ? 'bg-[#354fe7] ring-4 ring-[#e6eafd]'
                    : e.kind === 'error'
                      ? 'bg-red-400'
                      : e.kind === 'attention'
                        ? 'bg-amber-400'
                        : e.kind === 'draft'
                          ? 'bg-emerald-500'
                          : 'bg-slate-300',
                )}
              />
              <span className={cx('min-w-0 text-[13px] leading-5', i === 0 ? 'font-medium text-slate-950' : tone[e.kind] ?? 'text-slate-600')}>
                {e.message}
              </span>
            </li>
          ))}
        </ol>
      )}

      {data.events.length > 6 && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-2.5 text-[12.5px] font-medium text-slate-500 hover:text-slate-950"
        >
          {all ? 'Show less' : `Show all ${data.events.length}`}
        </button>
      )}
    </SurfaceCard>
  );
}

// ---- Sources / Subreddits tab ----

export function SubredditsTab({
  project,
  d,
  readiness,
  aiHref,
  onGoSetup,
}: {
  project: Project;
  d: Overview;
  readiness: ProjectReadiness;
  aiHref: string;
  onGoSetup: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [rows, setRows] = useState<(SubredditRow & { muted?: boolean })[]>(project.subreddits);
  const [adding, setAdding] = useState('');
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    setRows(project.subreddits);
    setDirty(false);
  }, [project.id, project.subreddits]);

  const save = useMutation({
    mutationFn: (list: typeof rows) =>
      api.put(`/api/reddit/projects/${project.id}/subreddits`, {
        subreddits: list.map((r) => ({
          subreddit: r.subreddit,
          enabled: r.enabled,
          rules: r.rules,
          promo_policy: r.promo_policy,
          ...(r.muted === false ? { muted: false } : {}),
        })),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      setDirty(false);
      toast('Saved');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const rediscover = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/discover`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      toast('Search queries and subreddits updated.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const set = (i: number, patch: Partial<SubredditRow & { muted?: boolean }>) => {
    setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    setDirty(true);
  };

  const add = () => {
    const names = cleanSubredditList(adding);
    const fresh = names.filter((n) => !rows.some((r) => r.subreddit.toLowerCase() === n.toLowerCase()));
    if (!fresh.length) return;
    setRows((r) => [
      ...r,
      ...fresh.map((subreddit) => ({
        subreddit,
        enabled: true,
        rules: '',
        promo_policy: 'unknown',
        muted_reason: null,
        last_scanned_at: null,
        source: 'you',
        added_at: null,
        stats: { seen: 0, drafted: 0, posted: 0, rejected: 0 },
      })),
    ]);
    setAdding('');
    setDirty(true);
  };

  const canPlan = d.ai_ready && readiness.has_offer && project.active;
  const activelyPlanning = !!readiness.doing && /planning/i.test(readiness.doing.what);
  const unplanned = !project.discovered_at;

  const discoveryNote = () => {
    if (activelyPlanning) return 'Planning searches and subreddits right now…';
    if (!project.active) return 'Project is paused. Resume it before planning searches and subreddits.';
    if (!readiness.has_offer) return 'Add what you offer in Offer & style so Kinetic can plan searches and subreddits.';
    if (!d.ai_ready) return 'Waiting for AI. Connect an AI provider on Integrations so Kinetic can plan searches, or add subreddits manually below.';
    if (unplanned) {
      return project.auto_scan
        ? 'AI is ready. Planning starts on the next pass, or click Plan searches now.'
        : 'Not planned yet. Click Plan searches now to preview suggested queries and subreddits.';
    }
    return null;
  };
  const note = discoveryNote();

  return (
    <div className="space-y-4">
      <SurfaceCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <h2 className="text-[17px] font-bold tracking-tight text-slate-950">Sources &amp; search queries</h2>
            <p className="mt-1 text-[13.5px] text-slate-600">
              Scans check your watched subreddits and run search queries across Reddit based on your offer. Remove any subreddit you do not want and Kinetic will not add it again.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!d.ai_ready ? (
              <Link to={aiHref}>
                <Button size="sm" icon={<Sparkles className="size-3.5" />}>
                  Connect AI
                </Button>
              </Link>
            ) : !readiness.has_offer ? (
              <Button size="sm" onClick={onGoSetup}>
                Set up offer
              </Button>
            ) : (
              <Button size="sm" icon={<Sparkles className="size-3.5" />} disabled={!canPlan} loading={rediscover.isPending} onClick={() => rediscover.mutate()}>
                {unplanned ? 'Plan searches now' : 'Look for more now'}
              </Button>
            )}
            <Button size="sm" variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(rows)}>
              Save
            </Button>
          </div>
        </div>

        <InnerPanel>
          <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">Planned Reddit search queries</div>
          {project.search_queries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {project.search_queries.map((q) => (
                <span key={q} className="rounded-full bg-white px-3 py-1 text-[13px] font-medium text-slate-800">
                  &ldquo;{q}&rdquo;
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-slate-600">{note ?? 'No search queries planned yet.'}</p>
          )}
        </InnerPanel>

        {/* Watched subreddits list */}
        {!rows.length ? (
          <InnerPanel>
            {activelyPlanning ? (
              <EmptyState icon={<Loader2 className="size-5 animate-spin text-[#354fe7]" />} title="Planning subreddits" description="Kinetic is suggesting subreddits from your offer now." />
            ) : !project.active ? (
              <EmptyState icon={<Pause className="size-5" />} title="No subreddits yet (project paused)" description="Resume the project to plan subreddits automatically, or add subreddits manually below." />
            ) : !readiness.has_offer ? (
              <EmptyState
                icon={<MessagesSquare className="size-5" />}
                title="Add your offer to plan subreddits"
                description="Kinetic needs an explicit description of what you offer before it suggests subreddits, or you can add subreddits manually below."
                action={
                  <Button variant="primary" onClick={onGoSetup}>
                    Set up offer
                  </Button>
                }
              />
            ) : !d.ai_ready ? (
              <EmptyState
                icon={<Sparkles className="size-5" />}
                title="Waiting for AI to suggest subreddits"
                description="Connect an AI provider so Kinetic can suggest subreddits from your offer, or add subreddits manually below."
                action={
                  <Link to={aiHref}>
                    <Button variant="primary">Connect AI</Button>
                  </Link>
                }
              />
            ) : (
              <EmptyState
                icon={<Sparkles className="size-5" />}
                title="No subreddits added yet"
                description="Plan searches and subreddits from your offer now, or add subreddits manually below."
                action={
                  <Button variant="primary" loading={rediscover.isPending} onClick={() => rediscover.mutate()}>
                    Plan searches &amp; subreddits
                  </Button>
                }
              />
            )}
          </InnerPanel>
        ) : (
          <div className="space-y-2.5">
            {rows.map((r, i) => {
              const src = SOURCES[r.source] ?? SOURCES.you!;
              const muted = !!r.muted_reason && r.muted !== false;
              return (
                <div key={r.subreddit} className={cx('rounded-[16px] bg-[#f2f3f5] px-4 py-3.5', (muted || !r.enabled) && 'opacity-70')}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <SubredditBadge name={r.subreddit} />
                    <a
                      href={`https://www.reddit.com/r/${r.subreddit}/`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[15px] font-semibold text-slate-950 hover:text-[#354fe7] hover:underline"
                    >
                      r/{r.subreddit}
                    </a>
                    <Badge tone={src.tone}>{src.label}</Badge>
                    {muted && <Badge tone="orange">{r.muted_reason}</Badge>}
                    {r.promo_policy !== 'unknown' && <Badge>{POLICIES[r.promo_policy]}</Badge>}
                    <span className="text-[13px] text-slate-500">
                      {r.stats.seen} seen · {r.stats.drafted} drafted · {r.stats.posted} posted
                    </span>
                    <span className="ml-auto flex flex-wrap items-center gap-2">
                      {muted && (
                        <Button size="sm" onClick={() => set(i, { muted: false, muted_reason: null })}>
                          Bring back
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" onClick={() => setOpen(open === r.subreddit ? null : r.subreddit)}>
                        {open === r.subreddit ? 'Close' : 'Rules'}
                      </Button>
                      <Toggle checked={r.enabled} onChange={(v) => set(i, { enabled: v })} label="Watch" />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Trash2 className="size-3.5" />}
                        aria-label={`Remove r/${r.subreddit}`}
                        title="Remove. Kinetic will not add it again."
                        onClick={() => {
                          setRows((x) => x.filter((_, j) => j !== i));
                          setDirty(true);
                        }}
                      />
                    </span>
                  </div>
                  {open === r.subreddit && (
                    <div className="mt-3.5 grid gap-3 rounded-[14px] bg-white p-4 sm:grid-cols-[200px_1fr]">
                      <Field label="Links and promotion">
                        <Select value={r.promo_policy} onChange={(e) => set(i, { promo_policy: e.target.value })}>
                          {Object.entries(POLICIES).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field
                        label="Rules to respect"
                        hint={
                          <>
                            Drafts follow these.{' '}
                            <a className="underline" href={`https://www.reddit.com/r/${r.subreddit}/about/rules`} target="_blank" rel="noreferrer">
                              Open the rules
                            </a>
                          </>
                        }
                      >
                        <Textarea rows={2} value={r.rules} placeholder="No self-promotion. No links in comments." onChange={(e) => set(i, { rules: e.target.value })} />
                      </Field>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1 text-[13px] text-slate-600">
          <label htmlFor="add-subreddit-input" className="font-medium text-slate-700">
            Add a subreddit manually:
          </label>
          <Input
            id="add-subreddit-input"
            className="h-9 w-56"
            value={adding}
            placeholder="e.g. smallbusiness"
            onChange={(e) => setAdding(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') add();
            }}
          />
          <Button size="sm" icon={<Plus className="size-3.5" />} onClick={add}>
            Add
          </Button>
        </div>
      </SurfaceCard>
    </div>
  );
}

// ---- Knowledge picker helper (shared by NewProjectModal & OfferStyleTab) ----

export function KnowledgeOfferPicker({ onApply }: { onApply: (text: string, title: string) => void }) {
  const { toast } = useUi();
  const docs = useKnowledgeDocs(true);
  const [selectedDocId, setSelectedDocId] = useState('');
  const [loadingDoc, setLoadingDoc] = useState(false);

  const loadDoc = async (id: string) => {
    setSelectedDocId(id);
    if (!id) return;
    setLoadingDoc(true);
    try {
      const r = await api.get<{ data: { title: string; content: string } }>(`/api/knowledge/docs/${id}`);
      const content = String(r.data.content ?? '').trim();
      if (!content) {
        toast(`"${r.data.title}" is empty. Write your offer directly below.`, 'info');
      } else {
        onApply(content.slice(0, 4000), r.data.title);
        toast(`Loaded offer from "${r.data.title}"`);
      }
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setLoadingDoc(false);
    }
  };

  if (docs.isLoading) return null;
  const list = docs.data ?? [];
  if (!list.length) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[13px] bg-[#f2f3f5] px-3.5 py-2.5 text-[12.5px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <BookOpen className="size-3.5 text-slate-400" />
          No Knowledge documents in this workspace yet.
        </span>
        <Link to="/knowledge" className="font-semibold text-[#354fe7] hover:underline">
          Open Knowledge
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[13px] bg-[#f2f3f5] px-3.5 py-2.5 text-[12.5px]">
      <BookOpen className="size-3.5 shrink-0 text-slate-500" />
      <span className="text-slate-600">Use a Knowledge document:</span>
      <Select aria-label="Use a Knowledge document" className="h-8 min-w-48 flex-1" value={selectedDocId} disabled={loadingDoc} onChange={(e) => void loadDoc(e.target.value)}>
        <option value="">Choose a document…</option>
        {list.map((doc) => (
          <option key={doc.id} value={String(doc.id)}>
            {doc.folder_path ? `${doc.folder_path} / ${doc.title}` : doc.title}
          </option>
        ))}
      </Select>
      {loadingDoc && <Loader2 className="size-3.5 animate-spin text-slate-500" />}
    </div>
  );
}

// ---- Offer & style tab ----

export function OfferStyleTab({
  project,
  d,
  readiness,
  view,
}: {
  project: Project;
  d: Overview;
  readiness: ProjectReadiness;
  view: ReadinessView;
}) {
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const [f, setF] = useState(() => ({ ...project, keywordsText: project.keywords.join(', ') }));

  useEffect(() => {
    setF({ ...project, keywordsText: project.keywords.join(', ') });
  }, [project.id]);

  const save = useMutation({
    mutationFn: async () => {
      await api.patch(`/api/reddit/projects/${project.id}`, {
        name: f.name,
        offers: f.offers,
        style: f.style,
        keywords: f.keywordsText.split(',').map((s) => s.trim()).filter(Boolean),
        active: f.active,
        auto_scan: f.auto_scan,
        lookback_days: f.lookback_days,
        scan_every_hours: f.scan_every_hours,
        min_score: f.min_score,
        daily_draft_cap: f.daily_draft_cap,
        per_subreddit_daily_cap: f.per_subreddit_daily_cap,
      });
      await api.put(`/api/reddit/projects/${project.id}/accounts`, { account_ids: f.account_ids });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      toast('Saved');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const remove = async () => {
    if (
      !(await confirm({
        title: `Delete "${project.name}"?`,
        message: 'Its queue and history are deleted. Posts seen by other projects stay.',
        confirmLabel: 'Delete',
        danger: true,
      }))
    ) {
      return;
    }
    await api
      .del(`/api/reddit/projects/${project.id}`)
      .then(() => qc.invalidateQueries({ queryKey: ['reddit'] }))
      .catch((e) => toast(errorMessage(e), 'error'));
  };

  const num = (k: keyof Project) => (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  const parsedKeywords = f.keywordsText.split(',').map((s) => s.trim()).filter(Boolean);
  const exampleOffers = d.examples?.offers ?? '';
  const exampleKeywords = d.examples?.keywords ?? [];

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-4">
        {!f.offers.trim() && (
          <Alert tone="yellow" title="Add what you offer">
            This project has no offer description yet. Write your own offer or load a Knowledge document so searches and reply drafts match your work.
          </Alert>
        )}
        <SurfaceCard className="space-y-4">
          <Field label="Project name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-700">What you offer</span>
              {exampleOffers && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setF({
                      ...f,
                      offers: exampleOffers,
                      keywordsText: f.keywordsText.trim() ? f.keywordsText : exampleKeywords.join(', '),
                    })
                  }
                >
                  Use agency example
                </Button>
              )}
            </div>
            <KnowledgeOfferPicker onApply={(text) => setF((cur) => ({ ...cur, offers: text }))} />
            <Textarea
              rows={4}
              value={f.offers}
              placeholder={exampleOffers ? `Example: ${exampleOffers}` : 'Describe what you sell and who it helps in plain words.'}
              onChange={(e) => setF({ ...f, offers: e.target.value })}
            />
            <span className="block text-xs text-slate-500">Plain words. Kinetic uses this to plan searches, score fit, and write replies.</span>
          </div>
          <Field label="Signals of a need (optional)" hint="Words and phrases, separated by commas. Leave blank to let AI plan queries strictly from your offer.">
            <Textarea
              rows={2}
              value={f.keywordsText}
              placeholder="Example: looking for a studio, brand redesign, recommendations, need help with"
              onChange={(e) => setF({ ...f, keywordsText: e.target.value })}
            />
          </Field>
        </SurfaceCard>

        {!readiness.last_completed_at && (
          <SurfaceCard className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-bold text-slate-950">First-scan preview</h3>
              <Badge tone={view.tone}>{view.label}</Badge>
            </div>
            <InnerPanel className="space-y-2 text-[13px] text-slate-700">
              <div>
                <span className="font-semibold text-slate-900">Offer: </span>
                {f.offers.trim() ? f.offers.trim() : <span className="text-amber-700">Missing — add an offer above before scanning.</span>}
              </div>
              <div>
                <span className="font-semibold text-slate-900">Signals &amp; search terms: </span>
                {parsedKeywords.length ? (
                  parsedKeywords.join(', ')
                ) : project.search_queries.length ? (
                  project.search_queries.join(', ')
                ) : (
                  <span className="text-slate-500">None entered — discovery will generate queries from your offer once AI is ready.</span>
                )}
              </div>
              <div>
                <span className="font-semibold text-slate-900">Watched subreddits: </span>
                {project.subreddits.length ? (
                  project.subreddits.map((s) => `r/${s.subreddit}`).join(', ')
                ) : (
                  <span className="text-slate-500">None yet — add manually in Sources or plan with AI.</span>
                )}
              </div>
            </InnerPanel>
          </SurfaceCard>
        )}

        <SurfaceCard className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[16px] font-bold text-slate-950">Writing style</h3>
              <p className="text-[13px] text-slate-500">How every reply should sound. Write it like instructions to a person.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setF({ ...f, style: d.defaults.style })}>
              Use the default
            </Button>
          </div>
          <Textarea rows={10} value={f.style} onChange={(e) => setF({ ...f, style: e.target.value })} className="text-[13.5px] leading-relaxed" />
        </SurfaceCard>
      </div>

      <div className="space-y-4">
        <SurfaceCard className="space-y-4">
          <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Project on" description="Posts are judged and replies drafted while it is on." />
          <Toggle
            checked={f.auto_scan}
            onChange={(v) => setF({ ...f, auto_scan: v })}
            label="Scan automatically"
            description={f.auto_scan ? 'Runs on the schedule below once AI and a paired browser are online.' : 'Scans run only when you click Scan now.'}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Look back (days)">
              <Input type="number" min={1} max={30} value={f.lookback_days} onChange={num('lookback_days')} />
            </Field>
            <Field label="Scan every (hours)">
              <Input type="number" min={1} max={72} value={f.scan_every_hours} onChange={num('scan_every_hours')} />
            </Field>
            <Field label="Drafts per day">
              <Input type="number" min={1} max={100} value={f.daily_draft_cap} onChange={num('daily_draft_cap')} />
            </Field>
            <Field label="Per subreddit per day">
              <Input type="number" min={1} max={50} value={f.per_subreddit_daily_cap} onChange={num('per_subreddit_daily_cap')} />
            </Field>
          </div>
          <Field label={`Minimum fit: ${f.min_score}`} hint="Higher means fewer, better drafts.">
            <input type="range" min={30} max={95} step={5} value={f.min_score} onChange={num('min_score')} className="w-full accent-[#354fe7]" />
          </Field>
        </SurfaceCard>

        <SurfaceCard className="space-y-3">
          <div>
            <h3 className="text-[16px] font-bold text-slate-950">Accounts for this project</h3>
            <p className="mt-0.5 text-[13px] text-slate-500">None chosen means any account.</p>
          </div>
          {!d.accounts.length && (
            <p className="text-[13px] text-slate-500">
              No accounts yet.{' '}
              <Link to="/reddit/settings" className="font-medium text-[#354fe7] hover:underline">
                Open Settings &amp; accounts
              </Link>
              .
            </p>
          )}
          <div className="space-y-1.5">
            {d.accounts.map((a) => (
              <label key={a.id} className="flex min-h-[38px] cursor-pointer items-center gap-2.5 rounded-[12px] bg-[#f2f3f5] px-3 py-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="size-4 accent-[#354fe7]"
                  checked={f.account_ids.includes(a.id)}
                  onChange={(e) =>
                    setF({
                      ...f,
                      account_ids: e.target.checked ? [...f.account_ids, a.id] : f.account_ids.filter((x) => x !== a.id),
                    })
                  }
                />
                <span>u/{a.username}</span>
              </label>
            ))}
          </div>
        </SurfaceCard>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Save changes
          </Button>
          <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={remove}>
            Delete project
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---- New project modal ----

export function NewProjectModal({
  d,
  onClose,
  onCreated,
}: {
  d: Overview;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [name, setName] = useState('');
  const [offers, setOffers] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [subredditsText, setSubredditsText] = useState('');
  const [autoScan, setAutoScan] = useState(false);

  const parsedKeywords = keywordsText.split(',').map((s) => s.trim()).filter(Boolean);
  const parsedSubreddits = cleanSubredditList(subredditsText);
  const exampleOffers = d.examples?.offers ?? '';
  const exampleKeywords = d.examples?.keywords ?? [];
  const prereqsReady = d.ai_ready && d.browsers.online.length > 0;

  const create = useMutation({
    mutationFn: () =>
      api.post('/api/reddit/projects', {
        name: name.trim(),
        offers: offers.trim(),
        keywords: parsedKeywords,
        subreddits: parsedSubreddits,
        auto_scan: autoScan,
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      onCreated(r.data.id);
      onClose();
      if (autoScan && prereqsReady) toast('Project created. Kinetic is planning where to look.');
      else if (!d.ai_ready && !d.browsers.online.length) toast('Project created. Connect AI and a paired browser before running your first scan.');
      else if (!d.ai_ready) toast('Project created. Connect AI on Integrations to plan searches and draft replies.');
      else if (!d.browsers.online.length) toast('Project created. Connect a paired Chrome browser to run scans.');
      else toast('Project created. Preview your setup and click Scan now when ready.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title="New Reddit reply project"
      description="Describe what you offer, or load a Knowledge document. Preview your offer and terms before enabling the first scan."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim() || !offers.trim()} loading={create.isPending} onClick={() => create.mutate()}>
            {autoScan ? 'Create & enable automatic scans' : 'Create project'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Project name">
          <Input autoFocus value={name} placeholder="e.g. Brand & web design studio" onChange={(e) => setName(e.target.value)} />
        </Field>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-700">
              What you offer <span className="text-red-500">*</span>
            </span>
            {exampleOffers && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setOffers(exampleOffers);
                  if (!keywordsText.trim() && exampleKeywords.length) setKeywordsText(exampleKeywords.join(', '));
                }}
              >
                Use agency example
              </Button>
            )}
          </div>
          <KnowledgeOfferPicker onApply={(text) => setOffers(text)} />
          <Textarea
            rows={4}
            value={offers}
            placeholder={exampleOffers ? `Example: ${exampleOffers}` : 'Example: We design brand systems and marketing sites for seed-stage B2B teams.'}
            onChange={(e) => setOffers(e.target.value)}
          />
          <span className="block text-xs text-slate-500">
            Required. Plain words describing what you do — Kinetic never fills in sample agency text automatically.
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Signals & search terms (optional)" hint="Comma-separated phrases people use when they need you.">
            <Input value={keywordsText} placeholder="e.g. website redesign, brand studio, hire designer" onChange={(e) => setKeywordsText(e.target.value)} />
          </Field>
          <Field label="Starting subreddits (optional)" hint="Comma-separated names. Leave blank for AI suggestions.">
            <Input value={subredditsText} placeholder="e.g. startups, web_design" onChange={(e) => setSubredditsText(e.target.value)} />
          </Field>
        </div>

        <InnerPanel className="space-y-2 text-[13px]">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">Preview before first scan</div>
          <div>
            <span className="font-medium text-slate-900">Offer: </span>
            {offers.trim() ? (
              <span className="text-slate-700">{offers.trim()}</span>
            ) : (
              <span className="text-slate-400">Write what you offer above (or pick a Knowledge document) to continue.</span>
            )}
          </div>
          <div>
            <span className="font-medium text-slate-900">Signals / search terms: </span>
            {parsedKeywords.length ? (
              <span className="text-slate-700">{parsedKeywords.join(', ')}</span>
            ) : (
              <span className="text-slate-500">None entered — Kinetic will derive search queries from your offer once AI is set up.</span>
            )}
          </div>
          <div>
            <span className="font-medium text-slate-900">Subreddits: </span>
            {parsedSubreddits.length ? (
              <span className="text-slate-700">{parsedSubreddits.map((s) => `r/${s}`).join(', ')}</span>
            ) : (
              <span className="text-slate-500">None entered — AI discovery will suggest subreddits once AI is set up.</span>
            )}
          </div>
          <div className="border-t border-slate-200/80 pt-2.5">
            <Toggle
              checked={autoScan}
              onChange={setAutoScan}
              label="Enable automatic scans right away"
              description={
                autoScan
                  ? prereqsReady
                    ? 'Discovery and the first scan will run automatically.'
                    : 'Will start automatically once AI and a paired browser are connected.'
                  : 'Recommended: review your project page and click Scan now when ready.'
              }
            />
          </div>
        </InnerPanel>
      </div>
    </Modal>
  );
}
