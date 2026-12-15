import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, AlertTriangle, ArrowRight, BookOpen, Check, CheckCircle2, ChevronDown, ChevronUp, Copy, Download, ExternalLink, Hourglass, KeyRound, Loader2, MessagesSquare, Monitor, MousePointerClick, Pause, Play, Plus, RefreshCw, RotateCcw, Settings as SettingsIcon, Sparkles, Square, Table2, Trash2, Users, X,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Page, PageHeader } from '../../components/Layout.tsx';
import { CompanionGuide, SHOTS, Shot } from '../automations/CompanionGuide.tsx';
import type { CompanionStatus } from '../automations/shared.tsx';
import { Alert, Badge, Button, CopyText, EmptyState, Field, Input, Loading, Modal, Pagination, Popover, Select, Tabs, Textarea, Toggle, cx, useUi, type Tone } from '../../components/ui.tsx';

// ---- types (mirror server/src/reddit/routes.ts & store.ts) ----

type ProjectReadinessState =
  | 'stopped'
  | 'running'
  | 'queued'
  | 'missing_ai_and_browser'
  | 'missing_ai'
  | 'missing_browser'
  | 'browser_offline'
  | 'missing_offer'
  | 'processing'
  | 'failed'
  | 'workspace_busy'
  | 'ready'
  | 'complete';

interface ProjectScanSummary {
  id: number;
  status: string;
  phase: 'queued' | 'running' | 'failed' | 'complete';
  subreddits: string[];
  posts_seen: number;
  posts_new: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  tasks_pending: number;
  tasks_leased: number;
  tasks_done: number;
  tasks_failed: number;
}

interface ProjectReadiness {
  state: ProjectReadinessState;
  ai_ready: boolean;
  paired_browsers: number;
  online_browsers: number;
  has_offer: boolean;
  has_targets: boolean;
  can_scan: boolean;
  working: number;
  last_completed_at: string | null;
  doing: { what: string; since: string } | null;
}

interface SubredditRow {
  subreddit: string; enabled: boolean; rules: string; promo_policy: string; muted_reason: string | null; last_scanned_at: string | null; source: string; added_at: string | null;
  stats: { seen: number; drafted: number; posted: number; rejected: number };
}
interface Project {
  id: number; name: string; offers: string; keywords: string[]; style: string; lookback_days: number; scan_every_hours: number; auto_scan: boolean; min_score: number;
  daily_draft_cap: number; per_subreddit_daily_cap: number; active: boolean; last_scan_at: string | null; subreddits: SubredditRow[];
  account_ids: number[]; counts: Record<string, number>; balance: { posted: number; mentions: number }; search_queries: string[]; discovered_at: string | null;
  last_scan?: ProjectScanSummary | null;
  readiness?: ProjectReadiness;
}
interface Account { id: number; username: string; daily_cap: number; active: boolean; notes: string; last_seen_at: string | null; posted: number; device: { id: number; name: string; online: boolean } | null }
interface DeviceRow { id: number; name: string; online: boolean; last_seen_at: string | null; reddit_user: string | null; checked: boolean; needs_you: { message: string; since: string } | null; reddit_paused_until: string | null }
interface Overview {
  projects: Project[]; accounts: Account[]; browsers: { paired: number; online: { id: number; name: string; reddit_user: string | null }[] }; devices: DeviceRow[];
  scan: { id: number; status: string; subreddits: string[]; posts_seen: number; posts_new: number; error: string | null; started_at: string; finished_at: string | null } | null;
  ai_ready: boolean; reject_reasons: Record<string, string>; defaults: { offers: string; style: string; keywords: string[] };
  examples?: { offers: string; keywords: string[] };
}
interface Opp {
  id: number; status: string; score: number | null; intent: string | null; reason: string | null; skip_reason: string | null; reject_reason: string | null; reject_note: string | null; error: string | null;
  draft: string | null; angle: string | null; offer_fit: string | null; mentions_us: boolean; reply_to: string; reply_to_author: string; reply_to_permalink: string; reply_to_text: string | null;
  account: { id: number; username: string } | null; fill: { status: string; error: string | null } | null; posted_url: string | null; decided_at: string | null; posted_at: string | null;
  post: { subreddit: string; title: string; body: string; author: string; permalink: string; posted_at: string | null; comments: number; score: number };
}
interface KnowledgeDocRow {
  id: number; title: string; folder_path?: string | null; excerpt?: string; chars?: number;
}

const POLICIES: Record<string, string> = { unknown: 'Rules not checked', no_links: 'No links', links_ok: 'Links allowed', no_promotion: 'No promotion' };
const PROJECT_TABS = ['review', 'accepted', 'posted', 'history', 'subreddits', 'setup'] as const;

function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)} days ago`;
}

function integrationsAiHref(pathname: string, search = ''): string {
  return `/integrations?returnTo=${encodeURIComponent(`${pathname}${search}`)}#ai`;
}

