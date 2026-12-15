import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertOctagon, ChevronDown, ChevronLeft, ChevronRight, CircleSlash, Inbox as InboxIcon, PenSquare, Search, Send, SlidersHorizontal, ArrowDownUp, X } from 'lucide-react';
import { api, errorMessage, type Paginated } from '../lib/api.ts';
import { avatarColor, fmtRelative, initials } from '../lib/format.ts';
import { Button, Checkbox, cx, Drawer, EmptyState, Field, IconButton, Loading, Select, useUi } from '../components/ui.tsx';
import { Resizer, usePaneWidth } from '../components/Resizer.tsx';
import { REPLY_LABELS, ReplyCategory } from '../components/status.tsx';
import { Conversation, SentDetail } from './inbox/Conversation.tsx';
import { ComposeModal } from './inbox/ComposeModal.tsx';
import { SyncButton } from './inbox/SyncButton.tsx';

type Folder = 'inbox' | 'sent' | 'spam' | 'bounced';

const FOLDERS: { id: Folder; label: string; icon: typeof InboxIcon }[] = [
  { id: 'inbox', label: 'Inbox', icon: InboxIcon },
  { id: 'sent', label: 'Sent', icon: Send },
  { id: 'spam', label: 'Spam', icon: AlertOctagon },
  { id: 'bounced', label: 'Bounces', icon: CircleSlash },
];

const FOLDER_IDS = new Set<string>(FOLDERS.map((f) => f.id));

