import { Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Users, Send, Inbox, AtSign, Flame, Clock, Puzzle, Code2, ChevronDown, Settings, HelpCircle, LogOut,
  PanelLeftClose, PanelLeft, Check, Plus, Pencil, Trash2, ChevronsUpDown, ChevronRight, Menu as MenuIcon, X,
  Home as HomeIcon, Radar, Table2, Eye, MessageSquareText, MessagesSquare, BookOpen, Bot, Kanban, Webhook,
  Bookmark, UserPlus, Pin, PinOff, MoreHorizontal,
} from 'lucide-react';
import { useGtmTables } from '../gtm/lib/queries';
import { usePinnedTables } from '../lib/tablePins.ts';
import { RouteErrorBoundary } from './RouteErrorBoundary.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { initials } from '../lib/format.ts';
import { cx, Button, Field, Input, Loading, Modal, useUi } from './ui.tsx';

type NavIcon = ComponentType<{ className?: string; strokeWidth?: number }>;

const PROSPECTS_EXTRA_NAV: { to: string; label: string; icon: NavIcon }[] = [
  { to: '/settings/searches', label: 'Saved searches', icon: Bookmark },
  { to: '/signals', label: 'Signals', icon: Radar },
  { to: '/visitors', label: 'Website visitors', icon: Eye },
];

const OUTREACH_NAV: { to: string; label: string; icon: NavIcon; match?: (pathname: string) => boolean }[] = [
  { to: '/leads', label: 'Leads', icon: Users },
  { to: '/campaigns', label: 'Email campaigns', icon: Send },
  { to: '/automations/campaigns', label: 'LinkedIn campaigns', icon: UserPlus },
  { to: '/reddit', label: 'Reddit projects', icon: MessagesSquare },
  {
    to: '/automations',
    label: 'Automations',
    icon: Bot,
    match: (p) => p === '/automations' || (p.startsWith('/automations/') && !p.startsWith('/automations/campaigns')),
  },
];

const FOLLOWUP_NAV: { to: string; label: string; icon: NavIcon; badge?: 'unread' }[] = [
  { to: '/inbox', label: 'Inbox', icon: Inbox, badge: 'unread' },
  { to: '/pipeline', label: 'Deals', icon: Kanban },
];

const WORKSPACE_NAV: { to: string; label: string; icon: NavIcon }[] = [
  { to: '/sender-emails', label: 'Mailboxes & domains', icon: AtSign },
  { to: '/warmup', label: 'Email warmup', icon: Flame },
  { to: '/sending-schedule', label: 'Sending queue', icon: Clock },
  { to: '/knowledge', label: 'Knowledge', icon: BookOpen },
  { to: '/integrations', label: 'Integrations', icon: Puzzle },
];

const DEV_NAV: { to: string; label: string; icon: NavIcon }[] = [
  { to: '/developers/docs', label: 'Documentation', icon: BookOpen },
  { to: '/developers/api', label: 'Developer API', icon: Code2 },
  { to: '/developers/webhooks', label: 'Webhooks & Listeners', icon: Webhook },
];

const roleLabel = (role?: string) => (role ? role[0]!.toUpperCase() + role.slice(1) : '');

