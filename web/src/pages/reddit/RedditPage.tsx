import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Loader2,
  MessagesSquare,
  Monitor,
  Pause,
  Play,
  Plus,
  Puzzle,
  Radar,
  RefreshCw,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Sparkles,
  Square,
  Table2,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Page } from '../../components/Layout.tsx';
import { CompanionGuide } from '../automations/CompanionGuide.tsx';
import { Alert, Badge, Button, Loading, Menu, Popover, Tabs, cx, useUi } from '../../components/ui.tsx';
import { ConversationWorkspace } from './ConversationWorkspace.tsx';
import { ActivityPanel, ContextualSetupCard, NewProjectModal, OfferStyleTab, StatusStrip, SubredditsTab } from './ProjectSetupViews.tsx';
import { CompanionBadge, NeedsYou, SettingsPage } from './SettingsView.tsx';
import { ActionButton, InnerPanel, SurfaceCard, buildReadinessView } from './shared.tsx';
import {
  PROJECT_TABS,
  ago,
  deriveReadiness,
  integrationsAiHref,
  isBlockedState,
  useOverview,
  type Overview,
  type Project,
  type ProjectReadiness,
  type ProjectTab,
  type ReadinessView,
} from './types.ts';

/**
 * Keeps the page as tall as the last tab briefly while the next one loads,
 * so switching tabs doesn't shrink the page and jump the scroll position.
 */
function TabBody({ tab, children }: { tab: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hold, setHold] = useState(0);
  const last = useRef(tab);
  if (last.current !== tab) {
    last.current = tab;
    const h = ref.current?.offsetHeight ?? 0;
    if (h !== hold) setHold(h);
  }
  useEffect(() => {
    const t = setTimeout(() => setHold(0), 1500);
    return () => clearTimeout(t);
  }, [tab]);
  return (
    <div ref={ref} style={hold ? { minHeight: hold } : undefined}>
      {children}
    </div>
  );
}

/**
 * Reddit reply projects: single project selector in the header (no second sidebar),
 * contextual setup when blocked, selectable conversation list + reply workspace when active,
 * and shared Reddit settings & accounts.
 * URLs: /reddit, /reddit/p/:projectId/:tab?, /reddit/accounts, /reddit/settings.
 */