const STATUS_OPTIONS = [
  { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not interested' },
  { value: 'unread', label: 'Unread' },
  { value: 'not_automated', label: 'Not automated' },
  { value: 'automated', label: 'Automated' },
  { value: 'unsubscribe', label: 'Unsubscribe' },
] as const;

const VALID_STATUSES = new Set<string>(STATUS_OPTIONS.map((o) => o.value));
const VALID_LABELS = new Set<string>(REPLY_LABELS.filter((l) => l.id !== 'bounce').map((l) => l.id));
const DAY_PRESETS = [7, 30, 90] as const;

const EMPTY: Record<Folder, [string, string]> = {
  inbox: ['No replies yet', 'Replies to your campaigns and any other mail in your connected mailboxes show up here.'],
  sent: ['Nothing sent yet', 'Emails you send from the inbox and from campaigns appear here.'],
  spam: ['Spam is empty', 'Messages that land in your mailboxes’ spam folders show up here so nothing is missed.'],
  bounced: ['No bounces', 'Delivery failures are collected here and the leads are stopped automatically.'],
};

function parseFolder(v: string | null): Folder {
  return v && FOLDER_IDS.has(v) ? (v as Folder) : 'inbox';
}

function parseStatus(statusParam: string | null, labelParam: string | null): string {
  if (statusParam) {
    if (VALID_STATUSES.has(statusParam)) return statusParam;
    if (statusParam.startsWith('label:')) {
      const id = statusParam.slice(6);
      if (VALID_LABELS.has(id)) return statusParam;
    }
    if (VALID_LABELS.has(statusParam)) return `label:${statusParam}`;
  }
  if (labelParam && VALID_LABELS.has(labelParam)) return `label:${labelParam}`;
  return '';
}

function parseDays(v: string | null): number | null {
  if (!v || !/^\d+$/.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= 365 ? n : null;
}

function parsePositiveId(v: string | null): string {
  return v && /^[1-9]\d*$/.test(v) ? v : '';
}

function parsePositiveNum(v: string | null): number | null {
  return v && /^[1-9]\d*$/.test(v) ? Number(v) : null;
}

function statusDisplayLabel(status: string): string {
  const opt = STATUS_OPTIONS.find((o) => o.value === status);
  if (opt) return opt.label;
  if (status.startsWith('label:')) {
    const id = status.slice(6);
    return REPLY_LABELS.find((l) => l.id === id)?.label ?? id;
  }
  return status;
}

function daysDisplayLabel(days: number): string {
  return `Last ${days} ${days === 1 ? 'day' : 'days'}`;
}

interface InboxParamsState {
  folder: Folder;
  status: string;
  days: number | null;
  senderId: string;
  campaignId: string;
  search: string;
  reply: number | null;
  sent: number | null;
}

function buildParams(s: InboxParamsState): URLSearchParams {
  const next = new URLSearchParams();
  if (s.folder !== 'inbox') next.set('folder', s.folder);
  if (s.folder !== 'sent' && s.status) next.set('status', s.status);
  if (s.days != null) next.set('days', String(s.days));
  if (s.senderId) next.set('sender_email_id', s.senderId);
  if (s.folder !== 'sent' && s.campaignId) next.set('campaign_id', s.campaignId);
  if (s.search) next.set('search', s.search);
  if (s.reply != null) next.set('reply', String(s.reply));
  else if (s.sent != null) next.set('sent', String(s.sent));
  return next;
}

function useDebounced(value: string, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (value === '') { setV(''); return; }
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

interface ReplyRow {
  id: number; from_name: string; from_email: string; subject: string; preview: string; received_at: string; read: boolean;
  category: string; label?: string; sender_email: string | null; campaign_name: string | null; thread_count: number; interested: boolean;
}
interface SentRow {
  id: number; to_email: string; subject: string; preview: string; sent_at: string; campaign_name: string | null; sender_email: string | null; kind: string; latest_reply_id: number | null; opens: number;
}

export function InboxPage() {
  const [params, setParams] = useSearchParams();
  const folder = parseFolder(params.get('folder'));
  const status = folder === 'sent' ? '' : parseStatus(params.get('status'), params.get('label'));
  const days = parseDays(params.get('days'));
  const senderId = parsePositiveId(params.get('sender_email_id'));
  const campaignId = folder === 'sent' ? '' : parsePositiveId(params.get('campaign_id'));
  const urlSearch = params.get('search') ?? '';
  const openReply = parsePositiveNum(params.get('reply'));
  const openSent = openReply == null ? parsePositiveNum(params.get('sent')) : null;

  const [search, setSearch] = useState(urlSearch);
  const [page, setPage] = useState(1);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [composing, setComposing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const q = useDebounced(search);
  const folderPane = usePaneWidth('inbox-folders', 200, 160, 320);
  const listPane = usePaneWidth('inbox-list', 380, 280, 680);

  const currentParamsState: InboxParamsState = {
    folder, status, days, senderId, campaignId, search: urlSearch, reply: openReply, sent: openSent,
  };

  const updateParams = useCallback((patch: Partial<InboxParamsState>, opts: { replace?: boolean } = {}) => {
    const next = buildParams({
      folder: patch.folder ?? folder,
      status: patch.status !== undefined ? patch.status : status,
      days: patch.days !== undefined ? patch.days : days,
      senderId: patch.senderId !== undefined ? patch.senderId : senderId,
      campaignId: patch.campaignId !== undefined ? patch.campaignId : campaignId,
      search: patch.search !== undefined ? patch.search : urlSearch,
      reply: patch.reply !== undefined ? patch.reply : openReply,
      sent: patch.sent !== undefined ? patch.sent : openSent,
    });
    setParams(next, { replace: opts.replace ?? false });
  }, [folder, status, days, senderId, campaignId, urlSearch, openReply, openSent, setParams]);

  const select = (kind: 'reply' | 'sent' | null, id?: number) => {
    setParams(buildParams({
      ...currentParamsState,
      reply: kind === 'reply' && id ? id : null,
      sent: kind === 'sent' && id ? id : null,
    }), { replace: false });
  };

  const switchFolder = (nextFolder: Folder) => {
    updateParams({
      folder: nextFolder,
      status: nextFolder === 'sent' ? '' : status,
      campaignId: nextFolder === 'sent' ? '' : campaignId,
      reply: null,
      sent: null,
    });
  };

  const clearFilters = () => {
    setSearch('');
    updateParams({ status: '', days: null, senderId: '', campaignId: '', search: '' });
  };

  // Sync local search input when URL changes via Back/Forward or Clear.
  useEffect(() => { setSearch(urlSearch); }, [urlSearch]);

  // Persist debounced search in the URL without polluting browser history.
  useEffect(() => {
    if (q !== search || q === urlSearch) return;
    updateParams({ search: q }, { replace: true });
  }, [q, search, urlSearch, updateParams]);

  useEffect(() => { setPage(1); setChecked(new Set()); }, [folder, q, status, days, senderId, campaignId]);

  const senders = useQuery({ queryKey: ['sender-emails'], queryFn: () => api.get('/api/sender-emails').then((r) => r.data as { id: number; email: string }[]) });
  const campaigns = useQuery({ queryKey: ['campaigns', 'all'], queryFn: () => api.get('/api/campaigns', { per_page: 200 }).then((r) => r.data as { id: number; name: string }[]) });

  // "label:meeting_request" filters by reply label; anything else is a status.
  const labelFilter = status.startsWith('label:') ? status.slice(6) : undefined;
  const replies = useQuery({
    queryKey: ['inbox', 'replies', { folder, q, status, days, senderId, campaignId, page }],
    queryFn: () => api.get<Paginated<ReplyRow> & { counts: { unread_inbox: number } }>('/api/replies', {
      folder, search: q, status: labelFilter ? undefined : status, label: labelFilter, days: days ?? undefined,
      sender_email_id: senderId, campaign_id: campaignId, page, per_page: 25,
    }),
    enabled: folder !== 'sent',
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
  const sent = useQuery({
    queryKey: ['inbox', 'sent', { q, days, senderId, page }],
    queryFn: () => api.get<Paginated<SentRow>>('/api/sent-emails', {
      kind: 'all', search: q, days: days ?? undefined, sender_email_id: senderId, page, per_page: 25,
    }),
    enabled: folder === 'sent',
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });
  const counts = useQuery({
    queryKey: ['inbox', 'counts'],
    queryFn: () => api.get('/api/replies', { folder: 'inbox', per_page: 1 }).then((r) => r.counts as { unread_inbox: number; unread_interested: number }),
    refetchInterval: 30_000,
  });

  const qc = useQueryClient();
  const { toast } = useUi();
  const aiStatus = useQuery({ queryKey: ['reply-ai-status'], queryFn: () => api.get('/api/replies/ai-status').then((r) => r.data as { active: boolean }) });
  const resort = useMutation({
    mutationFn: async (ids: number[]) => { const r = await api.post('/api/replies/reclassify', { reply_ids: ids }); await api.post('/api/replies/ai-queue/run'); return r.data as { queued: number; skipped_manual: number }; },
    onSuccess: (d) => {
      toast(`${d.queued} re-sorted${d.skipped_manual ? ` · ${d.skipped_manual} kept your label` : ''}`);
      setChecked(new Set());
      qc.invalidateQueries({ queryKey: ['inbox'] }); qc.invalidateQueries({ queryKey: ['thread'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const list = folder === 'sent' ? sent : replies;
  const meta = list.data?.meta;
  const detailOpen = !!(openReply || openSent);

  const activeFilterChips: { key: string; label: string; onClear: () => void }[] = [];
  if (status) activeFilterChips.push({ key: 'status', label: statusDisplayLabel(status), onClear: () => updateParams({ status: '' }) });
  if (days != null) activeFilterChips.push({ key: 'days', label: daysDisplayLabel(days), onClear: () => updateParams({ days: null }) });
  if (senderId) {
    const senderLabel = senders.data?.find((s) => String(s.id) === senderId)?.email ?? `Mailbox #${senderId}`;
    activeFilterChips.push({ key: 'sender', label: senderLabel, onClear: () => updateParams({ senderId: '' }) });
  }
  if (campaignId) {
    const campaignLabel = campaigns.data?.find((c) => String(c.id) === campaignId)?.name ?? `Campaign #${campaignId}`;
    activeFilterChips.push({ key: 'campaign', label: campaignLabel, onClear: () => updateParams({ campaignId: '' }) });
  }
  if (q) activeFilterChips.push({ key: 'search', label: `“${q}”`, onClear: () => { setSearch(''); updateParams({ search: '' }); } });

  const sheetFilterCount = (status ? 1 : 0) + (days != null ? 1 : 0) + (senderId ? 1 : 0) + (campaignId ? 1 : 0);
  const filtered = activeFilterChips.length > 0;
  const toggleChecked = (id: number, v: boolean) => setChecked((s) => { const n = new Set(s); if (v) n.add(id); else n.delete(id); return n; });

  return (
    <div className="flex h-full min-h-0 bg-[#f2f3f5] p-2.5 sm:p-4">
      <div className="panel-card flex min-h-0 flex-1 overflow-hidden rounded-[23px] bg-white">
      {/* Folders & filters */}
      <aside style={{ width: folderPane.width }} className={cx('shrink-0 flex-col overflow-y-auto px-3 py-3.5 scroll-thin', detailOpen ? 'hidden xl:flex' : 'hidden md:flex')}>
        <button onClick={() => setComposing(true)}
          className="mb-3 flex h-9 items-center justify-center gap-2 rounded-[13px] bg-[#354fe7] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#243dce]">
          <PenSquare className="size-3.5" /> Compose
        </button>
        <nav className="flex flex-col gap-0.5">
          {FOLDERS.map((f) => {
            const Icon = f.icon;
            const active = folder === f.id;
            return (
              <button key={f.id} onClick={() => switchFolder(f.id)}
                className={cx('flex h-9 items-center gap-2.5 rounded-[12px] px-2.5 text-[13px] transition-colors', active ? 'bg-[#e8edff] font-semibold text-[#243fcb]' : 'font-medium text-zinc-600 hover:bg-[#f2f3f5] hover:text-zinc-900')}>
                <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                <span className="flex-1 truncate text-left">{f.label}</span>
                {f.id === 'inbox' && !!counts.data?.unread_inbox && <span className={cx('text-[11.5px] font-semibold', active ? 'text-[#243fcb]' : 'text-[#354fe7]')}>{counts.data.unread_inbox}</span>}
              </button>
            );
          })}
        </nav>
        <div className="px-2 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-[.06em] text-zinc-400">Filters</div>
        <div className="flex flex-col gap-2">
          {folder !== 'sent' && (
            <FilterSelect value={status} onChange={(v) => updateParams({ status: v })} placeholder="Any status" ariaLabel="Status filter">
              <StatusOptions />
            </FilterSelect>
          )}
          <FilterSelect value={days != null ? String(days) : ''} onChange={(v) => updateParams({ days: v ? Number(v) : null })} placeholder="Any time" ariaLabel="Time window filter">
            <DayOptions days={days} />
          </FilterSelect>
          <FilterSelect value={senderId} onChange={(v) => updateParams({ senderId: v })} placeholder="Any mailbox" ariaLabel="Mailbox filter">
            {senders.data?.map((s) => <option key={s.id} value={s.id}>{s.email}</option>)}
          </FilterSelect>
          {folder !== 'sent' && (
            <FilterSelect value={campaignId} onChange={(v) => updateParams({ campaignId: v })} placeholder="Any campaign" ariaLabel="Campaign filter">
              {campaigns.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </FilterSelect>
          )}
          {filtered && (
            <button type="button" onClick={clearFilters} className="flex h-8 items-center gap-1.5 rounded-[11px] px-2.5 text-[12.5px] font-medium text-zinc-500 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900">
              <X className="size-3.5" /> Clear filters
            </button>
          )}
        </div>
      </aside>
      <Resizer pane={folderPane} className={detailOpen ? 'hidden xl:block' : 'hidden md:block'} />

      {/* Thread list */}
      <section style={{ '--list-w': `${listPane.width}px` } as CSSProperties}
        className={cx('min-h-0 w-full flex-col lg:w-[var(--list-w)] lg:shrink-0', detailOpen ? 'hidden lg:flex' : 'flex')}>
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-slate-100 px-3.5">
          {/* Folder switch for small screens */}
          <select aria-label="Folder" className="h-9 rounded-[13px] bg-[#f2f3f5] px-2.5 text-[13px] font-medium text-zinc-900 outline-none md:hidden" value={folder} onChange={(e) => switchFolder(e.target.value as Folder)}>
            {FOLDERS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={folder === 'sent' ? 'Search sent' : 'Search threads'}
              className="h-9 w-full rounded-[13px] bg-[#f2f3f5] pl-8 pr-3 text-[13px] text-zinc-900 outline-none placeholder:text-zinc-400 transition-colors hover:bg-[#e9ebf0] focus:bg-[#f2f3f5] focus-visible:ring-2 focus-visible:ring-[#354fe7]" />
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen(true)}
            aria-label="Filters"
            title="Filters"
            className={cx(
              'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[13px] px-2.5 text-[12.5px] font-medium transition-colors',
              detailOpen ? 'xl:hidden' : 'md:hidden',
              sheetFilterCount > 0 ? 'bg-[#e8edff] text-[#243fcb] hover:bg-[#dce3ff]' : 'bg-[#f2f3f5] text-zinc-700 hover:bg-[#e4e6ec] hover:text-zinc-900',
            )}
          >
            <SlidersHorizontal className="size-3.5" />
            <span>Filters</span>
            {sheetFilterCount > 0 && (
              <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-[#354fe7] px-1 text-[10.5px] font-semibold text-white">
                {sheetFilterCount}
              </span>
            )}
          </button>
          <SyncButton />
          {checked.size > 0 && <span className="shrink-0 text-[12px] text-zinc-600">{checked.size} selected</span>}
          {checked.size > 0 && aiStatus.data?.active && (
            <button onClick={() => resort.mutate([...checked])} disabled={resort.isPending} title="Classify the selected conversations again with AI (your manual labels are kept)"
              className="flex h-8 shrink-0 items-center gap-1 rounded-[11px] bg-[#f2f3f5] px-2 text-[12px] font-medium text-zinc-700 hover:bg-[#e4e6ec] hover:text-zinc-900 disabled:opacity-50">
              <ArrowDownUp className="size-3.5" /> Re-sort
            </button>
          )}
          {meta && meta.total > 0 && <span className="shrink-0 text-[12px] tabular-nums text-zinc-400">{meta.total.toLocaleString()}</span>}
          <IconButton label="Compose" className="md:hidden" onClick={() => setComposing(true)}><PenSquare className="size-4" /></IconButton>
        </div>
        {filtered && (
          <div className="flex flex-wrap items-center gap-1.5 bg-[#f2f3f5]/70 px-3.5 py-2 text-[12px]">
            {activeFilterChips.map((chip) => (
              <span key={chip.key} className="inline-flex max-w-full items-center gap-1 rounded-full bg-white px-2.5 py-0.5 font-medium text-slate-700">
                <span className="truncate">{chip.label}</span>
                <button type="button" onClick={chip.onClear} aria-label={`Remove ${chip.label} filter`} className="rounded-full p-0.5 text-slate-400 hover:bg-[#f2f3f5] hover:text-slate-700">
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <span className="ml-auto flex shrink-0 items-center gap-2 text-slate-500">
              {meta && (
                <span className="tabular-nums">
                  {meta.total.toLocaleString()} {folder === 'sent' ? 'sent' : meta.total === 1 ? 'conversation' : 'conversations'}
                </span>
              )}
              <button type="button" onClick={clearFilters} className="font-medium text-brand-600 hover:text-brand-700 hover:underline">
                Clear
              </button>
            </span>
          </div>
        )}
        <div className="flex-1 overflow-y-auto scroll-thin">
          {list.isLoading ? <Loading /> : !list.data?.data.length ? (
            <EmptyState
              icon={<InboxIcon className="size-5" />}
              title={EMPTY[folder][0]}
              description={filtered ? 'Nothing matches these filters.' : EMPTY[folder][1]}
              action={filtered ? <Button size="sm" onClick={clearFilters}>Clear filters</Button> : undefined}
            />
          ) : folder === 'sent' ? (
            (sent.data?.data ?? []).map((s) => {
              const active = s.latest_reply_id ? openReply === s.latest_reply_id : openSent === s.id;
              return (
                <button key={s.id} onClick={() => (s.latest_reply_id ? select('reply', s.latest_reply_id) : select('sent', s.id))}
                  className={cx(rowClass(active), 'w-full text-left')}>
                  <Avatar seed={s.to_email} name={s.to_email} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-900"><span className="font-normal text-zinc-400">To </span>{s.to_email}</span>
                      <span className="shrink-0 text-[11.5px] text-zinc-400">{fmtRelative(s.sent_at)}</span>
                    </div>
                    <div className="truncate text-[13px] text-zinc-700">{s.subject}</div>
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-400">{s.preview}</span>
                      <Tag>{s.campaign_name ?? (s.kind === 'reply' ? 'Reply' : 'Manual')}</Tag>
                    </div>
                  </div>
                </button>
              );
            })
          ) : (
            (replies.data?.data ?? []).map((r) => {
              const active = openReply === r.id;
              const name = r.from_name || r.from_email;
              const providerTag = r.campaign_name ?? (r.sender_email ? r.sender_email.split('@')[1] : null);
              const isChecked = checked.has(r.id);
              return (
                <div key={r.id} onClick={() => select('reply', r.id)} role="button" tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') select('reply', r.id); }}
                  className={cx(rowClass(active), 'group cursor-pointer')}>
                  {/* Avatar turns into a checkbox on hover, or while anything is selected */}
                  <div className="relative mt-0.5 size-7 shrink-0">
                    <div className={cx('transition-opacity', checked.size > 0 ? 'opacity-0' : 'group-hover:opacity-0')}><Avatar seed={r.from_email} name={name} /></div>
                    <div className={cx('absolute inset-0 flex items-center justify-center transition-opacity', checked.size > 0 ? 'opacity-100' : 'opacity-0 group-hover:opacity-100')}>
                      <Checkbox checked={isChecked} label={`Select ${name}`} onChange={(v) => toggleChecked(r.id, v)} />
                    </div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-1.5">
                      {!r.read && <span className="size-1.5 shrink-0 -translate-y-0.5 rounded-full bg-brand-600" aria-label="Unread" />}
                      <span className={cx('min-w-0 flex-1 truncate text-[13px] text-zinc-900', !r.read ? 'font-semibold' : 'font-medium')}>
                        {name}
                        {r.thread_count > 1 && <span className="ml-1 text-[11.5px] font-normal text-zinc-400">{r.thread_count}</span>}
                      </span>
                      <span className="shrink-0 text-[11.5px] text-zinc-400">{fmtRelative(r.received_at)}</span>
                    </div>
                    <div className={cx('truncate text-[13px]', !r.read ? 'text-zinc-900' : 'text-zinc-700')}>{r.subject || '(no subject)'}</div>
                    <div className="flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-zinc-400">{r.preview}</span>
                      {(r.label ?? r.category) !== 'reply' && <ReplyCategory status={r.label ?? r.category} />}
                      {providerTag && <Tag>{providerTag}</Tag>}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {meta && meta.last_page > 1 && (
          <div className="flex h-11 shrink-0 items-center justify-between border-t border-slate-100 px-3.5 text-[12px] text-zinc-500">
            <span className="tabular-nums">Page {meta.current_page} of {meta.last_page}</span>
            <div className="flex gap-1">
              <IconButton label="Previous page" className="disabled:pointer-events-none disabled:opacity-30" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}><ChevronLeft className="size-4" /></IconButton>
              <IconButton label="Next page" className="disabled:pointer-events-none disabled:opacity-30" disabled={page >= meta.last_page} onClick={() => setPage((p) => p + 1)}><ChevronRight className="size-4" /></IconButton>
            </div>
          </div>
        )}
      </section>
      <Resizer pane={listPane} className="hidden lg:block" />

      {/* Conversation */}
      <section className={cx('min-h-0 min-w-0 flex-1 flex-col', detailOpen ? 'flex' : 'hidden lg:flex')}>
        {openReply ? (
          <Conversation key={openReply} replyId={openReply} onBack={() => select(null)} onDeleted={() => select(null)} />
        ) : openSent ? (
          <SentDetail key={openSent} sentId={openSent} onBack={() => select(null)} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <EmptyState icon={<InboxIcon className="size-5" />} title="Select a conversation" description="Pick a thread on the left to read it and reply." />
          </div>
        )}
      </section>
      </div>

      <Drawer
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Filters"
        subtitle={meta ? `${meta.total.toLocaleString()} ${folder === 'sent' ? 'sent' : meta.total === 1 ? 'conversation' : 'conversations'}` : undefined}
        width="max-w-sm"
      >
        <div className="flex flex-col gap-4 [--control:var(--canvas)]">
          {folder !== 'sent' && (
            <Field label="Status">
              <Select value={status} onChange={(e) => updateParams({ status: e.target.value })}>
                <option value="">Any status</option>
                <StatusOptions />
              </Select>
            </Field>
          )}
          <Field label="Time window">
            <Select value={days != null ? String(days) : ''} onChange={(e) => updateParams({ days: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Any time</option>
              <DayOptions days={days} />
            </Select>
          </Field>
          <Field label="Mailbox">
            <Select value={senderId} onChange={(e) => updateParams({ senderId: e.target.value })}>
              <option value="">Any mailbox</option>
              {senders.data?.map((s) => <option key={s.id} value={s.id}>{s.email}</option>)}
            </Select>
          </Field>
          {folder !== 'sent' && (
            <Field label="Campaign">
              <Select value={campaignId} onChange={(e) => updateParams({ campaignId: e.target.value })}>
                <option value="">Any campaign</option>
                {campaigns.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
            <Button variant="ghost" disabled={!filtered} onClick={clearFilters}>Clear filters</Button>
            <Button variant="primary" onClick={() => setFiltersOpen(false)}>Done</Button>
          </div>
        </div>
      </Drawer>

      <ComposeModal open={composing} onClose={() => setComposing(false)} />
    </div>
  );
}

const rowClass = (active: boolean) => cx(
  'relative flex items-start gap-3 border-b border-slate-100/80 px-4 py-3 transition-colors',
  active ? 'bg-[#eef1ff]/80 before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-[#354fe7]' : 'hover:bg-[#f2f3f5]/60',
);

function Avatar({ seed, name }: { seed: string; name: string }) {
  return <div className={cx('flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white', avatarColor(seed))}>{initials(name)}</div>;
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="max-w-[45%] shrink-0 truncate rounded-full bg-[#f2f3f5] px-2 py-0.5 text-[11px] font-medium text-zinc-600">{children}</span>;
}

function StatusOptions() {
  return (
    <>
      {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      <optgroup label="Category">
        {REPLY_LABELS.filter((l) => l.id !== 'bounce').map((l) => <option key={l.id} value={`label:${l.id}`}>{l.label}</option>)}
      </optgroup>
    </>
  );
}

function DayOptions({ days }: { days: number | null }) {
  return (
    <>
      {days != null && !(DAY_PRESETS as readonly number[]).includes(days) && (
        <option value={String(days)}>{daysDisplayLabel(days)}</option>
      )}
      {DAY_PRESETS.map((d) => <option key={d} value={String(d)}>{daysDisplayLabel(d)}</option>)}
    </>
  );
}

function FilterSelect({ value, onChange, placeholder, ariaLabel, children }: { value: string; onChange: (v: string) => void; placeholder: string; ariaLabel?: string; children: ReactNode }) {
  return (
    <div className="relative flex items-center">
      <select aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)}
        className={cx('h-9 w-full appearance-none truncate rounded-[13px] bg-[#f2f3f5] pl-3 pr-7 py-0 text-[13px] leading-9 outline-none transition-colors hover:bg-[#e4e6ec] focus-visible:ring-2 focus-visible:ring-[#354fe7]', value ? 'font-medium text-zinc-900' : 'text-zinc-500')}>
        <option value="">{placeholder}</option>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-400" />
    </div>
  );
}