function cleanSubredditList(raw: string): string[] {
  return [...new Set(raw.split(/[\s,]+/).map((x) => x.trim().replace(/^https?:\/\/[^/]*reddit\.com/i, '').replace(/^\/?r\//i, '').replace(/[/?#].*$/, '')).filter(Boolean))];
}

function deriveReadiness(d: Overview, project: Project): ProjectReadiness {
  if (project.readiness) return project.readiness;
  const working = (project.counts.triage ?? 0) + (project.counts.reading ?? 0) + (project.counts.drafting ?? 0);
  const hasOffer = project.offers.trim().length > 0;
  const hasTargets = project.subreddits.some((s) => s.enabled && !s.muted_reason) || project.search_queries.length > 0;
  const onlineBrowsers = d.browsers.online.length;
  const pairedBrowsers = d.browsers.paired;
  const lastScan = project.last_scan ?? null;
  const lastCompletedAt = lastScan?.status === 'done' ? (lastScan.finished_at ?? project.last_scan_at) : (!lastScan ? project.last_scan_at : null);
  const workspaceBusy = d.scan?.status === 'running' && d.scan.id !== lastScan?.id;
  let state: ProjectReadinessState;
  if (!project.active) state = 'stopped';
  else if (lastScan?.phase === 'running') state = 'running';
  else if (lastScan?.phase === 'queued') state = 'queued';
  else if (!d.ai_ready && onlineBrowsers === 0) state = 'missing_ai_and_browser';
  else if (!d.ai_ready) state = 'missing_ai';
  else if (pairedBrowsers === 0) state = 'missing_browser';
  else if (onlineBrowsers === 0) state = 'browser_offline';
  else if (!hasOffer && !hasTargets) state = 'missing_offer';
  else if (working > 0) state = 'processing';
  else if (lastScan?.phase === 'failed') state = 'failed';
  else if (workspaceBusy) state = 'workspace_busy';
  else if (lastCompletedAt) state = 'complete';
  else state = 'ready';
  const canScan = project.active && d.ai_ready && onlineBrowsers > 0 && (hasOffer || hasTargets) && lastScan?.phase !== 'running' && lastScan?.phase !== 'queued' && !workspaceBusy;
  return {
    state,
    ai_ready: d.ai_ready,
    paired_browsers: pairedBrowsers,
    online_browsers: onlineBrowsers,
    has_offer: hasOffer,
    has_targets: hasTargets,
    can_scan: canScan,
    working,
    last_completed_at: lastCompletedAt,
    doing: null,
  };
}

interface ReadinessAction {
  label: string;
  to?: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
}

interface ReadinessView {
  state: ProjectReadinessState;
  label: string;
  tone: Tone;
  summary: string;
  lastRun: string;
  primary: ReadinessAction;
  secondary?: ReadinessAction;
  isComplete: boolean;
}

function buildReadinessView(
  d: Overview,
  project: Project,
  r: ProjectReadiness,
  opts: {
    aiHref: string;
    onSetup: () => void;
    onScan: () => void;
    onStopScan: (scanId: number) => void;
    onResume: () => void;
    onGoSetup: () => void;
    scanning: boolean;
    stoppingScan: boolean;
    resuming: boolean;
  },
): ReadinessView {
  const scan = project.last_scan ?? null;
  const completedLabel = r.last_completed_at ? ago(r.last_completed_at) : 'Never';
  const connectAi: ReadinessAction = { label: 'Connect AI', to: opts.aiHref, variant: 'primary', icon: <Sparkles className="size-3.5" /> };
  const pairBrowser: ReadinessAction = { label: r.paired_browsers ? 'Check browser' : 'Set up Companion', onClick: opts.onSetup, variant: 'primary', icon: <Monitor className="size-3.5" /> };
  const scanNow: ReadinessAction = { label: 'Scan now', onClick: opts.onScan, variant: 'primary', icon: <RefreshCw className="size-3.5" />, loading: opts.scanning, disabled: !r.can_scan };
  const stopScanId = scan?.id ?? (d.scan?.status === 'running' ? d.scan.id : null);
  const stopScan: ReadinessAction = {
    label: r.state === 'queued' ? 'Cancel scan' : 'Stop scan',
    onClick: () => stopScanId && opts.onStopScan(stopScanId),
    variant: 'secondary',
    icon: <Square className="size-3.5" />,
    loading: opts.stoppingScan,
    disabled: !stopScanId,
  };

  switch (r.state) {
    case 'stopped':
      return {
        state: r.state,
        label: 'Project paused',
        tone: 'gray',
        summary: 'No new posts are scanned, judged, or drafted while this project is paused.',
        lastRun: completedLabel,
        primary: { label: 'Resume project', onClick: opts.onResume, variant: 'primary', icon: <Play className="size-3.5" />, loading: opts.resuming },
        isComplete: false,
      };
    case 'running':
      return {
        state: r.state,
        label: 'Scanning Reddit',
        tone: 'blue',
        summary: scan
          ? `Reading Reddit in your paired browser (${scan.posts_new} new post${scan.posts_new === 1 ? '' : 's'} so far).`
          : 'Reading Reddit in your paired browser.',
        lastRun: scan ? `Started ${ago(scan.started_at)}` : 'Running',
        primary: stopScan,
        isComplete: false,
      };
    case 'queued':
      return {
        state: r.state,
        label: 'Scan queued',
        tone: 'blue',
        summary: r.online_browsers === 0
          ? 'Scan tasks are queued and waiting for a paired Chrome browser with the Companion to come online.'
          : 'Scan tasks are queued and waiting for your paired browser to pick them up.',
        lastRun: scan ? `Queued ${ago(scan.started_at)}` : 'Queued',
        primary: r.online_browsers === 0 ? pairBrowser : stopScan,
        secondary: r.online_browsers === 0 ? stopScan : undefined,
        isComplete: false,
      };
    case 'missing_ai_and_browser':
      return {
        state: r.state,
        label: 'Waiting for AI and browser',
        tone: 'yellow',
        summary: r.paired_browsers === 0
          ? 'Connect an AI provider to plan searches and draft replies, and pair Chrome Companion to read Reddit.'
          : 'Connect an AI provider and open your paired Chrome browser so Kinetic can read Reddit and draft replies.',
        lastRun: completedLabel,
        primary: connectAi,
        secondary: { ...pairBrowser, variant: 'secondary' },
        isComplete: false,
      };
    case 'missing_ai':
      return {
        state: r.state,
        label: 'Waiting for AI',
        tone: 'yellow',
        summary: 'Connect an AI provider on Integrations so Kinetic can plan searches, judge posts, and draft replies.',
        lastRun: completedLabel,
        primary: connectAi,
        isComplete: false,
      };
    case 'missing_browser':
      return {
        state: r.state,
        label: 'Waiting for browser',
        tone: 'blue',
        summary: 'Reddit reply projects read threads in your logged-in Chrome browser through the Kinetic Companion extension.',
        lastRun: completedLabel,
        primary: pairBrowser,
        isComplete: false,
      };
    case 'browser_offline':
      return {
        state: r.state,
        label: 'Browser offline',
        tone: 'yellow',
        summary: 'Your paired Chrome browser is offline. Open Chrome with Kinetic Companion enabled to run scans.',
        lastRun: completedLabel,
        primary: pairBrowser,
        isComplete: false,
      };
    case 'missing_offer':
      return {
        state: r.state,
        label: 'Offer needed',
        tone: 'yellow',
        summary: 'Describe what you offer (or add subreddits) so Kinetic knows which conversations to find and draft for.',
        lastRun: completedLabel,
        primary: { label: 'Set up offer', onClick: opts.onGoSetup, variant: 'primary' },
        isComplete: false,
      };
    case 'processing':
      return {
        state: r.state,
        label: 'Reviewing posts',
        tone: 'blue',
        summary: r.doing?.what
          ? r.doing.what
          : `${r.working} post${r.working === 1 ? '' : 's'} currently being judged, read, or drafted.`,
        lastRun: completedLabel,
        primary: scanNow,
        isComplete: false,
      };
    case 'failed':
      return {
        state: r.state,
        label: 'Last scan failed',
        tone: 'red',
        summary: scan?.error ? `The last scan failed: ${scan.error}` : 'The last scan failed before finishing.',
        lastRun: scan ? `Failed ${ago(scan.finished_at ?? scan.started_at)}` : 'Failed',
        primary: { ...scanNow, label: 'Retry scan' },
        isComplete: false,
      };
    case 'workspace_busy':
      return {
        state: r.state,
        label: 'Another scan is running',
        tone: 'blue',
        summary: 'Another Reddit reply project in this workspace is scanning right now. Wait for it to finish before starting this one.',
        lastRun: completedLabel,
        primary: { ...scanNow, label: 'Waiting for scan', disabled: true },
        isComplete: false,
      };
    case 'ready':
      return {
        state: r.state,
        label: 'Ready for first scan',
        tone: 'blue',
        summary: project.auto_scan
          ? 'AI and browser are ready. Preview your offer and terms, or run the first scan now.'
          : 'AI and browser are ready. Preview your offer and search terms, then click Scan now.',
        lastRun: 'Never',
        primary: scanNow,
        secondary: { label: 'Preview offer & terms', onClick: opts.onGoSetup, variant: 'secondary' },
        isComplete: false,
      };
    case 'complete':
    default:
      return {
        state: 'complete',
        label: 'Scan complete',
        tone: 'green',
        summary: project.auto_scan
          ? `Last scan finished ${completedLabel}. Next automatic scan every ${project.scan_every_hours}h (last ${project.lookback_days} days).`
          : `Last scan finished ${completedLabel}. Automatic scans are off — click Scan now when you want another pass.`,
        lastRun: completedLabel,
        primary: scanNow,
        isComplete: true,
      };
  }
}

function ActionButton({ action, size = 'sm' }: { action: ReadinessAction; size?: 'sm' | 'md' }) {
  if (action.to) {
    return (
      <Link to={action.to}>
        <Button size={size} variant={action.variant ?? 'primary'} icon={action.icon}>{action.label}</Button>
      </Link>
    );
  }
  return (
    <Button size={size} variant={action.variant ?? 'primary'} icon={action.icon} loading={action.loading} disabled={action.disabled} onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

/** A shaded panel (the page separates areas with background shades, not lines). */
const Panel = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cx('rounded-2xl bg-slate-50 p-4 sm:p-5', className)}>{children}</div>;

function useOverview() {
  return useQuery({ queryKey: ['reddit'], queryFn: () => api.get('/api/reddit/overview').then((r) => r.data as Overview), refetchInterval: (q) => (q.state.data?.scan?.status === 'running' || q.state.data?.devices.some((x) => x.needs_you) ? 4000 : 15000) });
}

function useKnowledgeDocs(enabled = true) {
  return useQuery({
    queryKey: ['knowledge-docs'],
    queryFn: () => api.get('/api/knowledge/docs').then((r) => r.data as KnowledgeDocRow[]),
    enabled,
    staleTime: 30_000,
  });
}

/**
 * Reddit reply projects: a projects sidebar (each project has its own queue, subreddits and style)
 * and the shared Reddit accounts (one Chrome profile each). URLs: /reddit/p/:id/:tab, /reddit/accounts, /reddit/settings.
 */
export function RedditPage() {
  const ov = useOverview();
  const nav = useNavigate();
  const loc = useLocation();
  const params = useParams();
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState<null | 'setup' | 'account'>(null);
  const onAccounts = loc.pathname.startsWith('/reddit/accounts') || loc.pathname.startsWith('/reddit/settings');
  const d = ov.data;
  const project = d?.projects.find((p) => p.id === Number(params.projectId)) ?? null;
  const tab = (PROJECT_TABS as readonly string[]).includes(params.tab ?? '') ? params.tab! : 'review';
  const aiHref = integrationsAiHref(loc.pathname, loc.search);

  // /reddit opens the last project (or the first one).
  useEffect(() => {
    if (!d || onAccounts || project) return;
    const last = Number(localStorage.getItem('reddit.project'));
    const target = d.projects.find((p) => p.id === last) ?? d.projects[0];
    if (target) nav(`/reddit/p/${target.id}`, { replace: true });
  }, [d, onAccounts, project, nav]);
  useEffect(() => { if (project) localStorage.setItem('reddit.project', String(project.id)); }, [project?.id]);

  if (ov.isLoading || !d) return <Page><Loading /></Page>;
  const needsYou = d.devices.filter((x) => x.needs_you);

  return (
    <div className="flex h-full min-h-0">
      <ProjectsSidebar d={d} activeId={onAccounts ? null : project?.id ?? null} onAccounts={onAccounts} onNew={() => setCreating(true)} />
      <main className="min-w-0 flex-1 overflow-y-auto">
        <Page>
          {/* Small screens: the sidebar becomes a picker. */}
          <div className="mb-4 flex items-center gap-2 md:hidden">
            <Select aria-label="Project" className="min-w-0 flex-1" value={onAccounts ? 'accounts' : String(project?.id ?? '')}
              onChange={(e) => nav(e.target.value === 'accounts' ? '/reddit/settings' : `/reddit/p/${e.target.value}`)}>
              {!d.projects.length && <option value="">No reply projects yet</option>}
              {d.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value="accounts">Settings &amp; accounts</option>
            </Select>
            <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New</Button>
          </div>
          {needsYou.map((x) => <NeedsYou key={x.id} device={x} />)}
          {onAccounts ? <SettingsPage d={d} aiHref={aiHref} onAdd={() => setGuide('account')} onSetup={() => setGuide('setup')} />
            : project ? <ProjectView d={d} project={project} tab={tab} aiHref={aiHref} onTab={(t) => nav(`/reddit/p/${project.id}/${t}`)} onSetup={() => setGuide('setup')} />
            : (
              <>
                <PageHeader
                  title="Reddit reply projects"
                  badge={<CompanionBadge d={d} compact onSetup={() => setGuide('setup')} />}
                  subtitle="Scan conversations in your paired browser, draft replies with AI, and post manually."
                  actions={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>New project</Button>}
                />
                <div className="mb-5 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                      <MessagesSquare className="size-4 text-slate-500" />
                      Reddit reply projects
                      <Badge tone="blue">You are here</Badge>
                    </div>
                    <p className="mt-1.5 text-slate-600">Finds relevant threads, scores fit, and writes manual reply drafts you review and post by hand.</p>
                    <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11.5px]">
                      <Badge tone={d.browsers.online.length ? 'green' : 'yellow'}>Runtime: Paired Chrome Companion</Badge>
                      <Badge tone={d.ai_ready ? 'green' : 'yellow'}>AI: {d.ai_ready ? 'Ready' : 'Not set up'}</Badge>
                      <Badge tone="gray">Output: Manual reply drafts</Badge>
                    </div>
                    {(!d.ai_ready || !d.browsers.online.length) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {!d.ai_ready && <Link to={aiHref}><Button size="sm" variant="secondary">Connect AI</Button></Link>}
                        {!d.browsers.online.length && <Button size="sm" variant="secondary" onClick={() => setGuide('setup')}>{d.browsers.paired ? 'Check browser' : 'Set up Companion'}</Button>}
                      </div>
                    )}
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 text-[13px]">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                      <Table2 className="size-4 text-slate-500" />
                      Reddit exports
                      <Badge tone="green">Search &amp; users ready now</Badge>
                    </div>
                    <p className="mt-1.5 text-slate-600">Export Reddit posts, comments, or user profiles into Kinetic tables. Search and user exports run on the server with no browser needed.</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <span className="flex flex-wrap gap-1.5">
                        <Badge tone="green">Server (search &amp; users)</Badge>
                        <Badge tone="gray">Output: Kinetic tables</Badge>
                      </span>
                      <Link to="/automations/catalogue" className="inline-flex items-center gap-1 text-[12.5px] font-medium text-slate-900 hover:underline">
                        Open Reddit exports <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
                <Panel>
                  <EmptyState icon={<MessagesSquare className="size-5" />} title="Create your first Reddit reply project"
                    description="Describe what you offer (or load a Knowledge document), preview your offer and terms, then scan once AI and a paired browser are ready."
                    action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>Create a project</Button>} />
                </Panel>
              </>
            )}
        </Page>
      </main>
      <CompanionGuide open={!!guide} onClose={() => setGuide(null)} forReddit newProfile={guide === 'account'} />
      {creating && <NewProject d={d} onClose={() => setCreating(false)} onCreated={(id) => nav(`/reddit/p/${id}`)} />}
    </div>
  );
}

function ProjectsSidebar({ d, activeId, onAccounts, onNew }: { d: Overview; activeId: number | null; onAccounts: boolean; onNew: () => void }) {
  const attention = d.devices.some((x) => x.needs_you);
  const item = (active: boolean) => cx('flex h-8 items-center gap-2.5 rounded-[7px] px-2 text-[13px] transition-colors', active ? 'bg-white font-medium text-slate-900 shadow-sm' : 'text-slate-600 hover:bg-white/70 hover:text-slate-900');
  return (
    <aside className="hidden w-60 shrink-0 flex-col overflow-y-auto bg-slate-50 px-2 py-3 scroll-thin md:flex">
      <button onClick={onNew} className="mb-3 flex h-8 items-center justify-center gap-2 rounded-[7px] bg-zinc-900 px-3 text-[13px] font-medium text-white hover:bg-zinc-800">
        <Plus className="size-3.5" /> New reply project
      </button>
      <div className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[.06em] text-slate-400">Reddit reply projects</div>
      <nav className="flex flex-col gap-px">
        {!d.projects.length && <p className="px-2 py-1 text-[12.5px] text-slate-400">No projects yet</p>}
        {d.projects.map((p) => (
          <Link key={p.id} to={`/reddit/p/${p.id}`} className={item(p.id === activeId)} title={p.name}>
            <span className={cx('size-1.5 shrink-0 rounded-full', p.active ? 'bg-emerald-500' : 'bg-slate-300')} />
            <span className="flex-1 truncate">{p.name}</span>
            {!!p.counts.new && <span className="text-[11.5px] font-semibold text-brand-600">{p.counts.new}</span>}
          </Link>
        ))}
      </nav>
      <div className="px-2 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-[.06em] text-slate-400">Shared</div>
      <Link to="/reddit/settings" className={item(onAccounts)}>
        <SettingsIcon className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="flex-1 truncate">Settings &amp; accounts</span>
        {attention ? <AlertTriangle className="size-3.5 text-amber-600" /> : <span className="text-[11.5px] text-slate-400">{d.accounts.length}</span>}
      </Link>
      <Link to="/automations/catalogue" className={cx(item(false), 'mt-1')}>
        <Table2 className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="flex-1 truncate">Reddit exports</span>
        <ArrowRight className="size-3.5 shrink-0 text-slate-400" />
      </Link>
    </aside>
  );
}

/** A browser hit a captcha: the extension asked the person; this says the same in Kinetic, with a way to carry on. */
function NeedsYou({ device }: { device: DeviceRow }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const go = useMutation({
    mutationFn: () => api.patch(`/api/companion/devices/${device.id}`, { clear_site_pause: 'reddit' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); toast('Continuing. If Reddit still blocks this browser, it will ask again.'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="mb-4">
      <Alert tone="yellow" title={`Reddit wants a quick check in ${device.name}`}
        action={<Button size="sm" variant="primary" loading={go.isPending} onClick={() => go.mutate()}>Continue</Button>}>
        In Chrome, open the red <b>Kinetic</b> tab group (or click the Kinetic notification). If Reddit shows a check there, solve it.
        If there is nothing to solve, click Continue.
      </Alert>
    </div>
  );
}

/** Next to the title: is the Companion connected (and as whom). Click for browsers, versions and updating. */
function CompanionBadge({ d, compact, onSetup }: { d: Overview; compact?: boolean; onSetup?: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const status = useQuery({ queryKey: ['automations', 'companion-status'], queryFn: () => api.get<{ data: CompanionStatus }>('/api/companion/status').then((r) => r.data), staleTime: 30_000 });
  const latest = status.data?.extension.version ?? null;
  const devices = status.data?.devices ?? [];
  // Only browsers in use matter: old pairings that are offline shouldn't nag.
  const outdated = !!latest && devices.some((x) => x.online && x.version && x.version !== latest);
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const unpair = async (id: number, name: string) => {
    if (!(await confirm({ title: `Remove ${name}?`, message: 'This browser stops working for Kinetic. You can pair it again any time.', confirmLabel: 'Remove', danger: true }))) return;
    await api.del(`/api/companion/devices/${id}`).then(() => { qc.invalidateQueries({ queryKey: ['automations'] }); qc.invalidateQueries({ queryKey: ['reddit'] }); }).catch((e) => toast(errorMessage(e), 'error'));
  };
  const online = d.browsers.online;
  const users = online.map((b) => b.reddit_user).filter(Boolean) as string[];
  const label = !d.browsers.paired ? (compact ? 'No browser' : 'Companion not set up') : !online.length ? (compact ? 'Browser offline' : 'Companion offline') : (compact ? 'Browser online' : 'Companion connected');
  const tone = !d.browsers.paired || !online.length ? 'bg-slate-100 text-slate-600' : outdated ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700';
  return (
    <>
      <button ref={ref} type="button" onClick={() => setOpen((o) => !o)} title="Companion status and updates"
        className={cx('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium hover:brightness-95', tone, compact ? 'text-[12px]' : 'text-[13px]')}>
        {online.length ? <CheckCircle2 className={compact ? 'size-3.5' : 'size-4'} /> : <span className="size-2 rounded-full bg-slate-400" />}
        {label}
        {!compact && online.length > 0 && users.length > 0 && <span className="font-normal opacity-80">as {users.map((u) => `u/${u}`).join(', ')}</span>}
        {outdated && <span className="rounded-full bg-amber-200/70 px-1.5 text-[11px]">update</span>}
        <ChevronDown className="size-3.5 opacity-60" />
      </button>
      <Popover anchor={ref.current} open={open} onClose={() => setOpen(false)} align="left" className="max-h-[80vh] w-[420px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-xl bg-white p-4 shadow-xl ring-1 ring-black/5 scroll-thin">
        <div className="space-y-3 text-[13px] text-slate-700">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-900">Kinetic Companion</span>
            {latest && <span className="text-slate-500">Latest: v{latest}</span>}
          </div>
          {devices.length ? (
            <div className="space-y-1.5">
              {devices.map((x) => {
                const row = d.devices.find((y) => y.id === x.id);
                return (
                  <div key={x.id} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                    <span className={cx('size-2 rounded-full', x.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                    <span className="flex-1 truncate font-medium text-slate-800">{row?.name ?? x.name}</span>
                    <span className={cx(x.online && x.version && latest && x.version !== latest ? 'font-medium text-amber-700' : 'text-slate-500')}>{x.version ? `v${x.version}` : ''}{x.online && x.version && latest && x.version !== latest ? ', update' : ''}</span>
                    {!x.online && <button onClick={() => void unpair(x.id, row?.name ?? x.name)} className="text-[12px] text-slate-400 hover:text-red-600">Remove</button>}
                  </div>
                );
              })}
            </div>
          ) : <p className="text-slate-500">No browser is set up yet.</p>}
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="font-medium text-slate-900">Update the extension</div>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-slate-600">
              <li>Download the latest version and unzip it over the old <b>kinetic-companion</b> folder.</li>
              <li>Open <CopyText value="chrome://extensions" /> and click the reload arrow on Kinetic Companion.</li>
            </ol>
            <div className="mt-2"><Shot {...SHOTS.reload} alt="The reload arrow on the Kinetic Companion card" /></div>
            {status.data?.extension.available && (
              <a href={status.data.extension.download_url} download className="mt-2 inline-block"><Button size="sm" variant="primary" icon={<Download className="size-3.5" />}>Download v{latest}</Button></a>
            )}
          </div>
          <PairHere status={status.data} />
          {onSetup && <Button size="sm" onClick={() => { setOpen(false); onSetup(); }}>Step-by-step setup for another browser</Button>}
        </div>
      </Popover>
    </>
  );
}

/** Pairing code right in the Companion popover: download, then pair without leaving the page. */
function PairHere({ status }: { status?: CompanionStatus }) {
  const { toast } = useUi();
  const [code, setCode] = useState<{ code: string; expires_at: string; kinetic_url: string } | null>(null);
  const [, setNow] = useState(0);
  useEffect(() => { if (!code) return; const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t); }, [code]);
  const pair = useMutation({
    mutationFn: () => api.post<{ data: { code: string; expires_at: string; kinetic_url: string } }>('/api/companion/pairing-code'),
    onSuccess: (r) => setCode(r.data),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const live = code && Date.parse(code.expires_at) > Date.now();
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="font-medium text-slate-900">Pair a browser</div>
      <p className="mt-1 text-slate-600">In the extension, click <b>Pair with Kinetic</b> and paste these two.</p>
      <div className="mt-2 space-y-2">
        <div><div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Kinetic URL</div><CopyText value={code?.kinetic_url ?? status?.kinetic_url ?? window.location.origin} /></div>
        <div>
          <div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Pairing code</div>
          {live
            ? <div className="flex items-center gap-2"><span className="font-mono text-lg font-semibold tracking-[0.2em] text-slate-900">{code.code}</span><CopyText value={code.code} /></div>
            : <Button size="sm" icon={<KeyRound className="size-3.5" />} loading={pair.isPending} onClick={() => pair.mutate()}>{code ? 'Code expired, get a new one' : 'Get a pairing code'}</Button>}
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps the page as tall as the last tab while the next one loads, so switching tabs doesn't
 * shrink the page and throw the scroll position back to the top.
 */
function TabBody({ tab, children }: { tab: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState(0);
  const last = useRef(tab);
  if (last.current !== tab) { last.current = tab; const h = ref.current?.offsetHeight ?? 0; if (h !== hold) setHold(h); }
  useEffect(() => { const t = setTimeout(() => setHold(0), 1500); return () => clearTimeout(t); }, [tab]);
  return <div ref={ref} style={hold ? { minHeight: hold } : undefined}>{children}</div>;
}

function ProjectView({ d, project, tab, aiHref, onTab, onSetup }: { d: Overview; project: Project; tab: string; aiHref: string; onTab: (t: string) => void; onSetup: () => void }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const scan = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/scan`),
    onSuccess: (r) => {
      toast(r.data.browsers_online ? 'Scan started' : 'Scan queued. It starts when a paired browser with the Companion is online.');
      qc.invalidateQueries({ queryKey: ['reddit'] });
      qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const stop = useMutation({
    mutationFn: (id: number) => api.post(`/api/reddit/scans/${id}/stop`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] }); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const resume = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/resume`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] }); toast('Project resumed'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const readiness = deriveReadiness(d, project);
  const view = buildReadinessView(d, project, readiness, {
    aiHref,
    onSetup,
    onScan: () => scan.mutate(),
    onStopScan: (id) => stop.mutate(id),
    onResume: () => resume.mutate(),
    onGoSetup: () => onTab('setup'),
    scanning: scan.isPending,
    stoppingScan: stop.isPending,
    resuming: resume.isPending,
  });
  const running = readiness.state === 'running' || readiness.state === 'queued';

  return (
    <>
      <PageHeader
        title={project.name}
        badge={<CompanionBadge d={d} compact onSetup={onSetup} />}
        subtitle={project.offers.trim()
          ? <span className="line-clamp-1">{project.offers}</span>
          : <span className="text-amber-700">No offer set yet. Describe what you offer in Offer &amp; style.</span>}
        actions={<ActionButton action={view.primary} size="md" />}
      />

      {/* Single unified readiness & run status strip — compact on mobile so tabs stay near the top. */}
      <ReadinessBar d={d} project={project} readiness={readiness} view={view} />

      {/* Tab bar always stays above activity. */}
      <Tabs className="mb-4 mt-4" value={tab} onChange={onTab} items={[
        { id: 'review', label: 'Review', count: project.counts.new ?? 0 },
        { id: 'accepted', label: 'To post', count: project.counts.accepted ?? 0 },
        { id: 'posted', label: 'Posted', count: project.counts.posted ?? 0 },
        { id: 'history', label: 'Rejected & skipped' },
        { id: 'subreddits', label: 'Subreddits', count: project.subreddits.length },
        { id: 'setup', label: 'Offer & style' },
      ]} />

      <TabBody tab={tab}>
        {tab === 'review' && <Queue project={project} d={d} statuses="new" readiness={readiness} view={view} onSeePassed={() => onTab('history')} />}
        {tab === 'accepted' && <Queue project={project} d={d} statuses="accepted" readiness={readiness} view={view} emptyTitle="No replies waiting to post" emptyDescription="Accepted replies wait here until you open Reddit and post them by hand." />}
        {tab === 'posted' && <Posted project={project} />}
        {tab === 'history' && <History project={project} />}
        {tab === 'subreddits' && <Subreddits project={project} d={d} readiness={readiness} aiHref={aiHref} onGoSetup={() => onTab('setup')} />}
        {tab === 'setup' && <Setup project={project} d={d} readiness={readiness} view={view} />}
      </TabBody>

      <ActivityPanel project={project} readiness={readiness} view={view} running={running} />
    </>
  );
}

function ReadinessBar({ d, project, readiness, view }: { d: Overview; project: Project; readiness: ProjectReadiness; view: ReadinessView }) {
  const surface: Record<Tone, string> = {
    gray: 'border-slate-200 bg-slate-50',
    blue: 'border-blue-200/80 bg-blue-50/60',
    green: 'border-emerald-200/80 bg-emerald-50/50',
    yellow: 'border-amber-200 bg-amber-50/70',
    red: 'border-red-200 bg-red-50/70',
    purple: 'border-violet-200 bg-violet-50/60',
    orange: 'border-orange-200 bg-orange-50/60',
  };
  const users = d.browsers.online.map((b) => b.reddit_user).filter(Boolean) as string[];
  return (
    <section className={cx('rounded-2xl border p-3.5 sm:p-4', surface[view.tone])} aria-label="Project status">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={view.tone} dot={readiness.state === 'running' || readiness.state === 'processing'}>{view.label}</Badge>
            <span className="text-[12.5px] font-medium text-slate-700">Last scan: {view.lastRun}</span>
            {readiness.working > 0 && <span className="text-[12.5px] text-slate-600">· {readiness.working} being judged</span>}
          </div>
          <p className="text-[13px] leading-snug text-slate-700">{view.summary}</p>
        </div>
        {view.secondary && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <ActionButton action={view.secondary} size="sm" />
          </div>
        )}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-black/5 pt-2 text-[12px] text-slate-600">
        <span>Reddit reply project · Paired Chrome + AI · Manual replies</span>
        <span>·</span>
        <span>Browsers: {d.browsers.online.length}/{d.browsers.paired} online{users.length ? ` (${users.map((u) => `u/${u}`).join(', ')})` : ''}</span>
        <span>·</span>
        <span>AI: {d.ai_ready ? 'Ready' : 'Not set up'}</span>
        <span>·</span>
        <span>Posted with offer: {project.balance.mentions}/{project.balance.posted}</span>
        <Link to="/automations/catalogue" className="inline-flex items-center gap-1 font-medium text-slate-800 hover:underline sm:ml-auto">
          Need table exports? Reddit exports <ArrowRight className="size-3" />
        </Link>
      </div>
    </section>
  );
}

interface ActivityData { now: { browser: string; doing: string; since: string }[]; queued: number; waiting: string[]; events: { kind: string; message: string; at: string }[] }

/** Live: what the browsers are doing for Reddit right now, and what Kinetic found and decided. Rendered below tabs. */
function ActivityPanel({ project, readiness, view, running }: { project: Project; readiness: ProjectReadiness; view: ReadinessView; running: boolean }) {
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const { toast } = useUi();
  const toggle = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/${project.active ? 'stop' : 'resume'}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] }); toast(project.active ? 'Project paused' : 'Project resumed'); },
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
  const tone: Record<string, string> = { error: 'text-red-600', attention: 'text-amber-700', draft: 'text-emerald-700', retry: 'text-slate-800' };
  const canPause = project.active && (
    running
    || readiness.working > 0
    || !!readiness.last_completed_at
    || (project.auto_scan && readiness.ai_ready && readiness.online_browsers > 0)
  );
  return (
    <div className="mt-6 rounded-2xl bg-slate-50 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px] font-semibold text-slate-900">
        <Activity className="size-4 text-slate-500" />Activity
        <Badge tone={view.tone}>{view.label}</Badge>
        <span className="ml-auto">
          {!project.active ? (
            <Button size="sm" variant="primary" icon={<Play className="size-3.5" />} loading={toggle.isPending} onClick={() => toggle.mutate()}>Resume</Button>
          ) : canPause ? (
            <Button size="sm" icon={<Pause className="size-3.5" />} loading={toggle.isPending} onClick={() => toggle.mutate()} title="Pause judging, reading and drafting for this project">Pause project</Button>
          ) : null}
        </span>
      </div>
      {/* Now: what Kinetic and the browsers are doing this moment. */}
      {data.now.map((x, i) => (
        <div key={i} className="mb-1.5 flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-[13.5px]">
          <Loader2 className="size-4 shrink-0 animate-spin text-brand-600" />
          <span className="font-medium text-slate-900">{x.doing}</span>
          <span className="text-slate-500">{x.browser ? `in ${x.browser}` : 'in Kinetic'}</span>
        </div>
      ))}
      {/* Waiting, and why. */}
      {data.waiting.length > 0 && (
        <ul className="mb-3 space-y-1 rounded-xl bg-white px-3 py-2">
          {data.waiting.map((w, i) => (
            <li key={i} className="flex items-start gap-2 text-[13px] text-slate-700"><Hourglass className="mt-0.5 size-3.5 shrink-0 text-amber-600" />{w}</li>
          ))}
        </ul>
      )}
      {!data.now.length && !data.waiting.length && data.events.length > 0 && view.isComplete && <p className="mb-2 text-[13px] text-emerald-700">Last scan finished {view.lastRun}.</p>}
      {!events.length ? <p className="text-[13px] text-slate-500">{view.summary}</p> : (
        // A timeline, newest on top: the latest step is always the first thing you see.
        <ol className="relative ml-1.5 mt-1">
          <span className="absolute bottom-2 left-[3px] top-2 w-px bg-slate-200" aria-hidden />
          {events.map((e, i) => (
            <li key={i} className="relative flex gap-3 pb-2 pl-5 last:pb-0">
              <span className={cx('absolute left-0 top-[7px] size-[7px] rounded-full', i === 0 ? 'bg-brand-600 ring-4 ring-brand-100' : e.kind === 'error' ? 'bg-red-400' : e.kind === 'attention' ? 'bg-amber-400' : e.kind === 'draft' ? 'bg-emerald-500' : 'bg-slate-300')} />
              <span className={cx('min-w-0 text-[13px] leading-5', i === 0 ? 'font-medium text-slate-900' : tone[e.kind] ?? 'text-slate-600')}>{e.message}</span>
            </li>
          ))}
        </ol>
      )}
      {data.events.length > 6 && <button onClick={() => setAll((v) => !v)} className="mt-2 text-[12.5px] font-medium text-slate-500 hover:text-slate-900">{all ? 'Show less' : `Show all ${data.events.length}`}</button>}
    </div>
  );
}

// ---- the queue ----

function useOpps(projectId: number, statuses: string, page = 1) {
  return useQuery({
    queryKey: ['reddit-opps', projectId, statuses, page],
    queryFn: () => api.get(`/api/reddit/projects/${projectId}/opportunities`, { status: statuses, page, per_page: 20 }) as Promise<{ data: Opp[]; meta: any }>,
    refetchInterval: 15000,
  });
}

function Queue({ project, d, statuses, readiness, view, emptyTitle, emptyDescription, onSeePassed }: {
  project: Project; d: Overview; statuses: string; readiness: ProjectReadiness; view: ReadinessView; emptyTitle?: string; emptyDescription?: string; onSeePassed?: () => void;
}) {
  const [page, setPage] = useState(1);
  const q = useOpps(project.id, statuses, page);
  if (q.isLoading) return <Loading />;
  const items = q.data?.data ?? [];
  const passed = (project.counts.not_relevant ?? 0) + (project.counts.skipped ?? 0);
  if (!items.length) {
    if (emptyTitle) {
      return <Panel><EmptyState icon={<MessagesSquare className="size-5" />} title={emptyTitle} description={emptyDescription} /></Panel>;
    }
    // Reserve "All clear" strictly for a completed scan with zero review items.
    if (view.isComplete) {
      return (
        <Panel>
          {onSeePassed && passed > 0
            ? <EmptyState icon={<MessagesSquare className="size-5" />} title="Nothing worth a reply yet"
                description={`Kinetic read ${passed} post${passed === 1 ? '' : 's'} and none looked like someone who needs you. Look through them: if one should get a reply, click "Draft anyway" and Kinetic learns from it.`}
                action={<Button variant="primary" onClick={onSeePassed}>See what it passed on</Button>} />
            : <EmptyState icon={<CheckCircle2 className="size-5 text-emerald-600" />} title="All clear"
                description={`Last scan completed ${view.lastRun} with no new posts needing a reply.`}
                action={<ActionButton action={view.primary} />} />}
        </Panel>
      );
    }
    const icon = readiness.state === 'running' || readiness.state === 'processing'
      ? <Loader2 className="size-5 animate-spin text-blue-600" />
      : readiness.state === 'queued'
        ? <Hourglass className="size-5 text-blue-600" />
        : readiness.state === 'failed'
          ? <AlertTriangle className="size-5 text-red-600" />
          : <MessagesSquare className="size-5" />;
    return (
      <Panel>
        <EmptyState
          icon={icon}
          title={view.label}
          description={view.summary}
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <ActionButton action={view.primary} />
              {view.secondary && <ActionButton action={view.secondary} />}
            </div>
          }
        />
      </Panel>
    );
  }
  return (
    <div className="space-y-4">
      {items.map((o) => <OppCard key={o.id} o={o} project={project} d={d} />)}
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </div>
  );
}

function OppCard({ o, project, d }: { o: Opp; project: Project; d: Overview }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [draft, setDraft] = useState(o.draft ?? '');
  const [showPost, setShowPost] = useState(false);
  const [hint, setHint] = useState('');
  const [redrafting, setRedrafting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [postedUrl, setPostedUrl] = useState('');
  useEffect(() => setDraft(o.draft ?? ''), [o.draft]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['reddit-opps', project.id] }); qc.invalidateQueries({ queryKey: ['reddit'] }); };
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api.post(`/api/reddit/opportunities/${o.id}/${path}`, body ?? {}),
    onSuccess: (r, v) => {
      refresh();
      if (v.path === 'fill') {
        // Wake the Companion in this browser now instead of on its next 30-second check.
        window.postMessage({ kineticCompanion: 'wake' }, window.location.origin);
        const here = !!document.documentElement.dataset.kineticCompanion;
        toast(!r.data.browser_online ? `Queued for ${r.data.browser}. It opens when that browser is online.`
          : here ? `Opening the thread in ${r.data.browser}. Check the reply, then click Comment.`
          : `Opening in ${r.data.browser} within 30 seconds. Check the reply there, then click Comment.`);
      }
      if (v.path === 'redraft') { setRedrafting(false); setHint(''); }
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const save = useMutation({
    mutationFn: (body: { draft?: string; account_id?: number | null }) => api.patch(`/api/reddit/opportunities/${o.id}`, body),
    onSuccess: refresh,
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const saveDraft = () => { if (draft.trim() && draft !== o.draft) save.mutate({ draft }); };
  const copyOpen = async () => {
    await navigator.clipboard.writeText(draft).catch(() => {});
    window.open(o.reply_to_permalink, '_blank', 'noopener');
    toast('Reply copied. Paste it on Reddit.');
  };
  const accounts = d.accounts.filter((a) => a.active && (!project.account_ids.length || project.account_ids.includes(a.id)));
  const toPost = o.status === 'accepted';
  const busy = act.isPending;
  const fill = o.fill;

  return (
    <article className="rounded-2xl bg-slate-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-slate-500">
        <a href={`https://www.reddit.com/r/${o.post.subreddit}/`} target="_blank" rel="noreferrer" className="font-medium text-slate-700 hover:underline">r/{o.post.subreddit}</a>
        <span>{ago(o.post.posted_at)}</span>
        <span>{o.post.comments} comment{o.post.comments === 1 ? '' : 's'}</span>
        {o.score != null && <Badge tone={o.score >= 80 ? 'green' : o.score >= 65 ? 'blue' : 'gray'}>Fit {o.score}</Badge>}
        {o.intent && o.intent !== 'other' && <Badge>{o.intent.replace(/_/g, ' ')}</Badge>}
      </div>
      <a href={o.post.permalink} target="_blank" rel="noreferrer" className="mt-1.5 flex items-start gap-1.5 text-[16px] font-semibold leading-snug text-slate-900 hover:text-brand-700">
        {o.post.title}<ExternalLink className="mt-1 size-3.5 shrink-0 text-slate-400" />
      </a>
      {o.post.body && (
        <div className="mt-1.5">
          <p className={cx('whitespace-pre-line text-sm text-slate-600', !showPost && 'line-clamp-3')}>{o.post.body}</p>
          {o.post.body.length > 220 && (
            <button onClick={() => setShowPost((s) => !s)} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800">
              {showPost ? <>Less <ChevronUp className="size-3" /></> : <>More <ChevronDown className="size-3" /></>}
            </button>
          )}
        </div>
      )}
      {o.reason && <p className="mt-2 text-[13px] text-slate-500"><Sparkles className="mr-1 inline size-3.5 text-slate-400" />{o.reason}</p>}
      {o.offer_fit && <p className="mt-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-[13px] text-emerald-800"><b className="font-semibold">Where we fit:</b> {o.offer_fit}</p>}

      <div className="mt-4 rounded-xl bg-white p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="text-slate-600">
            Reply to <a href={o.reply_to_permalink} target="_blank" rel="noreferrer" className="font-medium text-slate-900 hover:underline">u/{o.reply_to_author}</a>
            {o.reply_to === 'post' ? ' (the post)' : ' (their comment)'}
          </span>
          <label className="flex items-center gap-2 text-slate-500">
            Post as
            <Select aria-label="Post as" className="h-8 w-44 text-[13px]" value={o.account?.id ?? ''} onChange={(e) => save.mutate({ account_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{accounts.length ? 'Choose an account' : 'No accounts yet'}</option>
              {accounts.map((a) => <option key={a.id} value={a.id}>u/{a.username}{a.device?.online ? '' : ' (offline)'}</option>)}
            </Select>
          </label>
        </div>
        {o.reply_to_text && <blockquote className="mb-3 rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-600">{o.reply_to_text}</blockquote>}
        <Textarea aria-label="Draft reply" rows={Math.min(10, Math.max(3, Math.ceil(draft.length / 90)))} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={saveDraft} className="text-[14px] leading-relaxed" />
        <div className="mt-1 flex items-center justify-between text-[11.5px] text-slate-400">
          <span>{o.angle ? `Point: ${o.angle}` : ''}</span>
          <span>{o.mentions_us ? 'Offers your help' : 'Help only, no offer'}</span>
        </div>
        {fill && fill.status !== 'done' && fill.status !== 'cancelled' && (
          <p className="mt-2 text-[13px] text-slate-500">{fill.status === 'failed' ? `Open & fill failed: ${fill.error ?? 'unknown error'}` : 'Open & fill is waiting for the browser.'}</p>
        )}
        {o.error && <p className="mt-2 text-[13px] text-amber-700">{o.error}</p>}
      </div>

      {redrafting && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input autoFocus className="min-w-64 flex-1" placeholder="What to change, e.g. shorter, ask about their setup first" value={hint} onChange={(e) => setHint(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') act.mutate({ path: 'redraft', body: { hint } }); }} />
          <Button size="sm" variant="primary" loading={busy} onClick={() => act.mutate({ path: 'redraft', body: { hint } })}>Write again</Button>
          <Button size="sm" variant="ghost" onClick={() => setRedrafting(false)}>Cancel</Button>
        </div>
      )}
      {rejecting && (
        <div className="mt-3 flex flex-wrap gap-2">
          {Object.entries(d.reject_reasons).map(([k, label]) => (
            <Button key={k} size="sm" onClick={() => { setRejecting(false); act.mutate({ path: 'reject', body: { reason: k } }); }}>{label}</Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>Cancel</Button>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" icon={<MousePointerClick className="size-3.5" />} disabled={busy || !draft.trim()} onClick={() => { saveDraft(); act.mutate({ path: 'fill' }); }}
          title="Opens the thread in the account's browser and types the reply. You click Comment.">Open &amp; fill</Button>
        <Button size="sm" icon={<Copy className="size-3.5" />} onClick={copyOpen}>Copy &amp; open</Button>
        {!toPost && <Button size="sm" icon={<Check className="size-3.5" />} disabled={busy} onClick={() => { saveDraft(); act.mutate({ path: 'accept' }); }}>Accept</Button>}
        {toPost && (
          <span className="flex flex-wrap items-center gap-2">
            <Input className="h-8 w-56 text-[13px] sm:w-64" placeholder="Link to your comment (optional)" value={postedUrl} onChange={(e) => setPostedUrl(e.target.value)} />
            <Button size="sm" icon={<Check className="size-3.5" />} disabled={busy} onClick={() => act.mutate({ path: 'posted', body: postedUrl ? { url: postedUrl } : {} })}>Mark posted</Button>
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} disabled={busy} onClick={() => setRedrafting((v) => !v)}>Redraft</Button>
          <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} disabled={busy} onClick={() => setRejecting((v) => !v)}>Reject</Button>
        </span>
      </div>
    </article>
  );
}

function Posted({ project }: { project: Project }) {
  const [page, setPage] = useState(1);
  const q = useOpps(project.id, 'posted', page);
  if (q.isLoading) return <Loading />;
  const items = q.data?.data ?? [];
  if (!items.length) return <Panel><EmptyState icon={<MessagesSquare className="size-5" />} title="Nothing posted yet" description="Replies you post manually appear here, with a link to your comment." /></Panel>;
  return (
    <div className="space-y-2">
      {items.map((o) => (
        <div key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
          <span className="w-28 shrink-0 text-slate-500">{ago(o.posted_at)}</span>
          <span className="shrink-0 font-medium text-slate-700">r/{o.post.subreddit}</span>
          <a href={o.post.permalink} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-slate-900 hover:underline">{o.post.title}</a>
          <span className="text-slate-500">{o.account ? `u/${o.account.username}` : ''}</span>
          {o.mentions_us && <Badge tone="purple">Offers your help</Badge>}
          {o.posted_url && <a href={o.posted_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline">Your comment <ExternalLink className="size-3" /></a>}
        </div>
      ))}
      <Pagination meta={q.data?.meta} onPage={setPage} />
    </div>
  );
}

function History({ project }: { project: Project }) {
  const [which, setWhich] = useState(() => ((project.counts.rejected ?? 0) > 0 ? 'rejected' : 'not_relevant'));
  const [page, setPage] = useState(1);
  const q = useOpps(project.id, which, page);
  const qc = useQueryClient();
  const { toast } = useUi();
  const anyway = useMutation({
    mutationFn: (id: number) => api.post(`/api/reddit/opportunities/${id}/draft-anyway`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit-opps', project.id] }); qc.invalidateQueries({ queryKey: ['reddit'] }); toast('Writing a reply. It shows up under Review in a minute, and Kinetic learns that posts like this are wanted.'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const reopen = useMutation({
    mutationFn: (id: number) => api.post(`/api/reddit/opportunities/${id}/reopen`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit-opps', project.id] }); qc.invalidateQueries({ queryKey: ['reddit'] }); toast('Moved back to review'); },
  });
  const items = q.data?.data ?? [];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {[['not_relevant', 'Not a fit'], ['rejected', 'Rejected'], ['skipped', 'Skipped'], ['failed', 'Failed']].map(([id, label]) => (
          <button key={id} onClick={() => { setWhich(id!); setPage(1); }} className={cx('rounded-lg px-3 py-1.5 text-sm font-medium', which === id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:text-slate-900')}>
            {label} <span className="opacity-70">{project.counts[id!] ?? 0}</span>
          </button>
        ))}
      </div>
      {q.isLoading ? <Loading /> : !items.length ? <Panel><EmptyState title="Nothing here" /></Panel> : (
        <div className="space-y-2">
          {items.map((o) => (
            <div key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-4 py-3 text-sm">
              <span className="shrink-0 font-medium text-slate-700">r/{o.post.subreddit}</span>
              <a href={o.post.permalink} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-slate-900 hover:underline">{o.post.title}</a>
              <span className="max-w-md truncate text-slate-500" title={o.skip_reason ?? o.reason ?? ''}>
                {which === 'rejected' ? [o.reject_reason?.replace(/_/g, ' '), o.reject_note].filter(Boolean).join(': ') : which === 'failed' ? o.error : o.skip_reason ?? o.reason}
              </span>
              {o.score != null && <span className="text-slate-400">Fit {o.score}</span>}
              {which === 'rejected' && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => reopen.mutate(o.id)}>Review again</Button>}
              {(which === 'not_relevant' || which === 'skipped') && <Button size="sm" icon={<Sparkles className="size-3.5" />} onClick={() => anyway.mutate(o.id)}>Draft anyway</Button>}
            </div>
          ))}
          <Pagination meta={q.data?.meta} onPage={setPage} />
        </div>
      )}
    </div>
  );
}

// ---- subreddits (found by Kinetic) ----

const SOURCES: Record<string, { label: string; tone: 'blue' | 'green' | 'gray' }> = {
  found: { label: 'Found by Kinetic', tone: 'green' }, suggested: { label: 'Suggested by Kinetic', tone: 'blue' }, you: { label: 'Added by you', tone: 'gray' },
};

function Subreddits({ project, d, readiness, aiHref, onGoSetup }: { project: Project; d: Overview; readiness: ProjectReadiness; aiHref: string; onGoSetup: () => void }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [rows, setRows] = useState<(SubredditRow & { muted?: boolean })[]>(project.subreddits);
  const [adding, setAdding] = useState('');
  const [dirty, setDirty] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { setRows(project.subreddits); setDirty(false); }, [project.id, project.subreddits]);
  const save = useMutation({
    mutationFn: (list: typeof rows) => api.put(`/api/reddit/projects/${project.id}/subreddits`, { subreddits: list.map((r) => ({ subreddit: r.subreddit, enabled: r.enabled, rules: r.rules, promo_policy: r.promo_policy, ...(r.muted === false ? { muted: false } : {}) })) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); setDirty(false); toast('Saved'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const rediscover = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/discover`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); toast('Search queries and subreddits updated.'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const set = (i: number, patch: Partial<SubredditRow & { muted?: boolean }>) => { setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDirty(true); };
  const add = () => {
    const names = cleanSubredditList(adding);
    const fresh = names.filter((n) => !rows.some((r) => r.subreddit.toLowerCase() === n.toLowerCase()));
    if (!fresh.length) return;
    setRows((r) => [...r, ...fresh.map((subreddit) => ({ subreddit, enabled: true, rules: '', promo_policy: 'unknown', muted_reason: null, last_scanned_at: null, source: 'you', added_at: null, stats: { seen: 0, drafted: 0, posted: 0, rejected: 0 } }))]);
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
    if (unplanned) return project.auto_scan ? 'AI is ready. Planning starts on the next pass, or click Plan searches now.' : 'Not planned yet. Click Plan searches now to preview suggested queries and subreddits.';
    return null;
  };
  const note = discoveryNote();

  return (
    <div className="space-y-4">
      <Panel className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <h3 className="text-[15px] font-semibold text-slate-900">Subreddits &amp; search queries</h3>
            <p className="mt-0.5 text-[13px] text-slate-600">
              Scans check your watched subreddits and run search queries across Reddit based on your offer.
              Remove any subreddit you do not want and Kinetic will not add it again.
            </p>
          </div>
          <span className="flex flex-wrap gap-2">
            {!d.ai_ready ? (
              <Link to={aiHref}><Button size="sm" icon={<Sparkles className="size-3.5" />}>Connect AI</Button></Link>
            ) : !readiness.has_offer ? (
              <Button size="sm" onClick={onGoSetup}>Set up offer</Button>
            ) : (
              <Button size="sm" icon={<Sparkles className="size-3.5" />} disabled={!canPlan} loading={rediscover.isPending} onClick={() => rediscover.mutate()}>
                {unplanned ? 'Plan searches now' : 'Look for more now'}
              </Button>
            )}
            <Button size="sm" variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(rows)}>Save</Button>
          </span>
        </div>
        <div>
          <div className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-slate-400">Planned Reddit search queries</div>
          {project.search_queries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">{project.search_queries.map((q) => <span key={q} className="rounded-full bg-white px-2.5 py-1 text-[13px] text-slate-700">"{q}"</span>)}</div>
          ) : (
            <p className="text-[13px] text-slate-500">{note ?? 'No search queries planned yet.'}</p>
          )}
        </div>
      </Panel>

      {!rows.length && (
        <Panel>
          {activelyPlanning ? (
            <EmptyState icon={<Loader2 className="size-5 animate-spin text-blue-600" />} title="Planning subreddits" description="Kinetic is suggesting subreddits from your offer now." />
          ) : !project.active ? (
            <EmptyState icon={<Pause className="size-5" />} title="No subreddits yet (project paused)" description="Resume the project to plan subreddits automatically, or add subreddits manually below." />
          ) : !readiness.has_offer ? (
            <EmptyState icon={<MessagesSquare className="size-5" />} title="Add your offer to plan subreddits"
              description="Kinetic needs an explicit description of what you offer before it suggests subreddits, or you can add subreddits manually below."
              action={<Button variant="primary" onClick={onGoSetup}>Set up offer</Button>} />
          ) : !d.ai_ready ? (
            <EmptyState icon={<Sparkles className="size-5" />} title="Waiting for AI to suggest subreddits"
              description="Connect an AI provider so Kinetic can suggest subreddits from your offer, or add subreddits manually below."
              action={<Link to={aiHref}><Button variant="primary">Connect AI</Button></Link>} />
          ) : (
            <EmptyState icon={<Sparkles className="size-5" />} title="No subreddits added yet"
              description="Plan searches and subreddits from your offer now, or add subreddits manually below."
              action={<Button variant="primary" loading={rediscover.isPending} onClick={() => rediscover.mutate()}>Plan searches &amp; subreddits</Button>} />
          )}
        </Panel>
      )}
      <div className="space-y-2">
        {rows.map((r, i) => {
          const src = SOURCES[r.source] ?? SOURCES.you!;
          const muted = !!r.muted_reason && r.muted !== false;
          return (
            <div key={r.subreddit} className={cx('rounded-2xl bg-slate-50 px-4 py-3', (muted || !r.enabled) && 'opacity-70')}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <a href={`https://www.reddit.com/r/${r.subreddit}/`} target="_blank" rel="noreferrer" className="text-[15px] font-semibold text-slate-900 hover:underline">r/{r.subreddit}</a>
                <Badge tone={src.tone}>{src.label}</Badge>
                {muted && <Badge tone="orange">{r.muted_reason}</Badge>}
                {r.promo_policy !== 'unknown' && <Badge>{POLICIES[r.promo_policy]}</Badge>}
                <span className="text-[13px] text-slate-500">{r.stats.seen} seen · {r.stats.drafted} drafted · {r.stats.posted} posted</span>
                <span className="ml-auto flex items-center gap-2">
                  {muted && <Button size="sm" onClick={() => set(i, { muted: false, muted_reason: null })}>Bring back</Button>}
                  <Button size="sm" variant="ghost" onClick={() => setOpen(open === r.subreddit ? null : r.subreddit)}>{open === r.subreddit ? 'Close' : 'Rules'}</Button>
                  <Toggle checked={r.enabled} onChange={(v) => set(i, { enabled: v })} label="Watch" />
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} aria-label={`Remove r/${r.subreddit}`} title="Remove. Kinetic will not add it again." onClick={() => { setRows((x) => x.filter((_, j) => j !== i)); setDirty(true); }} />
                </span>
              </div>
              {open === r.subreddit && (
                <div className="mt-3 grid gap-3 sm:grid-cols-[200px_1fr]">
                  <Field label="Links and promotion">
                    <Select value={r.promo_policy} onChange={(e) => set(i, { promo_policy: e.target.value })}>
                      {Object.entries(POLICIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </Select>
                  </Field>
                  <Field label="Rules to respect" hint={<>Drafts follow these. <a className="underline" href={`https://www.reddit.com/r/${r.subreddit}/about/rules`} target="_blank" rel="noreferrer">Open the rules</a></>}>
                    <Textarea rows={2} value={r.rules} placeholder="No self-promotion. No links in comments." onChange={(e) => set(i, { rules: e.target.value })} />
                  </Field>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
        <span>Add a subreddit manually:</span>
        <Input className="h-8 w-56" value={adding} placeholder="e.g. smallbusiness" onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <Button size="sm" icon={<Plus className="size-3.5" />} onClick={add}>Add</Button>
      </div>
    </div>
  );
}

// ---- Knowledge picker helper (shared by NewProject & Setup) ----

function KnowledgeOfferPicker({ onApply }: { onApply: (text: string, title: string) => void }) {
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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100/80 px-3 py-2 text-[12px] text-slate-600">
        <span className="inline-flex items-center gap-1.5"><BookOpen className="size-3.5 text-slate-400" />No Knowledge documents in this workspace yet.</span>
        <Link to="/knowledge" className="font-medium text-slate-800 underline">Open Knowledge</Link>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-100/80 px-3 py-2 text-[12.5px]">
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

// ---- project setup ----

function Setup({ project, d, readiness, view }: { project: Project; d: Overview; readiness: ProjectReadiness; view: ReadinessView }) {
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const [f, setF] = useState(() => ({ ...project, keywordsText: project.keywords.join(', ') }));
  useEffect(() => setF({ ...project, keywordsText: project.keywords.join(', ') }), [project.id]);
  const save = useMutation({
    mutationFn: async () => {
      await api.patch(`/api/reddit/projects/${project.id}`, {
        name: f.name, offers: f.offers, style: f.style, keywords: f.keywordsText.split(',').map((s) => s.trim()).filter(Boolean), active: f.active, auto_scan: f.auto_scan,
        lookback_days: f.lookback_days, scan_every_hours: f.scan_every_hours, min_score: f.min_score, daily_draft_cap: f.daily_draft_cap, per_subreddit_daily_cap: f.per_subreddit_daily_cap,
      });
      await api.put(`/api/reddit/projects/${project.id}/accounts`, { account_ids: f.account_ids });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit'] }); toast('Saved'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const remove = async () => {
    if (!(await confirm({ title: `Delete "${project.name}"?`, message: 'Its queue and history are deleted. Posts seen by other projects stay.', confirmLabel: 'Delete', danger: true }))) return;
    await api.del(`/api/reddit/projects/${project.id}`).then(() => qc.invalidateQueries({ queryKey: ['reddit'] })).catch((e) => toast(errorMessage(e), 'error'));
  };
  const num = (k: keyof Project) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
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
        <Panel className="space-y-4">
          <Field label="Project name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-700">What you offer</span>
              {exampleOffers && (
                <Button size="sm" variant="ghost" onClick={() => setF({ ...f, offers: exampleOffers, keywordsText: f.keywordsText.trim() ? f.keywordsText : exampleKeywords.join(', ') })}>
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
        </Panel>
        {!readiness.last_completed_at && (
          <Panel className="space-y-2 border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[14px] font-semibold text-slate-900">First-scan preview</h3>
              <Badge tone={view.tone}>{view.label}</Badge>
            </div>
            <div className="text-[13px] text-slate-700">
              <span className="font-medium text-slate-900">Offer: </span>
              {f.offers.trim() ? f.offers.trim() : <span className="text-amber-700">Missing — add an offer above before scanning.</span>}
            </div>
            <div className="text-[13px] text-slate-700">
              <span className="font-medium text-slate-900">Signals &amp; search terms: </span>
              {parsedKeywords.length ? parsedKeywords.join(', ') : project.search_queries.length ? project.search_queries.join(', ') : <span className="text-slate-500">None entered — discovery will generate queries from your offer once AI is ready.</span>}
            </div>
            <div className="text-[13px] text-slate-700">
              <span className="font-medium text-slate-900">Watched subreddits: </span>
              {project.subreddits.length ? project.subreddits.map((s) => `r/${s.subreddit}`).join(', ') : <span className="text-slate-500">None yet — add manually in Subreddits or plan with AI.</span>}
            </div>
          </Panel>
        )}
        <Panel className="space-y-2">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[15px] font-semibold text-slate-900">Writing style</h3>
              <p className="text-[13px] text-slate-500">How every reply should sound. Write it like instructions to a person.</p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setF({ ...f, style: d.defaults.style })}>Use the default</Button>
          </div>
          <Textarea rows={10} value={f.style} onChange={(e) => setF({ ...f, style: e.target.value })} className="text-[13.5px] leading-relaxed" />
        </Panel>
      </div>
      <div className="space-y-4">
        <Panel className="space-y-3">
          <Toggle checked={f.active} onChange={(v) => setF({ ...f, active: v })} label="Project on" description="Posts are judged and replies drafted while it is on." />
          <Toggle checked={f.auto_scan} onChange={(v) => setF({ ...f, auto_scan: v })} label="Scan automatically"
            description={f.auto_scan ? 'Runs on the schedule below once AI and a paired browser are online.' : 'Scans run only when you click Scan now.'} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Look back (days)"><Input type="number" min={1} max={30} value={f.lookback_days} onChange={num('lookback_days')} /></Field>
            <Field label="Scan every (hours)"><Input type="number" min={1} max={72} value={f.scan_every_hours} onChange={num('scan_every_hours')} /></Field>
            <Field label="Drafts per day"><Input type="number" min={1} max={100} value={f.daily_draft_cap} onChange={num('daily_draft_cap')} /></Field>
            <Field label="Per subreddit per day"><Input type="number" min={1} max={50} value={f.per_subreddit_daily_cap} onChange={num('per_subreddit_daily_cap')} /></Field>
          </div>
          <Field label={`Minimum fit: ${f.min_score}`} hint="Higher means fewer, better drafts.">
            <input type="range" min={30} max={95} step={5} value={f.min_score} onChange={num('min_score')} className="w-full accent-slate-900" />
          </Field>
        </Panel>
        <Panel className="space-y-2">
          <h3 className="text-[15px] font-semibold text-slate-900">Accounts for this project</h3>
          <p className="text-[13px] text-slate-500">None chosen means any account.</p>
          {!d.accounts.length && <p className="text-[13px] text-slate-500">No accounts yet. See Settings &amp; accounts.</p>}
          {d.accounts.map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="accent-slate-900" checked={f.account_ids.includes(a.id)}
                onChange={(e) => setF({ ...f, account_ids: e.target.checked ? [...f.account_ids, a.id] : f.account_ids.filter((x) => x !== a.id) })} />
              u/{a.username}
            </label>
          ))}
        </Panel>
        <div className="flex items-center gap-2">
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>Save changes</Button>
          <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={remove}>Delete project</Button>
        </div>
      </div>
    </div>
  );
}

// ---- accounts (shared by every project) ----

interface RedditSettings { model: string | null; max_attempts: number; default_model: string | null; models: { id: string; label: string; free: boolean }[] }

/** Model and retries for the Reddit section. */
function ModelAndTries({ aiReady, aiHref }: { aiReady: boolean; aiHref: string }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const q = useQuery({ queryKey: ['reddit-settings'], queryFn: () => api.get('/api/reddit/settings').then((r) => r.data as RedditSettings) });
  const save = useMutation({
    mutationFn: (body: { model?: string | null; max_attempts?: number }) => api.put('/api/reddit/settings', body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['reddit-settings'] }); toast('Saved'); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const s = q.data;
  if (!s) return null;
  const defaultLabel = s.models.find((m) => m.id === s.default_model)?.label ?? s.default_model ?? 'the workspace default';
  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-2">
      <Panel className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-slate-900">Model</h3>
          {!aiReady && <Link to={aiHref} className="text-[12.5px] font-medium text-brand-700 underline">Connect AI</Link>}
        </div>
        <p className="text-[13px] text-slate-500">Judges posts, picks who to answer and writes the replies, for every Reddit reply project.</p>
        <Select aria-label="Model" value={s.model ?? ''} onChange={(e) => save.mutate({ model: e.target.value || null })}>
          <option value="">Workspace default: {defaultLabel}</option>
          {s.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </Select>
      </Panel>
      <Panel className="space-y-2">
        <h3 className="text-[15px] font-semibold text-slate-900">When a scan finds nothing to review</h3>
        <p className="text-[13px] text-slate-500">Kinetic keeps looking, like a person would: new search wording and more subreddits each time.</p>
        <label className="flex items-center gap-2 text-[14px] text-slate-700">
          Try up to
          <Select aria-label="Tries" className="w-20" value={s.max_attempts} onChange={(e) => save.mutate({ max_attempts: Number(e.target.value) })}>
            {[1, 2, 3, 5, 7, 10].map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
          {s.max_attempts === 1 ? 'time (no retries)' : 'times per scan'}
        </label>
      </Panel>
    </div>
  );
}

function SettingsPage({ d, aiHref, onAdd, onSetup }: { d: Overview; aiHref: string; onAdd: () => void; onSetup: () => void }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const patch = useMutation({
    mutationFn: ({ id, ...body }: { id: number; daily_cap?: number; active?: boolean }) => api.patch(`/api/reddit/accounts/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reddit'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const check = useMutation({
    mutationFn: () => api.post('/api/reddit/accounts/check'),
    onSuccess: (r) => { toast(r.data.checking ? `Checking ${r.data.checking} browser${r.data.checking === 1 ? '' : 's'}…` : 'No browser is online to check.'); setTimeout(() => qc.invalidateQueries({ queryKey: ['reddit'] }), 8000); },
  });
  const projectsOf = (accountId: number) => d.projects.filter((p) => p.account_ids.includes(accountId)).map((p) => p.name);
  const noLogin = d.devices.filter((x) => !x.reddit_user);
  return (
    <>
      <PageHeader title="Settings & accounts" badge={<CompanionBadge d={d} onSetup={onSetup} />} subtitle="Shared by every Reddit reply project." />
      <ModelAndTries aiReady={d.ai_ready} aiHref={aiHref} />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-slate-900">Reddit accounts</h2>
          <p className="text-[13px] text-slate-500">One Chrome profile per Reddit account, like one mailbox per sender email.</p>
        </div>
        <span className="flex gap-2">
          <Button icon={<RefreshCw className="size-4" />} loading={check.isPending} onClick={() => check.mutate()}>Check logins</Button>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={onAdd}>Add account</Button>
        </span>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-2">
          {!d.accounts.length && (
            <Panel>
              <EmptyState icon={<Users className="size-5" />} title="No Reddit accounts yet"
                description={d.browsers.paired ? 'Log in to Reddit in a paired Chrome profile. Kinetic notices within a minute.' : 'Set up the Companion in a Chrome profile that is logged in to Reddit.'}
                action={<Button variant="primary" onClick={d.browsers.paired ? onAdd : onSetup}>{d.browsers.paired ? 'Add account' : 'Set up the Companion'}</Button>} />
            </Panel>
          )}
          {d.accounts.map((a) => {
            const dev = d.devices.find((x) => x.id === a.device?.id);
            const used = projectsOf(a.id);
            return (
              <div key={a.id} className="rounded-2xl bg-slate-50 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <a href={`https://www.reddit.com/user/${a.username}/`} target="_blank" rel="noreferrer" className="font-semibold text-slate-900 hover:underline">u/{a.username}</a>
                  <span className="flex items-center gap-1.5 text-slate-500">
                    <span className={cx('size-2 rounded-full', dev?.needs_you ? 'bg-amber-500' : a.device?.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                    {a.device ? a.device.name : 'No browser'}{dev?.needs_you ? ' · needs you' : a.device?.online ? '' : ' · offline'}
                  </span>
                  <span className="text-slate-500">{a.posted} posted</span>
                  <span className="ml-auto flex items-center gap-3">
                    <label className="flex items-center gap-2 text-slate-500">Replies a day
                      <Input type="number" min={0} max={50} className="h-8 w-16" defaultValue={a.daily_cap} onBlur={(e) => Number(e.target.value) !== a.daily_cap && patch.mutate({ id: a.id, daily_cap: Number(e.target.value) })} />
                    </label>
                    <Toggle checked={a.active} onChange={(v) => patch.mutate({ id: a.id, active: v })} label="On" />
                  </span>
                </div>
                <div className="mt-1.5 text-[12.5px] text-slate-500">{used.length ? `Posts for ${used.join(', ')}` : 'Posts for any project'}</div>
              </div>
            );
          })}
          {noLogin.length > 0 && (
            <>
              <div className="px-1 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-[.06em] text-slate-400">Browsers without a Reddit login</div>
              {noLogin.map((x) => (
                <div key={x.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-slate-50 px-4 py-2.5 text-[13px] text-slate-600">
                  <span className={cx('size-2 rounded-full', x.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                  <span className="font-medium text-slate-800">{x.name}</span>
                  <span>{!x.online ? 'Offline' : x.checked ? 'Not logged in to Reddit. Log in there, then click Check logins.' : 'Checking the Reddit login…'}</span>
                </div>
              ))}
            </>
          )}
        </div>
        <Panel className="space-y-2 text-[13px] text-slate-600">
          <h3 className="text-[15px] font-semibold text-slate-900">How accounts work</h3>
          <ul className="list-disc space-y-1 pl-4">
            <li>Each Reddit account has its own Chrome profile with the Companion paired and Reddit logged in. Kinetic learns the username by itself.</li>
            <li>Any online profile can read Reddit for scans. Replies are filled only in the profile of the account that posts them — you always click Comment by hand.</li>
            <li>Choose which accounts post for a project in its Offer &amp; style tab. Each account has its own daily limit.</li>
            <li>Two of your accounts never reply in the same thread.</li>
            <li>Use established accounts with a real history. Many subreddits hide comments from new or low-karma accounts.</li>
          </ul>
          <Button className="mt-2" onClick={onAdd}>Show me how to add one</Button>
        </Panel>
      </div>
    </>
  );
}

// ---- new project ----

function NewProject({ d, onClose, onCreated }: { d: Overview; onClose: () => void; onCreated: (id: number) => void }) {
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
    mutationFn: () => api.post('/api/reddit/projects', {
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
    <Modal open onClose={onClose} size="lg" title="New Reddit reply project" description="Describe what you offer, or load a Knowledge document. Preview your offer and terms before enabling the first scan."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim() || !offers.trim()} loading={create.isPending} onClick={() => create.mutate()}>
            {autoScan ? 'Create & enable automatic scans' : 'Create project'}
          </Button>
        </>
      }>
      <div className="space-y-4">
        <Field label="Project name">
          <Input autoFocus value={name} placeholder="e.g. Brand & web design studio" onChange={(e) => setName(e.target.value)} />
        </Field>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium text-slate-700">What you offer <span className="text-red-500">*</span></span>
            {exampleOffers && (
              <Button size="sm" variant="ghost" onClick={() => {
                setOffers(exampleOffers);
                if (!keywordsText.trim() && exampleKeywords.length) setKeywordsText(exampleKeywords.join(', '));
              }}>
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
          <span className="block text-xs text-slate-500">Required. Plain words describing what you do — Kinetic never fills in sample agency text automatically.</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Signals &amp; search terms (optional)" hint="Comma-separated phrases people use when they need you.">
            <Input value={keywordsText} placeholder="e.g. website redesign, brand studio, hire designer" onChange={(e) => setKeywordsText(e.target.value)} />
          </Field>
          <Field label="Starting subreddits (optional)" hint="Comma-separated names. Leave blank for AI suggestions.">
            <Input value={subredditsText} placeholder="e.g. startups, web_design" onChange={(e) => setSubredditsText(e.target.value)} />
          </Field>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-[13px] space-y-2">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">Preview before first scan</div>
          <div>
            <span className="font-medium text-slate-900">Offer: </span>
            {offers.trim()
              ? <span className="text-slate-700">{offers.trim()}</span>
              : <span className="text-slate-400">Write what you offer above (or pick a Knowledge document) to continue.</span>}
          </div>
          <div>
            <span className="font-medium text-slate-900">Signals / search terms: </span>
            {parsedKeywords.length
              ? <span className="text-slate-700">{parsedKeywords.join(', ')}</span>
              : <span className="text-slate-500">None entered — Kinetic will derive search queries from your offer once AI is set up.</span>}
          </div>
          <div>
            <span className="font-medium text-slate-900">Subreddits: </span>
            {parsedSubreddits.length
              ? <span className="text-slate-700">{parsedSubreddits.map((s) => `r/${s}`).join(', ')}</span>
              : <span className="text-slate-500">None entered — AI discovery will suggest subreddits once AI is set up.</span>}
          </div>
          <div className="border-t border-slate-200/80 pt-2">
            <Toggle
              checked={autoScan}
              onChange={setAutoScan}
              label="Enable automatic scans right away"
              description={autoScan
                ? (prereqsReady ? 'Discovery and the first scan will run automatically.' : 'Will start automatically once AI and a paired browser are connected.')
                : 'Recommended: review your project page and click Scan now when ready.'}
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
