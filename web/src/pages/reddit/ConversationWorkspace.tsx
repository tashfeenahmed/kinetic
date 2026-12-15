import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Hourglass,
  Loader2,
  MessageSquare,
  MessagesSquare,
  MousePointerClick,
  Radar,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Alert, Badge, Button, EmptyState, Input, Loading, Pagination, Select, Textarea, cx, useUi } from '../../components/ui.tsx';
import { useAuth } from '../../lib/auth.tsx';
import { ActionButton, SubredditBadge, SurfaceCard } from './shared.tsx';
import {
  ago,
  compactAgo,
  useOpps,
  type Opp,
  type Overview,
  type Project,
  type ProjectReadiness,
  type ReadinessView,
} from './types.ts';

type WorkspaceMode = 'review' | 'accepted' | 'posted' | 'history';
type HistoryBucket = 'not_relevant' | 'rejected' | 'skipped' | 'failed';

const HISTORY_BUCKETS: { id: HistoryBucket; label: string }[] = [
  { id: 'not_relevant', label: 'Not a fit' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'skipped', label: 'Skipped' },
  { id: 'failed', label: 'Failed' },
];

export function ConversationWorkspace({
  mode,
  project,
  d,
  readiness,
  view,
  onSeePassed,
  onOpenSources,
}: {
  mode: WorkspaceMode;
  project: Project;
  d: Overview;
  readiness: ProjectReadiness;
  view: ReadinessView;
  onSeePassed?: () => void;
  onOpenSources?: () => void;
}) {
  const [historyBucket, setHistoryBucket] = useState<HistoryBucket>(() =>
    (project.counts.rejected ?? 0) > 0 ? 'rejected' : 'not_relevant',
  );
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  // Reset pagination and mobile detail when switching projects or workspace tabs.
  useEffect(() => {
    setPage(1);
    setSelectedId(null);
    setMobileShowDetail(false);
    if (mode === 'history') {
      setHistoryBucket((project.counts.rejected ?? 0) > 0 ? 'rejected' : 'not_relevant');
    }
  }, [project.id, mode]);

  const statuses = mode === 'review' ? 'new' : mode === 'accepted' ? 'accepted' : mode === 'posted' ? 'posted' : historyBucket;
  const q = useOpps(project.id, statuses, page);
  const items = q.data?.data ?? [];
  const total = q.data?.meta?.total ?? items.length;

  // Keep a valid selected conversation whenever the list updates.
  const selected = items.find((o) => o.id === selectedId) ?? items[0] ?? null;
  useEffect(() => {
    if (!items.length) {
      if (selectedId !== null) setSelectedId(null);
      if (mobileShowDetail) setMobileShowDetail(false);
      return;
    }
    if (!items.some((o) => o.id === selectedId)) {
      setSelectedId(items[0]!.id);
    }
  }, [items, selectedId, mobileShowDetail]);

  const historyFilterBar = mode === 'history' && (
    <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Filter skipped and rejected posts">
      {HISTORY_BUCKETS.map((b) => {
        const active = historyBucket === b.id;
        return (
          <button
            key={b.id}
            type="button"
            aria-pressed={active}
            onClick={() => {
              setHistoryBucket(b.id);
              setPage(1);
              setSelectedId(null);
              setMobileShowDetail(false);
            }}
            className={cx(
              'inline-flex min-h-[36px] items-center gap-1.5 rounded-[13px] px-3.5 py-1.5 text-[13px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
              active ? 'bg-[#354fe7] text-white' : 'bg-white text-slate-700 hover:bg-slate-100',
            )}
          >
            <span>{b.label}</span>
            <span className={cx('rounded-full px-1.5 py-0.5 text-[11px]', active ? 'bg-white/20 text-white' : 'bg-[#f2f3f5] text-slate-600')}>
              {project.counts[b.id] ?? 0}
            </span>
          </button>
        );
      })}
    </div>
  );

  if (q.isLoading) {
    return (
      <div>
        {historyFilterBar}
        <SurfaceCard>
          <Loading label="Loading conversations…" />
        </SurfaceCard>
      </div>
    );
  }

  if (q.isError) {
    return (
      <div>
        {historyFilterBar}
        <SurfaceCard>
          <Alert
            tone="red"
            title="Could not load conversations"
            action={
              <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>
                Try again
              </Button>
            }
          >
            {errorMessage(q.error)}
          </Alert>
        </SurfaceCard>
      </div>
    );
  }

  if (!items.length || !selected) {
    return (
      <div>
        {historyFilterBar}
        <EmptyQueue
          mode={mode}
          project={project}
          readiness={readiness}
          view={view}
          onSeePassed={onSeePassed}
          onOpenSources={onOpenSources}
        />
      </div>
    );
  }

  const pickItem = (id: number) => {
    setSelectedId(id);
    setMobileShowDetail(true);
  };

  return (
    <div>
      {historyFilterBar}
      <section className="rounded-[23px] bg-white p-3 sm:p-4" aria-label="Conversations">
        <div className="grid gap-3 lg:grid-cols-[minmax(280px,350px)_minmax(0,1fr)] lg:gap-4">
          {/* Left column: selectable conversation list */}
          <div className={cx('flex min-w-0 flex-col', mobileShowDetail ? 'hidden lg:flex' : 'flex')}>
            <div className="flex items-center justify-between px-3 pb-2.5 pt-1 text-[12.5px] font-medium text-slate-500">
              <span>Newest first</span>
              <span>
                {total.toLocaleString()} conversation{total === 1 ? '' : 's'}
              </span>
            </div>
            <div
              className="space-y-1.5 lg:max-h-[calc(100vh-300px)] lg:min-h-[420px] lg:overflow-y-auto lg:pr-1 scroll-thin"
              role="listbox"
              aria-label="Conversation list"
            >
              {items.map((o) => {
                const active = o.id === selected.id;
                const timeLabel = compactAgo(mode === 'posted' ? o.posted_at ?? o.post.posted_at : o.post.posted_at);
                return (
                  <button
                    key={o.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => pickItem(o.id)}
                    className={cx(
                      'w-full rounded-[16px] p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
                      active ? 'bg-[#e9ecfd]' : 'bg-transparent hover:bg-[#f2f3f5]',
                    )}
                  >
                    <div className="flex items-center gap-2 text-[12.5px] text-slate-600">
                      <SubredditBadge name={o.post.subreddit} />
                      <span className="truncate font-medium text-slate-700">r/{o.post.subreddit}</span>
                      {timeLabel && <span className="ml-auto shrink-0 text-[12px] text-slate-500">{timeLabel}</span>}
                    </div>
                    <div className="mt-1.5 line-clamp-2 text-[14px] font-semibold leading-snug text-slate-950">
                      {o.post.title}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <ArrowUp className="size-3" />
                        {o.post.score}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MessageSquare className="size-3" />
                        {o.post.comments} comment{o.post.comments === 1 ? '' : 's'}
                      </span>
                      {o.score != null && mode !== 'posted' && (
                        <span className={cx('ml-auto font-medium', o.score >= 80 ? 'text-emerald-700' : 'text-slate-500')}>
                          Fit {o.score}
                        </span>
                      )}
                      {mode === 'posted' && o.account && (
                        <span className="ml-auto truncate text-slate-500">u/{o.account.username}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right column: single selected post + editable reply */}
          <div className={cx('min-w-0', mobileShowDetail ? 'block' : 'hidden lg:block')}>
            <ConversationDetail
              key={selected.id}
              o={selected}
              mode={mode}
              historyBucket={historyBucket}
              project={project}
              d={d}
              onBack={() => setMobileShowDetail(false)}
            />
          </div>
        </div>

        {q.data?.meta && q.data.meta.last_page > 1 && (
          <div className="mt-3">
            <Pagination
              meta={q.data.meta}
              onPage={(p) => {
                setPage(p);
                setSelectedId(null);
                setMobileShowDetail(false);
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}

function EmptyQueue({
  mode,
  project,
  readiness,
  view,
  onSeePassed,
  onOpenSources,
}: {
  mode: WorkspaceMode;
  project: Project;
  readiness: ProjectReadiness;
  view: ReadinessView;
  onSeePassed?: () => void;
  onOpenSources?: () => void;
}) {
  if (mode === 'accepted') {
    return (
      <SurfaceCard>
        <EmptyState
          icon={<MessagesSquare className="size-5" />}
          title="No replies waiting to post"
          description="Accepted replies wait here until you open Reddit and post them by hand."
        />
      </SurfaceCard>
    );
  }
  if (mode === 'posted') {
    return (
      <SurfaceCard>
        <EmptyState
          icon={<MessagesSquare className="size-5" />}
          title="Nothing posted yet"
          description="Replies you post manually appear here, with a link to your comment."
        />
      </SurfaceCard>
    );
  }
  if (mode === 'history') {
    return (
      <SurfaceCard>
        <EmptyState
          icon={<MessagesSquare className="size-5" />}
          title="Nothing here"
          description="Choose another filter or review your sources."
          action={
            onOpenSources ? (
              <Button icon={<Radar className="size-4" />} onClick={onOpenSources}>
                Sources
              </Button>
            ) : undefined
          }
        />
      </SurfaceCard>
    );
  }

  // Review tab empty states — preserve "All clear" strictly for completed scans.
  const passed = (project.counts.not_relevant ?? 0) + (project.counts.skipped ?? 0);
  if (view.isComplete) {
    return (
      <SurfaceCard>
        {onSeePassed && passed > 0 ? (
          <EmptyState
            icon={<MessagesSquare className="size-5" />}
            title="Nothing worth a reply yet"
            description={`Kinetic read ${passed} post${passed === 1 ? '' : 's'} and none looked like someone who needs you. Look through them: if one should get a reply, click "Draft anyway" and Kinetic learns from it.`}
            action={
              <Button variant="primary" onClick={onSeePassed}>
                See what it passed on
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<CheckCircle2 className="size-5 text-emerald-600" />}
            title="All clear"
            description={`Last scan completed ${view.lastRun} with no new posts needing a reply.`}
            action={<ActionButton action={view.primary} />}
          />
        )}
      </SurfaceCard>
    );
  }

  const icon =
    readiness.state === 'running' || readiness.state === 'processing' ? (
      <Loader2 className="size-5 animate-spin text-[#354fe7]" />
    ) : readiness.state === 'queued' ? (
      <Hourglass className="size-5 text-[#354fe7]" />
    ) : readiness.state === 'failed' ? (
      <AlertTriangle className="size-5 text-red-600" />
    ) : (
      <MessagesSquare className="size-5" />
    );

  return (
    <SurfaceCard>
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
    </SurfaceCard>
  );
}

function ConversationDetail({
  o,
  mode,
  historyBucket,
  project,
  d,
  onBack,
}: {
  o: Opp;
  mode: WorkspaceMode;
  historyBucket: HistoryBucket;
  project: Project;
  d: Overview;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const [draft, setDraft] = useState(o.draft ?? '');
  const [showPost, setShowPost] = useState(false);
  const [hint, setHint] = useState('');
  const [redrafting, setRedrafting] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [postedUrl, setPostedUrl] = useState('');

  useEffect(() => {
    setDraft(o.draft ?? '');
  }, [o.draft]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['reddit-opps', project.id] });
    qc.invalidateQueries({ queryKey: ['reddit'] });
  };

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api.post(`/api/reddit/opportunities/${o.id}/${path}`, body ?? {}),
    onSuccess: (r, v) => {
      refresh();
      if (v.path === 'fill') {
        // Wake the Companion in this browser now instead of waiting for its next poll.
        window.postMessage({ kineticCompanion: 'wake' }, window.location.origin);
        const here = !!document.documentElement.dataset.kineticCompanion;
        toast(
          !r.data.browser_online
            ? `Queued for ${r.data.browser}. It opens when that browser is online.`
            : here
              ? `Opening the thread in ${r.data.browser}. Check the reply, then click Comment.`
              : `Opening in ${r.data.browser} within 30 seconds. Check the reply there, then click Comment.`,
        );
      }
      if (v.path === 'redraft') {
        setRedrafting(false);
        setHint('');
      }
      if (v.path === 'reopen') {
        toast('Moved back to review');
      }
      if (v.path === 'draft-anyway') {
        toast('Writing a reply. It shows up under Review in a minute, and Kinetic learns that posts like this are wanted.');
      }
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const save = useMutation({
    mutationFn: (body: { draft?: string; account_id?: number | null }) =>
      api.patch(`/api/reddit/opportunities/${o.id}`, body),
    onSuccess: refresh,
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const saveDraft = () => {
    if (draft.trim() && draft !== o.draft) save.mutate({ draft });
  };

  const copyOpen = async () => {
    saveDraft();
    await navigator.clipboard.writeText(draft).catch(() => {});
    window.open(o.reply_to_permalink, '_blank', 'noopener');
    toast('Reply copied. Paste it on Reddit.');
  };

  const copyOnly = async () => {
    await navigator.clipboard.writeText(draft).catch(() => {});
    toast('Reply copied to clipboard.');
  };

  const accounts = d.accounts.filter((a) => a.active && (!project.account_ids.length || project.account_ids.includes(a.id)));
  const isReview = mode === 'review';
  const isToPost = mode === 'accepted';
  const isPosted = mode === 'posted';
  const isHistory = mode === 'history';
  const canWrite = useAuth().me?.role !== 'viewer';
  const editable = canWrite && (isReview || isToPost);
  const busy = act.isPending;
  const fill = o.fill;
  const replyHeading = isPosted
    ? 'Posted reply'
    : isToPost
      ? 'Approved reply'
      : isHistory
        ? 'Draft'
        : 'Suggested reply';

  const historyReason =
    historyBucket === 'rejected'
      ? [o.reject_reason?.replace(/_/g, ' '), o.reject_note].filter(Boolean).join(': ')
      : historyBucket === 'failed'
        ? o.error
        : o.skip_reason ?? o.reason;

  return (
    <article className="rounded-[18px] bg-[#f4f5f7] p-4 sm:p-6">
      {/* Mobile back bar */}
      <div className="mb-3.5 lg:hidden">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-[13px] bg-white px-3.5 py-2 text-[13.5px] font-medium text-slate-900 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
        >
          <ArrowLeft className="size-4" />
          All conversations
        </button>
      </div>

      {/* Post meta row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-slate-500">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SubredditBadge name={o.post.subreddit} />
          <a
            href={`https://www.reddit.com/r/${o.post.subreddit}/`}
            target="_blank"
            rel="noreferrer"
            className="font-semibold text-slate-900 hover:text-[#354fe7] hover:underline"
          >
            r/{o.post.subreddit}
          </a>
          {o.post.author && <span className="text-slate-500">· u/{o.post.author}</span>}
        </div>
        <div className="flex items-center gap-2.5 text-[12.5px]">
          <span>{ago(isPosted ? o.posted_at ?? o.post.posted_at : o.post.posted_at)}</span>
          <a
            href={o.post.permalink}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-[#354fe7]"
            title="Open thread on Reddit"
          >
            Reddit <ExternalLink className="size-3.5" />
          </a>
        </div>
      </div>

      {/* Post title */}
      <h2 className="mt-3 text-[20px] font-bold leading-snug tracking-tight text-slate-950">
        <a href={o.post.permalink} target="_blank" rel="noreferrer" className="hover:text-[#354fe7]">
          {o.post.title}
        </a>
      </h2>

      {/* Post body */}
      {o.post.body && (
        <div className="mt-2.5">
          <p className={cx('whitespace-pre-line text-[14.5px] leading-relaxed text-slate-700', !showPost && o.post.body.length > 420 && 'line-clamp-5')}>
            {o.post.body}
          </p>
          {o.post.body.length > 420 && (
            <button
              type="button"
              onClick={() => setShowPost((s) => !s)}
              className="mt-1.5 inline-flex items-center gap-1 text-[12.5px] font-medium text-slate-600 hover:text-slate-950"
            >
              {showPost ? (
                <>
                  Show less <ChevronUp className="size-3.5" />
                </>
              ) : (
                <>
                  Read full post <ChevronDown className="size-3.5" />
                </>
              )}
            </button>
          )}
        </div>
      )}

      {/* Post stats & fit badges */}
      <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <ArrowUp className="size-3.5" />
          {o.post.score} upvotes
        </span>
        <span className="inline-flex items-center gap-1.5">
          <MessageSquare className="size-3.5" />
          {o.post.comments} comment{o.post.comments === 1 ? '' : 's'}
        </span>
        {o.score != null && (
          <Badge tone={o.score >= 80 ? 'green' : o.score >= 65 ? 'blue' : 'gray'}>Fit {o.score}</Badge>
        )}
        {o.intent && o.intent !== 'other' && <Badge>{o.intent.replace(/_/g, ' ')}</Badge>}
        {isPosted && o.mentions_us && <Badge tone="purple">Offers your help</Badge>}
      </div>

      {/* AI rationale & offer fit */}
      {(o.reason || o.offer_fit) && (
        <div className="mt-3.5 space-y-2">
          {o.reason && (
            <p className="flex items-start gap-2 text-[13px] leading-relaxed text-slate-600">
              <Sparkles className="mt-0.5 size-3.5 shrink-0 text-[#354fe7]" />
              <span>{o.reason}</span>
            </p>
          )}
          {o.offer_fit && (
            <p className="rounded-[13px] bg-emerald-50 px-3.5 py-2.5 text-[13px] text-emerald-900">
              <b className="font-semibold">Where we fit:</b> {o.offer_fit}
            </p>
          )}
        </div>
      )}

      {/* History status note */}
      {isHistory && historyReason && (
        <div
          className={cx(
            'mt-3.5 rounded-[13px] px-3.5 py-2.5 text-[13px]',
            historyBucket === 'failed' ? 'bg-red-50 text-red-800' : 'bg-white text-slate-700',
          )}
        >
          <span className="font-semibold">
            {historyBucket === 'rejected'
              ? 'Rejected: '
              : historyBucket === 'failed'
                ? 'Error: '
                : 'Why it was skipped: '}
          </span>
          {historyReason}
        </div>
      )}

      {/* Reply card inside the gray post panel */}
      {(editable || isPosted || o.draft) && (
        <div className="mt-5 rounded-[18px] bg-white p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2">
              {isPosted ? (
                <CheckCircle2 className="size-4 text-emerald-600" />
              ) : (
                <Sparkles className="size-4 text-[#354fe7]" />
              )}
              <span className="text-[14px] font-semibold text-[#354fe7]">{replyHeading}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {editable && (
                <>
                  <label className="flex items-center gap-2 text-[12.5px] text-slate-500">
                    <span className="hidden sm:inline">Post as</span>
                    <Select
                      aria-label="Post as"
                      className="h-9 w-44 text-[13px]"
                      value={o.account?.id ?? ''}
                      onChange={(e) => save.mutate({ account_id: e.target.value ? Number(e.target.value) : null })}
                    >
                      <option value="">{accounts.length ? 'Choose account' : 'No accounts yet'}</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          u/{a.username}
                          {a.device?.online ? '' : ' (offline)'}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<RefreshCw className="size-3.5" />}
                    disabled={busy}
                    onClick={() => setRedrafting((v) => !v)}
                    title="Redraft with instructions"
                  >
                    Redraft
                  </Button>
                </>
              )}
              {isPosted && o.account && (
                <span className="text-[12.5px] font-medium text-slate-600">u/{o.account.username}</span>
              )}
            </div>
          </div>

          <div className="mb-2.5 text-[12.5px] text-slate-500">
            Reply to{' '}
            <a
              href={o.reply_to_permalink}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-slate-900 hover:text-[#354fe7] hover:underline"
            >
              u/{o.reply_to_author}
            </a>
            {o.reply_to === 'post' ? ' (the post)' : ' (their comment)'}
          </div>

          {o.reply_to_text && (
            <blockquote className="mb-3 rounded-[13px] bg-[#f4f5f7] px-3.5 py-2.5 text-[13px] leading-relaxed text-slate-600">
              {o.reply_to_text}
            </blockquote>
          )}

          {editable ? (
            <Textarea
              aria-label="Draft reply"
              rows={Math.min(12, Math.max(5, Math.ceil(draft.length / 80)))}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={saveDraft}
              className="rounded-[13px] border-transparent bg-[#f4f5f7] px-3.5 py-3 text-[14px] leading-relaxed text-slate-900 shadow-none focus:border-[#354fe7] focus:bg-white"
            />
          ) : (
            <div className="whitespace-pre-line rounded-[13px] bg-[#f4f5f7] px-3.5 py-3 text-[14px] leading-relaxed text-slate-800">
              {o.draft}
            </div>
          )}

          {(o.angle || editable || isPosted) && (
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-400">
              <span>{o.angle ? `Point: ${o.angle}` : ''}</span>
              <span>{o.mentions_us ? 'Offers your help' : 'Help only, no offer'}</span>
            </div>
          )}

          {fill && fill.status !== 'done' && fill.status !== 'cancelled' && (
            <p className="mt-2.5 rounded-[11px] bg-[#f4f5f7] px-3 py-2 text-[12.5px] text-slate-600">
              {fill.status === 'failed'
                ? `Open & fill failed: ${fill.error ?? 'unknown error'}`
                : 'Open & fill is waiting for the browser.'}
            </p>
          )}
          {o.error && !isHistory && (
            <p className="mt-2.5 rounded-[11px] bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{o.error}</p>
          )}

          {/* Inline redraft bar */}
          {redrafting && editable && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[14px] bg-[#f4f5f7] p-2.5">
              <Input
                autoFocus
                className="min-w-52 flex-1"
                placeholder="What to change, e.g. shorter, ask about their setup first"
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') act.mutate({ path: 'redraft', body: { hint } });
                }}
              />
              <Button size="sm" variant="primary" loading={busy} onClick={() => act.mutate({ path: 'redraft', body: { hint } })}>
                Write again
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRedrafting(false)}>
                Cancel
              </Button>
            </div>
          )}

          {/* Inline reject reasons */}
          {rejecting && editable && (
            <div className="mt-3 rounded-[14px] bg-[#f4f5f7] p-3">
              <div className="mb-2 text-[12px] font-medium text-slate-600">Why reject this post? Kinetic learns from your reason.</div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(d.reject_reasons).map(([k, label]) => (
                  <Button
                    key={k}
                    size="sm"
                    onClick={() => {
                      setRejecting(false);
                      act.mutate({ path: 'reject', body: { reason: k } });
                    }}
                  >
                    {label}
                  </Button>
                ))}
                <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {/* Optional posted comment URL for accepted items */}
          {editable && isToPost && (
            <div className="mt-4 flex flex-wrap items-center gap-2 rounded-[14px] bg-[#f4f5f7] p-2.5">
              <Input
                className="min-w-52 flex-1"
                placeholder="Link to your comment (optional)"
                value={postedUrl}
                onChange={(e) => setPostedUrl(e.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                icon={<Check className="size-3.5" />}
                disabled={busy}
                onClick={() => {
                  saveDraft();
                  act.mutate({ path: 'posted', body: postedUrl ? { url: postedUrl } : {} });
                }}
              >
                Mark posted
              </Button>
            </div>
          )}

          {/* Action footer */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12.5px] text-slate-500">
              {isPosted ? 'Posted manually.' : isHistory ? 'Archived conversation.' : editable ? 'You post manually.' : 'Read-only'}
            </span>

            {editable && isReview && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} disabled={busy} onClick={() => setRejecting((v) => !v)}>
                  Reject
                </Button>
                <Button size="sm" icon={<Copy className="size-3.5" />} disabled={!draft.trim()} onClick={() => void copyOpen()}>
                  Copy &amp; open
                </Button>
                <Button
                  size="sm"
                  icon={<Check className="size-3.5" />}
                  disabled={busy}
                  onClick={() => {
                    saveDraft();
                    act.mutate({ path: 'accept' });
                  }}
                >
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<MousePointerClick className="size-3.5" />}
                  disabled={busy || !draft.trim()}
                  onClick={() => {
                    saveDraft();
                    act.mutate({ path: 'fill' });
                  }}
                  title="Opens the thread in the account's browser and types the reply. You click Comment."
                >
                  Open &amp; fill
                </Button>
              </div>
            )}

            {editable && isToPost && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} disabled={busy} onClick={() => setRejecting((v) => !v)}>
                  Reject
                </Button>
                <Button size="sm" icon={<Copy className="size-3.5" />} disabled={!draft.trim()} onClick={() => void copyOpen()}>
                  Copy &amp; open
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon={<MousePointerClick className="size-3.5" />}
                  disabled={busy || !draft.trim()}
                  onClick={() => {
                    saveDraft();
                    act.mutate({ path: 'fill' });
                  }}
                  title="Opens the thread in the account's browser and types the reply. You click Comment."
                >
                  Open &amp; fill
                </Button>
              </div>
            )}

            {isPosted && (
              <div className="flex flex-wrap items-center gap-2">
                {o.draft && (
                  <Button size="sm" icon={<Copy className="size-3.5" />} onClick={() => void copyOnly()}>
                    Copy reply
                  </Button>
                )}
                {o.posted_url ? (
                  <a href={o.posted_url} target="_blank" rel="noreferrer">
                    <Button size="sm" variant="primary" icon={<ExternalLink className="size-3.5" />}>
                      Your comment
                    </Button>
                  </a>
                ) : (
                  <Badge tone="green">Posted</Badge>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* History actions */}
      {canWrite && isHistory && (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
          {historyBucket === 'rejected' && (
            <Button
              size="sm"
              variant="primary"
              icon={<RotateCcw className="size-3.5" />}
              loading={busy}
              onClick={() => act.mutate({ path: 'reopen' })}
            >
              Review again
            </Button>
          )}
          {(historyBucket === 'not_relevant' || historyBucket === 'skipped') && (
            <Button
              size="sm"
              variant="primary"
              icon={<Sparkles className="size-3.5" />}
              loading={busy}
              onClick={() => act.mutate({ path: 'draft-anyway' })}
            >
              Draft anyway
            </Button>
          )}
        </div>
      )}
    </article>
  );
}