export function RedditPage() {
  const isViewer = useAuth().me?.role === 'viewer';
  const ov = useOverview();
  const nav = useNavigate();
  const loc = useLocation();
  const params = useParams();
  const [creating, setCreating] = useState(false);
  const [guide, setGuide] = useState<null | 'setup' | 'account'>(null);

  const onAccounts = loc.pathname.startsWith('/reddit/accounts') || loc.pathname.startsWith('/reddit/settings');
  const d = ov.data;
  const project = d?.projects.find((p) => p.id === Number(params.projectId)) ?? null;
  const tab: ProjectTab = (PROJECT_TABS as readonly string[]).includes(params.tab ?? '') ? (params.tab as ProjectTab) : 'review';
  const aiHref = integrationsAiHref(loc.pathname, loc.search);

  // /reddit opens the last project (or the first one).
  useEffect(() => {
    if (!d || onAccounts || project) return;
    const last = Number(localStorage.getItem('reddit.project'));
    const target = d.projects.find((p) => p.id === last) ?? d.projects[0];
    if (target) nav(`/reddit/p/${target.id}`, { replace: true });
  }, [d, onAccounts, project, nav]);

  useEffect(() => {
    if (project) localStorage.setItem('reddit.project', String(project.id));
  }, [project?.id]);

  if (ov.isLoading) {
    return (
      <Page>
        <Loading label="Loading Reddit projects…" />
      </Page>
    );
  }

  if (ov.isError || !d) {
    return (
      <Page>
        <SurfaceCard>
          <Alert
            tone="red"
            title="Could not load Reddit projects"
            action={
              <Button size="sm" variant="secondary" onClick={() => void ov.refetch()}>
                Try again
              </Button>
            }
          >
            {errorMessage(ov.error)}
          </Alert>
        </SurfaceCard>
      </Page>
    );
  }

  const needsYou = d.devices.filter((x) => x.needs_you);

  return (
    <Page>
      {!isViewer && needsYou.map((x) => (
        <NeedsYou key={x.id} device={x} />
      ))}

      {onAccounts ? (
        <>
          <RedditHeader
            d={d}
            eyebrow="Reddit workspace"
            title="Settings & accounts"
            activeId={null}
            onAccounts
            onNew={() => setCreating(true)}
            right={!isViewer && (
              <>
                <CompanionBadge d={d} onSetup={() => setGuide('setup')} />
                <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                  New project
                </Button>
              </>
            )}
          />
          <fieldset disabled={isViewer}>
            <SettingsPage d={d} aiHref={aiHref} onAdd={() => setGuide('account')} onSetup={() => setGuide('setup')} />
          </fieldset>
        </>
      ) : project ? (
        <ProjectView
          d={d}
          project={project}
          tab={tab}
          aiHref={aiHref}
          onTab={(t) => nav(`/reddit/p/${project.id}/${t}`)}
          onSetup={() => setGuide('setup')}
          onNew={() => setCreating(true)}
        />
      ) : isViewer ? (
        <SurfaceCard>There are no Reddit projects yet. Ask an editor or admin to create one.</SurfaceCard>
      ) : (
        <NoProjectsView d={d} aiHref={aiHref} onNew={() => setCreating(true)} onSetup={() => setGuide('setup')} />
      )}

      <CompanionGuide open={!!guide} onClose={() => setGuide(null)} forReddit newProfile={guide === 'account'} />
      {creating && <NewProjectModal d={d} onClose={() => setCreating(false)} onCreated={(id) => nav(`/reddit/p/${id}`)} />}
    </Page>
  );
}

// ---- Unified header with single project selector ----

function RedditHeader({
  d,
  eyebrow,
  title,
  activeId,
  onAccounts,
  onNew,
  right,
}: {
  d: Overview;
  eyebrow: string;
  title: string;
  activeId: number | null;
  onAccounts: boolean;
  onNew: () => void;
  right?: ReactNode;
}) {
  const nav = useNavigate();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const attention = d.devices.some((x) => x.needs_you);
  const isViewer = useAuth().me?.role === 'viewer';

  return (
    <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <div className="mb-1 text-[13px] font-medium text-slate-500">{eyebrow}</div>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="group inline-flex max-w-full items-center gap-2 rounded-[13px] py-0.5 text-left transition-colors hover:text-[#354fe7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
        >
          <h1 className="truncate text-[26px] font-bold leading-tight tracking-tight text-slate-950 group-hover:text-[#354fe7] sm:text-[28px]">
            {title}
          </h1>
          <ChevronDown className={cx('size-5 shrink-0 text-slate-500 transition-transform', open && 'rotate-180')} />
        </button>

        <Popover
          anchor={triggerRef.current}
          open={open}
          onClose={() => setOpen(false)}
          align="left"
          className="w-80 max-w-[calc(100vw-24px)] rounded-[20px] bg-white p-2 shadow-xl ring-1 ring-black/5"
        >
          <div role="menu" aria-label="Switch Reddit project">
            <div className="px-3 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Reddit projects
            </div>
            {!d.projects.length ? (
              <div className="px-3 py-2 text-[13px] text-slate-500">No reply projects yet</div>
            ) : (
              <div className="max-h-64 space-y-0.5 overflow-y-auto scroll-thin">
                {d.projects.map((p) => {
                  const selected = !onAccounts && p.id === activeId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpen(false);
                        nav(`/reddit/p/${p.id}`);
                      }}
                      className={cx(
                        'flex min-h-[40px] w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left text-[13.5px] transition-colors',
                        selected ? 'bg-[#e9ecfd] font-semibold text-slate-950' : 'text-slate-700 hover:bg-[#f2f3f5]',
                      )}
                    >
                      <span className={cx('size-2 shrink-0 rounded-full', p.active ? 'bg-emerald-500' : 'bg-slate-300')} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      {!!p.counts.new && (
                        <span className="rounded-full bg-[#e6eafd] px-2 py-0.5 text-[11.5px] font-semibold text-[#354fe7]">
                          {p.counts.new}
                        </span>
                      )}
                      {selected && <Check className="size-4 shrink-0 text-[#354fe7]" />}
                    </button>
                  );
                })}
              </div>
            )}

            {!isViewer && <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onNew();
              }}
              className="mt-1 flex min-h-[40px] w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left text-[13.5px] font-semibold text-[#354fe7] hover:bg-[#f2f3f5]"
            >
              <Plus className="size-4 shrink-0" />
              <span>New reply project</span>
            </button>}

            <div className="my-2 border-t border-slate-100" />

            <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Shared
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                nav('/reddit/settings');
              }}
              className={cx(
                'flex min-h-[40px] w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left text-[13.5px] transition-colors',
                onAccounts ? 'bg-[#e9ecfd] font-semibold text-slate-950' : 'text-slate-700 hover:bg-[#f2f3f5]',
              )}
            >
              <SettingsIcon className="size-4 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1 truncate">Settings &amp; accounts</span>
              {attention ? (
                <AlertTriangle className="size-4 shrink-0 text-amber-600" />
              ) : (
                <span className="text-[12px] text-slate-400">{d.accounts.length}</span>
              )}
              {onAccounts && <Check className="size-4 shrink-0 text-[#354fe7]" />}
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                nav('/automations/catalogue');
              }}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-[12px] px-3 py-2 text-left text-[13.5px] text-slate-700 transition-colors hover:bg-[#f2f3f5]"
            >
              <Table2 className="size-4 shrink-0 text-slate-500" />
              <span className="min-w-0 flex-1 truncate">Reddit exports</span>
              <ArrowRight className="size-3.5 shrink-0 text-slate-400" />
            </button>
          </div>
        </Popover>
      </div>

      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </header>
  );
}

