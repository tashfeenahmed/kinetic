import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, type Paginated } from '../../lib/api.ts';
import type { Tone } from '../../components/ui.tsx';

// ---- types (mirror server/src/reddit/routes.ts & store.ts) ----

export type ProjectReadinessState =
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

export interface ProjectScanSummary {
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

export interface ProjectReadiness {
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

export interface SubredditRow {
  subreddit: string;
  enabled: boolean;
  rules: string;
  promo_policy: string;
  muted_reason: string | null;
  last_scanned_at: string | null;
  source: string;
  added_at: string | null;
  stats: { seen: number; drafted: number; posted: number; rejected: number };
}

export interface Project {
  id: number;
  name: string;
  offers: string;
  keywords: string[];
  style: string;
  lookback_days: number;
  scan_every_hours: number;
  auto_scan: boolean;
  min_score: number;
  daily_draft_cap: number;
  per_subreddit_daily_cap: number;
  active: boolean;
  last_scan_at: string | null;
  subreddits: SubredditRow[];
  account_ids: number[];
  counts: Record<string, number>;
  balance: { posted: number; mentions: number };
  search_queries: string[];
  discovered_at: string | null;
  last_scan?: ProjectScanSummary | null;
  readiness?: ProjectReadiness;
}

export interface Account {
  id: number;
  username: string;
  daily_cap: number;
  active: boolean;
  notes: string;
  last_seen_at: string | null;
  posted: number;
  device: { id: number; name: string; online: boolean } | null;
}

export interface DeviceRow {
  id: number;
  name: string;
  online: boolean;
  last_seen_at: string | null;
  reddit_user: string | null;
  checked: boolean;
  needs_you: { message: string; since: string } | null;
  reddit_paused_until: string | null;
}

export interface Overview {
  projects: Project[];
  accounts: Account[];
  browsers: { paired: number; online: { id: number; name: string; reddit_user: string | null }[] };
  devices: DeviceRow[];
  scan: {
    id: number;
    status: string;
    subreddits: string[];
    posts_seen: number;
    posts_new: number;
    error: string | null;
    started_at: string;
    finished_at: string | null;
  } | null;
  ai_ready: boolean;
  reject_reasons: Record<string, string>;
  defaults: { offers: string; style: string; keywords: string[] };
  examples?: { offers: string; keywords: string[] };
}

export interface Opp {
  id: number;
  status: string;
  score: number | null;
  intent: string | null;
  reason: string | null;
  skip_reason: string | null;
  reject_reason: string | null;
  reject_note: string | null;
  error: string | null;
  draft: string | null;
  angle: string | null;
  offer_fit: string | null;
  mentions_us: boolean;
  reply_to: string;
  reply_to_author: string;
  reply_to_permalink: string;
  reply_to_text: string | null;
  account: { id: number; username: string } | null;
  fill: { status: string; error: string | null } | null;
  posted_url: string | null;
  decided_at: string | null;
  posted_at: string | null;
  post: {
    subreddit: string;
    title: string;
    body: string;
    author: string;
    permalink: string;
    posted_at: string | null;
    comments: number;
    score: number;
  };
}

export interface KnowledgeDocRow {
  id: number;
  title: string;
  folder_path?: string | null;
  excerpt?: string;
  chars?: number;
}

export interface ActivityData {
  now: { browser: string; doing: string; since: string }[];
  queued: number;
  waiting: string[];
  events: { kind: string; message: string; at: string }[];
}

export interface RedditSettings {
  model: string | null;
  max_attempts: number;
  default_model: string | null;
  models: { id: string; label: string; free: boolean }[];
}

export interface ReadinessAction {
  label: string;
  to?: string;
  onClick?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost';
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
}

export interface ReadinessView {
  state: ProjectReadinessState;
  label: string;
  tone: Tone;
  summary: string;
  lastRun: string;
  primary: ReadinessAction;
  secondary?: ReadinessAction;
  isComplete: boolean;
}

// ---- constants & helpers ----

export const POLICIES: Record<string, string> = {
  unknown: 'Rules not checked',
  no_links: 'No links',
  links_ok: 'Links allowed',
  no_promotion: 'No promotion',
};

export const PROJECT_TABS = ['review', 'accepted', 'posted', 'history', 'subreddits', 'setup'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const SOURCES: Record<string, { label: string; tone: 'blue' | 'green' | 'gray' }> = {
  found: { label: 'Found by Kinetic', tone: 'green' },
  suggested: { label: 'Suggested by Kinetic', tone: 'blue' },
  you: { label: 'Added by you', tone: 'gray' },
};

const BLOCKED_STATES = new Set<ProjectReadinessState>([
  'missing_ai_and_browser',
  'missing_ai',
  'missing_browser',
  'browser_offline',
  'missing_offer',
]);

export function isBlockedState(state: ProjectReadinessState): boolean {
  return BLOCKED_STATES.has(state);
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)} days ago`;
}

export function compactAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
}

export function integrationsAiHref(pathname: string, search = ''): string {
  return `/integrations?returnTo=${encodeURIComponent(`${pathname}${search}`)}#ai`;
}

export function cleanSubredditList(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[\s,]+/)
        .map((x) =>
          x
            .trim()
            .replace(/^https?:\/\/[^/]*reddit\.com/i, '')
            .replace(/^\/?r\//i, '')
            .replace(/[/?#].*$/, ''),
        )
        .filter(Boolean),
    ),
  ];
}

export function deriveReadiness(d: Overview, project: Project): ProjectReadiness {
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
  const canScan =
    project.active &&
    d.ai_ready &&
    onlineBrowsers > 0 &&
    (hasOffer || hasTargets) &&
    lastScan?.phase !== 'running' &&
    lastScan?.phase !== 'queued' &&
    !workspaceBusy;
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

// ---- queries ----

export function useOverview() {
  return useQuery({
    queryKey: ['reddit'],
    queryFn: () => api.get('/api/reddit/overview').then((r) => r.data as Overview),
    refetchInterval: (q) => (q.state.data?.scan?.status === 'running' || q.state.data?.devices.some((x) => x.needs_you) ? 4000 : 15000),
  });
}

export function useOpps(projectId: number, statuses: string, page = 1) {
  return useQuery({
    queryKey: ['reddit-opps', projectId, statuses, page],
    queryFn: () => api.get(`/api/reddit/projects/${projectId}/opportunities`, { status: statuses, page, per_page: 20 }) as Promise<Paginated<Opp>>,
    refetchInterval: 15000,
  });
}

export function useKnowledgeDocs(enabled = true) {
  return useQuery({
    queryKey: ['knowledge-docs'],
    queryFn: () => api.get('/api/knowledge/docs').then((r) => r.data as KnowledgeDocRow[]),
    enabled,
    staleTime: 30_000,
  });
}
