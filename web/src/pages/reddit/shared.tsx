import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Monitor, Play, RefreshCw, Sparkles, Square } from 'lucide-react';
import { Button, cx } from '../../components/ui.tsx';
import {
  ago,
  type Overview,
  type Project,
  type ProjectReadiness,
  type ReadinessAction,
  type ReadinessView,
} from './types.ts';

export function buildReadinessView(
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
  const pairBrowser: ReadinessAction = {
    label: r.paired_browsers ? 'Check browser' : 'Set up Companion',
    onClick: opts.onSetup,
    variant: 'primary',
    icon: <Monitor className="size-3.5" />,
  };
  const scanNow: ReadinessAction = {
    label: 'Scan now',
    onClick: opts.onScan,
    variant: 'primary',
    icon: <RefreshCw className="size-3.5" />,
    loading: opts.scanning,
    disabled: !r.can_scan,
  };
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
        summary:
          r.online_browsers === 0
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
        summary:
          r.paired_browsers === 0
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

const SUB_TONES = [
  'bg-rose-100 text-rose-700',
  'bg-indigo-100 text-indigo-700',
  'bg-emerald-100 text-emerald-700',
  'bg-amber-100 text-amber-800',
  'bg-violet-100 text-violet-700',
] as const;

export function SubredditBadge({ name, className }: { name: string; className?: string }) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  const tone = SUB_TONES[hash % SUB_TONES.length];
  return (
    <span
      aria-hidden="true"
      className={cx('inline-flex size-6 shrink-0 items-center justify-center rounded-[8px] text-[11px] font-bold tracking-tight', tone, className)}
    >
      r/
    </span>
  );
}

/** Borderless white outer card sitting on the pale #f2f3f5 canvas. */
export function SurfaceCard({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cx('rounded-[23px] bg-white p-5 sm:p-6', className)}>{children}</section>;
}

/** Quiet gray inset panel nested inside a white SurfaceCard. */
export function InnerPanel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-[16px] bg-[#f2f3f5] p-4', className)}>{children}</div>;
}

export function ActionButton({ action, size = 'sm' }: { action: ReadinessAction; size?: 'sm' | 'md' }) {
  if (action.to) {
    return (
      <Link to={action.to}>
        <Button size={size} variant={action.variant ?? 'primary'} icon={action.icon}>
          {action.label}
        </Button>
      </Link>
    );
  }
  return (
    <Button
      size={size}
      variant={action.variant ?? 'primary'}
      icon={action.icon}
      loading={action.loading}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}