// ---- Active project view ----

function HeaderScanMeta({ readiness, view }: { readiness: ProjectReadiness; view: ReadinessView }) {
  if (readiness.state === 'complete' && readiness.last_completed_at) {
    return (
      <span className="hidden items-center gap-2 pr-1 text-[13px] font-medium text-slate-600 md:inline-flex">
        <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
        Scanned {ago(readiness.last_completed_at)}
      </span>
    );
  }
  if (readiness.state === 'running' || readiness.state === 'processing') {
    return (
      <span className="hidden items-center gap-1.5 pr-1 text-[13px] font-medium text-[#354fe7] md:inline-flex">
        <Loader2 className="size-3.5 animate-spin" />
        {view.label}
      </span>
    );
  }
  if (readiness.state === 'queued' || readiness.state === 'workspace_busy') {
    return (
      <span className="hidden items-center gap-2 pr-1 text-[13px] font-medium text-slate-600 md:inline-flex">
        <span className="size-2 rounded-full bg-[#354fe7]" aria-hidden />
        {view.label}
      </span>
    );
  }
  if (readiness.state === 'failed') {
    return (
      <span className="hidden items-center gap-2 pr-1 text-[13px] font-medium text-red-600 md:inline-flex">
        <span className="size-2 rounded-full bg-red-500" aria-hidden />
        Last scan failed
      </span>
    );
  }
  if (readiness.state === 'stopped') {
    return (
      <span className="hidden items-center gap-2 pr-1 text-[13px] font-medium text-slate-500 md:inline-flex">
        <span className="size-2 rounded-full bg-slate-400" aria-hidden />
        Paused
      </span>
    );
  }
  return null;
}