/** Kinetic mark: a rounded square of four horizontal stripes. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-label="Kinetic" role="img" className="shrink-0">
      <defs><clipPath id="k-logo"><rect width="24" height="24" rx="6.5" /></clipPath></defs>
      <g clipPath="url(#k-logo)">
        <rect width="24" height="6" fill="#3b5bfd" /><rect y="6" width="24" height="6" fill="#14b8a6" />
        <rect y="12" width="24" height="6" fill="#fbbf24" /><rect y="18" width="24" height="6" fill="#f97316" />
      </g>
    </svg>
  );
}

/** Compact flyout menu in the persistent footer so Documentation, API and Webhooks stay discoverable without bloating the sidebar. */
function DevMenu({ collapsed, active, onNavigate }: { collapsed: boolean; active: boolean; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const go = (to: string) => {
    setOpen(false);
    navigate(to);
    onNavigate?.();
  };

  return (
    <>
      <button
        type="button"
        onClick={(e) => { setAnchor(e.currentTarget.getBoundingClientRect()); setOpen((o) => !o); }}
        title={collapsed ? 'Docs & API' : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx('w-full', itemClass(active), open && !active && 'bg-[#f2f3f5] text-zinc-900')}
      >
        <Code2 className="size-4 shrink-0" strokeWidth={1.75} />
        <span className={cx('min-w-0 flex-1 truncate text-left', fade(collapsed))}>Docs &amp; API</span>
        <ChevronRight className={cx('size-3.5 shrink-0 text-zinc-400', fade(collapsed))} />
      </button>
      {open && createPortal(
        <>
          <div className="fixed inset-0 z-[1040]" onMouseDown={() => setOpen(false)} />
          <div
            role="menu"
            className="fixed z-[1050] w-56 rounded-xl bg-white p-1.5 shadow-xl ring-1 ring-slate-900/[0.06]"
            style={anchor ? (collapsed ? { left: anchor.right + 8, bottom: window.innerHeight - anchor.bottom } : { left: anchor.left, bottom: window.innerHeight - anchor.top + 4 }) : undefined}
          >
            <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">Developers &amp; Docs</div>
            {DEV_NAV.map((d) => {
              const isCurrent = location.pathname === d.to || location.pathname.startsWith(`${d.to}/`);
              return (
                <button
                  key={d.to}
                  role="menuitem"
                  onClick={() => go(d.to)}
                  className={cx(
                    'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors',
                    isCurrent ? 'bg-[#e8edff] font-semibold text-[#243fcb]' : 'text-zinc-700 hover:bg-[#f2f3f5] hover:text-zinc-900',
                  )}
                >
                  <d.icon className={cx('size-4', isCurrent ? 'text-[#243fcb]' : 'text-zinc-500')} />
                  <span className="flex-1 truncate">{d.label}</span>
                  {isCurrent && <Check className="size-3.5 text-[#243fcb]" />}
                </button>
              );
            })}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** Account menu (bottom left): identity, role, workspace switching and log out. */
function UserMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { me, refresh } = useAuth();
  const qc = useQueryClient();
  const { toast } = useUi();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const navigate = useNavigate();
  const workspaces = useQuery({ queryKey: ['workspaces'], queryFn: () => api.get('/api/workspaces').then((r) => r.data as { id: number; name: string; role: string }[]), enabled: open });

  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const workspaceName = me?.team?.name ?? 'Workspace';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const switchTo = async (id: number) => {
    setOpen(false);
    if (id === me?.current_workspace_id) return;
    await api.post('/api/workspaces/switch-workspace', { team_id: id });
    qc.clear();
    await refresh();
    navigate('/');
    onNavigate?.();
  };
  const create = useMutation({
    mutationFn: () => api.post('/api/workspaces', { name }),
    onSuccess: async (r) => { setCreating(false); setName(''); toast('Workspace created'); await switchTo(r.data.id); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const logout = async () => {
    setOpen(false);
    await api.post('/api/auth/logout');
    qc.clear();
    await refresh();
  };
  const row = 'flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900';
  const collapsedTitle = `${me?.name ?? ''} · ${workspaceName}${isViewer ? ' (Read-only)' : me?.role ? ` (${roleLabel(me.role)})` : ''}`;

  return (
    <div className="workspace-account px-2 py-1.5">
      <button
        type="button"
        onClick={(e) => { setAnchor(e.currentTarget.getBoundingClientRect()); setOpen((o) => !o); }}
        title={collapsed ? collapsedTitle : undefined}
        aria-haspopup="menu"
        aria-expanded={open}
        className={cx('flex w-full items-center gap-2 rounded-[16px] px-1.5 py-1 text-left transition-colors hover:bg-[#e4e6ec]', open && 'bg-[#e4e6ec]')}
      >
        <span className="relative flex size-7 shrink-0 items-center justify-center rounded-full bg-[#e5e9ff] text-[11px] font-semibold text-[#3149c4]">
          {initials(me?.name ?? '')}
          {collapsed && isViewer && (
            <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-[#f2f3f5]" aria-label="Read-only" />
          )}
        </span>
        <span className={cx('min-w-0 flex-1 whitespace-nowrap transition-opacity duration-200', collapsed && 'opacity-0')}>
          <span className="block truncate text-[12.5px] font-medium text-zinc-800">{me?.name}</span>
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <span className="truncate">{workspaceName}</span>
            {isViewer && (
              <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-px text-[10px] font-semibold leading-tight text-amber-800">
                Read-only
              </span>
            )}
          </span>
        </span>
        <ChevronsUpDown className={cx('size-3.5 shrink-0 text-zinc-400 transition-opacity duration-200', collapsed && 'opacity-0')} />
      </button>

      {open && createPortal(
        <>
          <div className="fixed inset-0 z-[1040]" onMouseDown={() => setOpen(false)} />
          <div role="menu" className="fixed z-[1050] max-h-[calc(100vh-16px)] w-64 overflow-y-auto rounded-xl bg-white p-1.5 shadow-xl ring-1 ring-slate-900/[0.06] scroll-thin"
            style={anchor ? (collapsed ? { left: anchor.right + 8, bottom: window.innerHeight - anchor.bottom } : { left: anchor.left, bottom: window.innerHeight - anchor.top + 4 }) : undefined}>
            <div className="border-b border-zinc-100 px-2.5 pb-2 pt-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-[13px] font-semibold text-zinc-900">{me?.name}</span>
                {me?.role && (
                  <span className={cx(
                    'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold',
                    isViewer ? 'bg-amber-100 text-amber-800' : 'bg-[#f2f3f5] text-zinc-700',
                  )}>
                    {isViewer ? 'Viewer · Read-only' : roleLabel(me.role)}
                  </span>
                )}
              </div>
              <div className="truncate text-[12px] text-zinc-500">{me?.email}</div>
              {isViewer && (
                <p className="mt-1.5 rounded-[10px] bg-amber-50 px-2.5 py-1.5 text-[11.5px] leading-snug text-amber-900">
                  Read-only access in {workspaceName}. Ask a workspace admin for Editor access to make changes.
                </p>
              )}
            </div>
            <div className="flex items-center justify-between py-1 pl-2.5 pr-1.5 pt-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">Workspaces</span>
              {isAdmin && (
                <button aria-label="New workspace" onClick={() => { setOpen(false); setCreating(true); }}
                  className="group/new relative rounded-[8px] p-1 text-zinc-400 hover:bg-[#f2f3f5] hover:text-zinc-900">
                  <Plus className="size-3.5" />
                  <span role="tooltip" className="pointer-events-none absolute right-0 top-full z-10 mt-1 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-[11.5px] font-medium normal-case tracking-normal text-white opacity-0 shadow-sm transition-opacity delay-150 group-hover/new:opacity-100 group-focus-visible/new:opacity-100">New workspace</span>
                </button>
              )}
            </div>
            <div className="max-h-48 space-y-0.5 overflow-y-auto">
              {workspaces.isLoading && <div className="px-2.5 py-1.5 text-[13px] text-zinc-400">Loading…</div>}
              {workspaces.data?.map((w) => {
                const isCurrent = w.id === me?.current_workspace_id;
                return (
                  <button key={w.id} role="menuitem" onClick={() => switchTo(w.id)} className={cx(row, isCurrent && 'bg-[#e8edff] font-semibold text-[#243fcb] hover:bg-[#e8edff] hover:text-[#243fcb]')}>
                    <span className={cx('flex size-5 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold', isCurrent ? 'bg-white text-[#243fcb]' : 'bg-[#f2f3f5] text-zinc-600')}>{initials(w.name)}</span>
                    <span className="min-w-0 flex-1 truncate">{w.name}</span>
                    <span className={cx('shrink-0 text-[11px]', isCurrent ? 'text-[#243fcb]/80' : 'text-zinc-400')}>{roleLabel(w.role)}</span>
                    {isCurrent && <Check className="size-3.5 shrink-0 text-[#243fcb]" />}
                  </button>
                );
              })}
            </div>
            <div className="my-1.5 border-t border-zinc-100" />
            <button role="menuitem" onClick={logout} className={row}><LogOut className="size-4 text-zinc-500" /> Log out</button>
          </div>
        </>,
        document.body,
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="New workspace" description="Workspaces keep tables, leads, campaigns and mailboxes separate — one per client or brand." size="sm"
        footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={create.isPending} disabled={!name.trim()} onClick={() => create.mutate()}>Create workspace</Button></>}>
        <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Corp" onKeyDown={(e) => e.key === 'Enter' && name.trim() && create.mutate()} /></Field>
      </Modal>
    </div>
  );
}

const itemClass = (active: boolean) => cx(
  'nav-item relative flex h-[30px] items-center gap-2.5 whitespace-nowrap rounded-[12px] px-2.5 text-[13px] font-medium transition-colors',
  active ? 'bg-[#e8edff] font-semibold text-[#243fcb]' : 'text-[#1b1c20] hover:bg-[#f2f3f5] hover:text-zinc-900',
);
const fade = (collapsed: boolean) => cx('transition-opacity duration-200', collapsed && 'pointer-events-none opacity-0');

function NavItem({ to, label, icon: Icon, end, active, collapsed, badge, count }: {
  to: string; label: string; icon: NavIcon; end?: boolean; active?: boolean; collapsed: boolean; badge?: number; count?: number;
}) {
  const title = collapsed ? (badge ? `${label} (${badge})` : label) : undefined;
  const content = (
    <>
      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
      {collapsed && !!badge && <span className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-zinc-900" />}
      <span className={cx('min-w-0 flex-1 truncate', fade(collapsed))}>{label}</span>
      {!!badge && <span className={cx('rounded-full bg-zinc-900 px-1.5 text-[10.5px] font-semibold text-white', fade(collapsed))}>{badge > 99 ? '99+' : badge}</span>}
      {count != null && <span className={cx('text-[11px] font-normal text-zinc-400', fade(collapsed))}>{count}</span>}
    </>
  );
  if (active !== undefined) {
    return (
      <Link to={to} title={title} aria-current={active ? 'page' : undefined} className={itemClass(active)}>
        {content}
      </Link>
    );
  }
  return (
    <NavLink to={to} end={end} title={title} className={({ isActive }) => itemClass(isActive)}>
      {content}
    </NavLink>
  );
}

/** A sidebar section that can be folded away; remembered per browser. */
function useSection(id: string, activeInside: boolean) {
  const key = `k:nav:${id}`;
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(key) !== 'closed' || activeInside; } catch { return true; } });
  const toggle = () => setOpen((o) => { try { localStorage.setItem(key, o ? 'closed' : 'open'); } catch { /* private mode */ } return !o; });
  // Navigating into a folded section unfolds it (so the page you're on is visible), but you can
  // still fold the section you're on: the toggle always wins until you navigate in again.
  const wasInside = useRef(activeInside);
  useEffect(() => {
    if (activeInside && !wasInside.current) setOpen(true);
    wasInside.current = activeInside;
  }, [activeInside]);
  return { open, toggle };
}

/** Section heading; collapses to a short rule so the items below don't move. Click to fold the section. */
function SectionLabel({ children, action, collapsed, open, onToggle }: { children: ReactNode; action?: ReactNode; collapsed: boolean; open?: boolean; onToggle?: () => void }) {
  return (
    <div className="group/sec relative flex h-[28px] shrink-0 items-end justify-between whitespace-nowrap px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[.06em] text-zinc-400">
      {onToggle && !collapsed ? (
        <button type="button" onClick={onToggle} aria-expanded={open} className={cx('-ml-1 flex items-center gap-1 rounded px-1 uppercase tracking-[.06em] hover:text-zinc-600', fade(collapsed))}>
          {children}
          <ChevronDown className={cx('size-3 transition-transform', !open && '-rotate-90', open && 'opacity-0 group-hover/sec:opacity-100')} />
        </button>
      ) : <span className={fade(collapsed)}>{children}</span>}
      {action && <span className={fade(collapsed)}>{action}</span>}
      <span className={cx('absolute bottom-[9px] left-2.5 h-px w-4 bg-zinc-300 transition-opacity duration-200', collapsed ? 'opacity-100' : 'opacity-0')} />
    </div>
  );
}

function Sidebar({ collapsed, onToggle, onNavigate }: { collapsed: boolean; onToggle: () => void; onNavigate?: () => void }) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const unread = useQuery({
    queryKey: ['unread-count'],
    queryFn: () => api.get('/api/replies', { folder: 'inbox', per_page: 1 }).then((r) => r.counts?.unread_inbox ?? 0),
    refetchInterval: 60_000,
  });
  const tables = useGtmTables();
  const { pinnedIds, isPinned, togglePin, unpin } = usePinnedTables(me?.current_workspace_id);

  const p = location.pathname;
  const inProspects = p === '/tables' || p.startsWith('/tables/') || PROSPECTS_EXTRA_NAV.some((n) => p.startsWith(n.to));
  const inOutreach = OUTREACH_NAV.some((n) => (n.match ? n.match(p) : p.startsWith(n.to)));
  const inFollowup = FOLLOWUP_NAV.some((n) => p.startsWith(n.to));
  const inWorkspace = WORKSPACE_NAV.some((n) => p.startsWith(n.to));

  const prospects = useSection('prospects', inProspects);
  const outreach = useSection('outreach', inOutreach);
  const followup = useSection('followup', inFollowup);
  const workspace = useSection('workspace', inWorkspace);

  // Short pinned/recent table list so the sidebar stays compact even with dozens of tables.
  const allTables = tables.data ?? [];
  const pinnedSet = new Set(pinnedIds);
  const byId = new Map(allTables.map((t) => [t.id, t]));
  const pinnedList = pinnedIds.map((id) => byId.get(id)).filter((t): t is NonNullable<typeof t> => !!t);
  const recentUnpinned = allTables.filter((t) => !pinnedSet.has(t.id));
  const maxSidebarTables = Math.max(3, Math.min(pinnedList.length, 5));
  const sidebarTables = [...pinnedList.slice(0, 5), ...recentUnpinned].slice(0, maxSidebarTables);
  const shownTableIds = new Set(sidebarTables.map((t) => t.id));

  const tableMatch = p.match(/^\/tables\/(\d+)$/);
  const activeTableId = tableMatch ? Number(tableMatch[1]) : null;
  const tablesNavActive = collapsed
    ? p === '/tables' || p.startsWith('/tables/')
    : p === '/tables' || p === '/tables/new' || (activeTableId != null && !shownTableIds.has(activeTableId));

  const settingsActive = (p === '/settings' || p.startsWith('/settings/')) && !p.startsWith('/settings/searches');
  const devActive = p === '/developers' || p.startsWith('/developers/');

  const [menu, setMenu] = useState<{ id: number; name: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);
  const { toast, confirm } = useUi();

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);
  const refreshTables = () => qc.invalidateQueries({ queryKey: ['gtm-tables'] });

  const rename = useMutation({
    mutationFn: (r: { id: number; name: string }) => api.patch(`/api/gtm/tables/${r.id}`, { name: r.name.trim() }),
    onSuccess: () => { setRenaming(null); toast('Table renamed'); void refreshTables(); },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const removeTable = async (t: { id: number; name: string }) => {
    if (!(await confirm({ title: `Delete “${t.name}”?`, message: 'All rows, columns and results in this table are deleted. Leads and campaigns are not affected.', confirmLabel: 'Delete table', danger: true }))) return;
    try {
      await api.del(`/api/gtm/tables/${t.id}`);
      unpin(t.id);
      toast('Table deleted');
      await refreshTables();
      if (location.pathname === `/tables/${t.id}`) navigate('/tables');
    } catch (e) { toast((e as Error).message, 'error'); }
  };

  const openNewTable = () => {
    navigate('/tables/new', { state: { from: location.pathname + location.search } });
    onNavigate?.();
  };

  return (
    <aside className={cx('workspace-nav flex h-full flex-col overflow-hidden bg-white transition-[width] duration-200 ease-out motion-reduce:transition-none', collapsed ? 'w-[52px]' : 'w-[236px]')} onClick={(e) => { if ((e.target as HTMLElement).closest('a')) onNavigate?.(); }}>
      <div className="flex h-12 shrink-0 items-center whitespace-nowrap px-[10px]">
        {collapsed ? (
          <button type="button" onClick={onToggle} title="Expand sidebar" aria-label="Expand sidebar" className="group/logo relative flex size-8 shrink-0 items-center justify-center rounded-[10px] hover:bg-[#f2f3f5]">
            <span className="transition-opacity group-hover/logo:opacity-0"><Logo size={24} /></span>
            <PanelLeft className="absolute size-4 text-zinc-600 opacity-0 transition-opacity group-hover/logo:opacity-100" />
          </button>
        ) : (
          <Link to="/" className="flex size-8 shrink-0 items-center justify-center"><Logo size={24} /></Link>
        )}
        <Link to="/" tabIndex={collapsed ? -1 : 0} className={cx('ml-1 text-[15px] font-semibold tracking-tight text-zinc-900', fade(collapsed))}>Kinetic</Link>
        <button type="button" onClick={onToggle} tabIndex={collapsed ? -1 : 0} className={cx('ml-auto hidden rounded-[10px] p-1.5 text-zinc-500 hover:bg-[#f2f3f5] lg:block', fade(collapsed))} aria-label="Collapse sidebar" title="Collapse sidebar">
          <PanelLeftClose className="size-4" />
        </button>
      </div>

      {/* Padding lives inside the scroller, so the active item's ring and shadow aren't clipped. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-2 pb-2 scroll-thin [&>*]:shrink-0">
        <nav className="mt-0.5 flex flex-col gap-px pt-px">
          <NavItem to="/" end label="Home" icon={HomeIcon} collapsed={collapsed} />
          <NavItem to="/agent" label="Agent" icon={MessageSquareText} collapsed={collapsed} />
        </nav>

        <SectionLabel collapsed={collapsed} open={prospects.open} onToggle={prospects.toggle}>Find prospects</SectionLabel>
        {(prospects.open || collapsed) && (
          <nav className="flex flex-col gap-px">
            <div className="group/tables relative flex items-center">
              <div className="min-w-0 flex-1">
                <NavItem
                  to="/tables"
                  label="Tables"
                  icon={Table2}
                  active={tablesNavActive}
                  collapsed={collapsed}
                  count={!collapsed && allTables.length > 0 && isViewer ? allTables.length : undefined}
                />
              </div>
              {!collapsed && !isViewer && (
                <button
                  type="button"
                  title="New table"
                  aria-label="New table"
                  onClick={openNewTable}
                  className="absolute right-1.5 flex size-5 items-center justify-center rounded-[7px] text-zinc-400 hover:bg-[#f2f3f5] hover:text-zinc-900"
                >
                  <Plus className="size-3.5" />
                </button>
              )}
            </div>
            {!collapsed && sidebarTables.length > 0 && (
              <div className="mb-1 ml-[17px] mt-0.5 flex flex-col gap-px border-l border-zinc-200/90 pl-2">
                {sidebarTables.map((t) => {
                  const pinned = isPinned(t.id);
                  const isCurrent = activeTableId === t.id;
                  return (
                    <div
                      key={t.id}
                      className="group/trow relative flex items-center"
                      onContextMenu={(e) => { e.preventDefault(); setMenu({ id: t.id, name: t.name, x: e.clientX, y: e.clientY }); }}
                    >
                      <Link
                        to={`/tables/${t.id}`}
                        aria-current={isCurrent ? 'page' : undefined}
                        className={cx(
                          'flex h-[26px] min-w-0 flex-1 items-center gap-1.5 rounded-[9px] pl-2 pr-6 text-[12.5px] transition-colors',
                          isCurrent
                            ? 'bg-[#e8edff] font-semibold text-[#243fcb]'
                            : 'text-[#1b1c20] hover:bg-[#f2f3f5] hover:text-zinc-900',
                        )}
                      >
                        {pinned && <Pin className="size-3 shrink-0 text-brand-600" strokeWidth={2} />}
                        <span className="min-w-0 flex-1 truncate">{t.name}</span>
                        <span className={cx('shrink-0 text-[11px] group-hover/trow:opacity-0', isCurrent ? 'text-[#243fcb]/80' : 'text-zinc-400')}>{t.row_count}</span>
                      </Link>
                      <button
                        type="button"
                        aria-label={`Table actions for ${t.name}`}
                        title="Table actions"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const r = e.currentTarget.getBoundingClientRect();
                          setMenu({ id: t.id, name: t.name, x: r.right + 4, y: r.top });
                        }}
                        className="absolute right-1 flex size-5 items-center justify-center rounded-[7px] text-zinc-400 opacity-0 transition-opacity hover:bg-[#e4e6ec] hover:text-zinc-900 focus-visible:opacity-100 group-hover/trow:opacity-100"
                      >
                        <MoreHorizontal className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
                {allTables.length > sidebarTables.length && (
                  <Link
                    to="/tables"
                    className="flex h-[24px] items-center px-1.5 text-[11.5px] font-medium text-zinc-400 hover:text-zinc-700"
                  >
                    All {allTables.length} tables →
                  </Link>
                )}
              </div>
            )}
            {PROSPECTS_EXTRA_NAV.map((n) => (
              <NavItem key={n.to} to={n.to} label={n.label} icon={n.icon} collapsed={collapsed} />
            ))}
          </nav>
        )}

        <SectionLabel collapsed={collapsed} open={outreach.open} onToggle={outreach.toggle}>Outreach</SectionLabel>
        {(outreach.open || collapsed) && (
          <nav className="flex flex-col gap-px">
            {OUTREACH_NAV.map((n) => (
              <NavItem
                key={n.to}
                to={n.to}
                label={n.label}
                icon={n.icon}
                active={n.match ? n.match(p) : undefined}
                collapsed={collapsed}
              />
            ))}
          </nav>
        )}

        <SectionLabel collapsed={collapsed} open={followup.open} onToggle={followup.toggle}>Follow up</SectionLabel>
        {(followup.open || collapsed) && (
          <nav className="flex flex-col gap-px">
            {FOLLOWUP_NAV.map((n) => (
              <NavItem key={n.to} to={n.to} label={n.label} icon={n.icon} collapsed={collapsed} badge={n.badge === 'unread' ? unread.data : undefined} />
            ))}
          </nav>
        )}

        <SectionLabel collapsed={collapsed} open={workspace.open} onToggle={workspace.toggle}>Workspace</SectionLabel>
        {(workspace.open || collapsed) && (
          <nav className="flex flex-col gap-px">
            {WORKSPACE_NAV.map((n) => (
              <NavItem key={n.to} to={n.to} label={n.label} icon={n.icon} collapsed={collapsed} />
            ))}
          </nav>
        )}
      </div>

      {/* Persistent utility links: always visible without opening the account menu. */}
      <nav aria-label="Workspace tools" className="shrink-0 px-2 py-1.5">
        <div className="flex flex-col gap-px">
          <NavItem to="/settings" label="Settings" icon={Settings} active={settingsActive} collapsed={collapsed} />
          <NavItem to="/help" label="Help" icon={HelpCircle} collapsed={collapsed} />
          <DevMenu collapsed={collapsed} active={devActive} onNavigate={onNavigate} />
        </div>
      </nav>

      {/* Portalled to <body> so page content (tables, sticky headers) can never cover it. */}
      {menu && createPortal(
        <>
          <div className="fixed inset-0 z-[1040]" onMouseDown={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null); }} />
          <div className="fixed z-[1050] w-48 rounded-xl bg-white p-1.5 shadow-xl ring-1 ring-slate-900/[0.06]" style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 140) }}>
            <button
              className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900"
              onClick={() => { togglePin(menu.id); setMenu(null); }}
            >
              {isPinned(menu.id) ? <><PinOff className="size-3.5" /> Unpin from sidebar</> : <><Pin className="size-3.5" /> Pin to sidebar</>}
            </button>
            {!isViewer && (
              <>
                <div className="my-1.5 border-t border-zinc-100" />
                <button className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-zinc-700 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900" onClick={() => { setRenaming({ id: menu.id, name: menu.name }); setMenu(null); }}>
                  <Pencil className="size-3.5" /> Rename
                </button>
                <button className="flex w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[13px] text-red-600 transition-colors hover:bg-red-50" onClick={() => { const t = menu; setMenu(null); void removeTable(t); }}>
                  <Trash2 className="size-3.5" /> Delete
                </button>
              </>
            )}
          </div>
        </>,
        document.body,
      )}
      <Modal open={!!renaming} onClose={() => setRenaming(null)} title="Rename table" size="sm"
        footer={<><Button onClick={() => setRenaming(null)}>Cancel</Button><Button variant="primary" loading={rename.isPending} disabled={!renaming?.name.trim()} onClick={() => renaming && rename.mutate(renaming)}>Rename</Button></>}>
        <Field label="Name">
          <Input autoFocus value={renaming?.name ?? ''} onChange={(e) => setRenaming((r) => r && { ...r, name: e.target.value })}
            onFocus={(e) => e.target.select()} onKeyDown={(e) => { if (e.key === 'Enter' && renaming?.name.trim()) rename.mutate(renaming); }} />
        </Field>
      </Modal>
      <UserMenu collapsed={collapsed} onNavigate={onNavigate} />
    </aside>
  );
}

export function AppLayout() {
  const { me, demo } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('k:sidebar') === 'collapsed');
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggle = () => setCollapsed((c) => { localStorage.setItem('k:sidebar', c ? 'open' : 'collapsed'); return !c; });
  const isViewer = me?.role === 'viewer';
  return (
    <div className="flex h-full">
      <div className="hidden lg:block"><Sidebar collapsed={collapsed} onToggle={toggle} /></div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex bg-slate-900/30 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setMobileOpen(false)}>
          <Sidebar collapsed={false} onToggle={() => setMobileOpen(false)} onNavigate={() => setMobileOpen(false)} />
          <button className="m-3 h-fit rounded-[13px] bg-white p-2 text-slate-800 shadow-lg" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
        </div>
      )}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex h-12 items-center gap-2 bg-white px-4 lg:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded-[10px] p-1.5 hover:bg-[#f2f3f5]" aria-label="Open menu"><MenuIcon className="size-5" /></button>
          <span className="ml-1"><Logo size={22} /></span>
          <span className="font-semibold">Kinetic</span>
          <div className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-zinc-500">
            {me?.team?.name && <span className="max-w-36 truncate">{me.team.name}</span>}
            {isViewer && (
              <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800">
                Read-only
              </span>
            )}
          </div>
        </div>
        {demo && (
          <div role="status" className="bg-[#eef1ff] px-4 py-2 text-center text-[13px] text-slate-700">
            <span className="font-semibold text-slate-900">Demo data.</span> No email leaves this computer. To use Kinetic for real, stop the demo and run <code className="font-semibold">npm start</code>.
          </div>
        )}
        <div className="flex-1 overflow-y-auto scroll-thin">
          {/* Keeps the sidebar on screen while a page's code loads. */}
          {/* A new page starts with a clean error state; tabs inside a page (/reddit/p/1/posted) don't remount it, so the scroll stays put. */}
          <RouteErrorBoundary key={location.pathname.replace(/^(\/reddit\/p\/\d+)\/.*$/, '$1')}>
            <Suspense fallback={<Loading />}>
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </div>
      </main>
    </div>
  );
}

/** Breadcrumbs + title + actions, as in the campaign view. */
export function PageHeader({ crumbs, title, badge, subtitle, actions }: { crumbs?: { label: string; to?: string }[]; title: ReactNode; badge?: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6">
      {crumbs && (
        <nav className="mb-4 flex items-center gap-2 text-sm text-slate-600">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-2">
              {i > 0 && <ChevronRight className="size-3.5 text-slate-400" />}
              {c.to ? <Link to={c.to} className="font-medium text-slate-800 hover:text-brand-600">{c.label}</Link> : <span className="truncate">{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="page-title flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{title}</h1>
            {badge}
          </div>
          {subtitle && <p className="mt-1 text-[15px] text-slate-500">{subtitle}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Page({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return <div className={cx('mx-auto w-full px-4 py-6 sm:px-8 sm:py-8', wide ? 'max-w-[1600px]' : 'max-w-7xl')}>{children}</div>;
}