function ProjectView({
  d,
  project,
  tab,
  aiHref,
  onTab,
  onSetup,
  onNew,
}: {
  d: Overview;
  project: Project;
  tab: ProjectTab;
  aiHref: string;
  onTab: (t: ProjectTab) => void;
  onSetup: () => void;
  onNew: () => void;
}) {
  const nav = useNavigate();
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const resume = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/resume`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] });
      toast('Project resumed');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const pause = useMutation({
    mutationFn: () => api.post(`/api/reddit/projects/${project.id}/stop`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      qc.invalidateQueries({ queryKey: ['reddit-activity', project.id] });
      toast('Project paused');
    },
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
  const blocked = isBlockedState(readiness.state);
  const reviewCount = project.counts.new ?? 0;
  const historyCount =
    (project.counts.rejected ?? 0) +
    (project.counts.not_relevant ?? 0) +
    (project.counts.skipped ?? 0) +
    (project.counts.failed ?? 0);

  // Show one full contextual setup card when blocked with no review items yet;
  // show one compact setup strip if blocked while viewing existing items or other tabs.
  const showFullSetupCard = blocked && tab === 'review' && reviewCount === 0;
  const showCompactSetupCard = blocked && !showFullSetupCard;
  const showStatusStrip =
    !blocked &&
    readiness.state !== 'complete' &&
    !(readiness.state === 'ready' && tab === 'review' && reviewCount === 0);

  const stopScanId = project.last_scan?.id ?? (d.scan?.status === 'running' ? d.scan.id : null);
  const isViewer = useAuth().me?.role === 'viewer';

  return (
    <>
      <RedditHeader
        d={d}
        eyebrow="Reddit project"
        title={project.name}
        activeId={project.id}
        onAccounts={false}
        onNew={onNew}
        right={isViewer ? <Badge>Read-only</Badge> : (
          <>
            <HeaderScanMeta readiness={readiness} view={view} />
            <CompanionBadge d={d} compact onSetup={onSetup} />
            <Button
              size="sm"
              variant={tab === 'subreddits' ? 'primary' : 'secondary'}
              icon={<Radar className="size-4" />}
              onClick={() => onTab('subreddits')}
            >
              Sources
            </Button>
            {readiness.can_scan && !showStatusStrip && (
              <ActionButton action={{ ...view.primary, variant: 'secondary' }} size="sm" />
            )}
            <Menu
              align="right"
              trigger={(openMenu) => (
                <button
                  type="button"
                  onClick={openMenu}
                  aria-label="Project settings and actions"
                  title="Project settings and actions"
                  className={cx(
                    'inline-flex size-9 items-center justify-center rounded-[13px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
                    tab === 'setup' ? 'bg-[#e9ecfd] text-[#354fe7]' : 'bg-white text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <SlidersHorizontal className="size-4" />
                </button>
              )}
              items={[
                { label: 'Offer & style', icon: <SlidersHorizontal className="size-4 text-slate-500" />, onClick: () => onTab('setup') },
                { label: 'Sources & subreddits', icon: <Radar className="size-4 text-slate-500" />, onClick: () => onTab('subreddits') },
                { label: 'Settings & accounts', icon: <SettingsIcon className="size-4 text-slate-500" />, onClick: () => nav('/reddit/settings') },
                { label: 'Reddit exports', icon: <Table2 className="size-4 text-slate-500" />, onClick: () => nav('/automations/catalogue') },
                'divider',
                ...(running && stopScanId
                  ? [{ label: 'Stop scan', icon: <Square className="size-4 text-slate-500" />, onClick: () => stop.mutate(stopScanId) }]
                  : [{ label: 'Scan now', icon: <RefreshCw className="size-4 text-slate-500" />, disabled: !readiness.can_scan, onClick: () => scan.mutate() }]),
                project.active
                  ? { label: 'Pause project', icon: <Pause className="size-4 text-slate-500" />, onClick: () => pause.mutate() }
                  : { label: 'Resume project', icon: <Play className="size-4 text-slate-500" />, onClick: () => resume.mutate() },
                { label: 'New reply project', icon: <Plus className="size-4 text-slate-500" />, onClick: onNew },
              ]}
            />
          </>
        )}
      />

      {/* Tabs bar: always clear and accessible across every state */}
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(id) => onTab(id as ProjectTab)}
        items={[
          { id: 'review', label: 'Review', count: reviewCount },
          { id: 'accepted', label: 'To post', count: project.counts.accepted ?? 0 },
          { id: 'posted', label: 'Posted', count: project.counts.posted ?? 0 },
          { id: 'history', label: 'Rejected & skipped', count: historyCount },
          { id: 'subreddits', label: 'Sources', count: project.subreddits.length },
          { id: 'setup', label: 'Offer & style' },
        ]}
      />

      {/* Single contextual setup card when blocked (compact mode outside empty review) */}
      {!isViewer && showCompactSetupCard && (
        <ContextualSetupCard
          d={d}
          project={project}
          readiness={readiness}
          view={view}
          aiHref={aiHref}
          onSetup={onSetup}
          onTab={onTab}
          compact
        />
      )}

      {/* Compact status strip only for active/actionable non-complete states */}
      {!isViewer && showStatusStrip && <StatusStrip readiness={readiness} view={view} />}

      <TabBody tab={tab}>
        {tab === 'review' &&
          (showFullSetupCard && isViewer ? (
            <SurfaceCard>There are no conversations to review yet. An editor or admin can finish project setup.</SurfaceCard>
          ) : showFullSetupCard ? (
            <ContextualSetupCard
              d={d}
              project={project}
              readiness={readiness}
              view={view}
              aiHref={aiHref}
              onSetup={onSetup}
              onTab={onTab}
            />
          ) : (
            <ConversationWorkspace
              mode="review"
              project={project}
              d={d}
              readiness={readiness}
              view={view}
              onSeePassed={() => onTab('history')}
              onOpenSources={() => onTab('subreddits')}
            />
          ))}
        {tab === 'accepted' && (
          <ConversationWorkspace
            mode="accepted"
            project={project}
            d={d}
            readiness={readiness}
            view={view}
            onOpenSources={() => onTab('subreddits')}
          />
        )}
        {tab === 'posted' && (
          <ConversationWorkspace
            mode="posted"
            project={project}
            d={d}
            readiness={readiness}
            view={view}
            onOpenSources={() => onTab('subreddits')}
          />
        )}
        {tab === 'history' && (
          <ConversationWorkspace
            mode="history"
            project={project}
            d={d}
            readiness={readiness}
            view={view}
            onOpenSources={() => onTab('subreddits')}
          />
        )}
        {(tab === 'subreddits' || tab === 'setup') && (
          <fieldset disabled={isViewer}>
            {tab === 'subreddits'
              ? <SubredditsTab project={project} d={d} readiness={readiness} aiHref={aiHref} onGoSetup={() => onTab('setup')} />
              : <OfferStyleTab project={project} d={d} readiness={readiness} view={view} />}
          </fieldset>
        )}
      </TabBody>

      <ActivityPanel project={project} readiness={readiness} view={view} running={running} />
    </>
  );
}

// ---- Zero-projects onboarding view ----

function NoProjectsView({
  d,
  aiHref,
  onNew,
  onSetup,
}: {
  d: Overview;
  aiHref: string;
  onNew: () => void;
  onSetup: () => void;
}) {
  const onlineCount = d.browsers.online.length;
  return (
    <>
      <RedditHeader
        d={d}
        eyebrow="Reddit projects"
        title="Get started"
        activeId={null}
        onAccounts={false}
        onNew={onNew}
        right={
          <>
            <CompanionBadge d={d} compact onSetup={onSetup} />
            <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={onNew}>
              New project
            </Button>
          </>
        }
      />

      <SurfaceCard className="p-5 sm:p-7">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.9fr)] lg:items-start">
          <div>
            <div className="mb-4 flex size-11 items-center justify-center rounded-[14px] bg-rose-50 text-rose-600">
              <MessagesSquare className="size-5" />
            </div>
            <h2 className="text-[22px] font-bold tracking-tight text-slate-950">Find conversations worth joining</h2>
            <p className="mt-1.5 text-[14px] leading-relaxed text-slate-600">
              Create a Reddit reply project, describe what you offer (or load a Knowledge document), and review AI-drafted replies you post manually.
            </p>

            <div className="mt-5 space-y-2.5">
              <Link
                to={aiHref}
                className="flex min-h-[60px] items-center gap-3.5 rounded-[16px] bg-[#f2f3f5] px-4 py-3 transition-colors hover:bg-[#e9ecf2]"
              >
                <span
                  className={cx(
                    'flex size-10 shrink-0 items-center justify-center rounded-[12px]',
                    d.ai_ready ? 'bg-emerald-100 text-emerald-700' : 'bg-[#e6eafd] text-[#354fe7]',
                  )}
                >
                  {d.ai_ready ? <Check className="size-4" /> : <Sparkles className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-slate-950">Connect AI</span>
                  <span className="block text-[12.5px] text-slate-600">
                    {d.ai_ready ? 'AI provider connected.' : 'Plan searches, judge threads, and draft responses.'}
                  </span>
                </span>
                {d.ai_ready ? (
                  <Badge tone="green">Ready</Badge>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7]">
                    Connect <ArrowRight className="size-3.5" />
                  </span>
                )}
              </Link>

              <button
                type="button"
                onClick={onSetup}
                className="flex min-h-[60px] w-full items-center gap-3.5 rounded-[16px] bg-[#f2f3f5] px-4 py-3 text-left transition-colors hover:bg-[#e9ecf2]"
              >
                <span
                  className={cx(
                    'flex size-10 shrink-0 items-center justify-center rounded-[12px]',
                    onlineCount > 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-[#e6eafd] text-[#354fe7]',
                  )}
                >
                  {onlineCount > 0 ? <Check className="size-4" /> : d.browsers.paired > 0 ? <Monitor className="size-4" /> : <Puzzle className="size-4" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-slate-950">Pair Chrome Companion</span>
                  <span className="block text-[12.5px] text-slate-600">
                    {onlineCount > 0
                      ? `${onlineCount} browser${onlineCount === 1 ? '' : 's'} online.`
                      : d.browsers.paired > 0
                        ? 'Your paired browser is offline. Open Chrome with Kinetic Companion.'
                        : 'Read Reddit through your logged-in Chrome browser.'}
                  </span>
                </span>
                {onlineCount > 0 ? (
                  <Badge tone="green">Online</Badge>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7]">
                    {d.browsers.paired > 0 ? 'Check' : 'Set up'} <ArrowRight className="size-3.5" />
                  </span>
                )}
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2.5">
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={onNew}>
                Create your first project
              </Button>
              <Link to="/reddit/settings">
                <Button variant="secondary" icon={<SettingsIcon className="size-4" />}>
                  Settings &amp; accounts
                </Button>
              </Link>
            </div>
          </div>

          <InnerPanel className="space-y-4 p-5">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-slate-950">
                <MessagesSquare className="size-4 text-[#354fe7]" />
                Reddit reply projects
                <Badge tone="blue">You are here</Badge>
              </div>
              <p className="text-[13px] leading-relaxed text-slate-600">
                Finds relevant threads, scores fit, and writes manual reply drafts you review and post by hand.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={onlineCount > 0 ? 'green' : 'yellow'}>Paired Chrome Companion</Badge>
                <Badge tone={d.ai_ready ? 'green' : 'yellow'}>AI: {d.ai_ready ? 'Ready' : 'Not set up'}</Badge>
                <Badge tone="gray">Manual reply drafts</Badge>
              </div>
            </div>

            <div className="rounded-[16px] bg-white p-4">
              <div className="flex flex-wrap items-center gap-2 text-[14px] font-bold text-slate-950">
                <Table2 className="size-4 text-[#354fe7]" />
                Reddit exports
                <Badge tone="green">Search &amp; users ready now</Badge>
              </div>
              <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">
                Export Reddit posts, comments, or user profiles into Kinetic tables. Search and user exports run on the server with no browser needed.
              </p>
              <Link
                to="/automations/catalogue"
                className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7] hover:underline"
              >
                Open Reddit exports <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </InnerPanel>
        </div>
      </SurfaceCard>
    </>
  );
}
