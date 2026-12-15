import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ChevronDown, Download, KeyRound, Plus, RefreshCw, Table2, Users } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { SHOTS, Shot } from '../automations/CompanionGuide.tsx';
import type { CompanionStatus } from '../automations/shared.tsx';
import { Alert, Button, CopyText, EmptyState, Input, Loading, Popover, Select, Toggle, cx, useUi } from '../../components/ui.tsx';
import { InnerPanel, SurfaceCard } from './shared.tsx';
import type { DeviceRow, Overview, RedditSettings } from './types.ts';

/** A browser hit a captcha: the extension asked the person; this says the same in Kinetic, with a way to carry on. */
export function NeedsYou({ device }: { device: DeviceRow }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const go = useMutation({
    mutationFn: () => api.patch(`/api/companion/devices/${device.id}`, { clear_site_pause: 'reddit' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit'] });
      toast('Continuing. If Reddit still blocks this browser, it will ask again.');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  return (
    <div className="mb-4">
      <Alert
        tone="yellow"
        title={`Reddit wants a quick check in ${device.name}`}
        action={
          <Button size="sm" variant="primary" loading={go.isPending} onClick={() => go.mutate()}>
            Continue
          </Button>
        }
      >
        In Chrome, open the red <b>Kinetic</b> tab group (or click the Kinetic notification). If Reddit shows a check there, solve it.
        If there is nothing to solve, click Continue.
      </Alert>
    </div>
  );
}

/** Companion connection status pill + popover for browsers, versions, updates, and inline pairing. */
export function CompanionBadge({ d, compact, onSetup }: { d: Overview; compact?: boolean; onSetup?: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const status = useQuery({
    queryKey: ['automations', 'companion-status'],
    queryFn: () => api.get<{ data: CompanionStatus }>('/api/companion/status').then((r) => r.data),
    staleTime: 30_000,
  });
  const latest = status.data?.extension.version ?? null;
  const devices = status.data?.devices ?? [];
  // Only browsers in use matter: old pairings that are offline shouldn't nag.
  const outdated = !!latest && devices.some((x) => x.online && x.version && x.version !== latest);
  const qc = useQueryClient();
  const { toast, confirm } = useUi();

  const unpair = async (id: number, name: string) => {
    if (
      !(await confirm({
        title: `Remove ${name}?`,
        message: 'This browser stops working for Kinetic. You can pair it again any time.',
        confirmLabel: 'Remove',
        danger: true,
      }))
    ) {
      return;
    }
    await api
      .del(`/api/companion/devices/${id}`)
      .then(() => {
        qc.invalidateQueries({ queryKey: ['automations'] });
        qc.invalidateQueries({ queryKey: ['reddit'] });
      })
      .catch((e) => toast(errorMessage(e), 'error'));
  };

  const online = d.browsers.online;
  const users = online.map((b) => b.reddit_user).filter(Boolean) as string[];
  const label = !d.browsers.paired
    ? compact
      ? 'No browser'
      : 'Companion not set up'
    : !online.length
      ? compact
        ? 'Browser offline'
        : 'Companion offline'
      : compact
        ? 'Browser online'
        : 'Companion connected';

  const tone =
    !d.browsers.paired || !online.length
      ? 'bg-white text-slate-600'
      : outdated
        ? 'bg-amber-50 text-amber-800'
        : 'bg-white text-slate-700';

  return (
    <>
      <button
        ref={ref}
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Companion status and updates"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cx(
          'inline-flex min-h-[36px] items-center gap-2 rounded-[13px] px-3 py-1.5 font-medium transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]',
          tone,
          compact ? 'text-[12.5px]' : 'text-[13px]',
        )}
      >
        {online.length ? (
          <CheckCircle2 className={cx('text-emerald-600', compact ? 'size-3.5' : 'size-4')} />
        ) : (
          <span className="size-2 rounded-full bg-slate-400" />
        )}
        <span>{label}</span>
        {!compact && online.length > 0 && users.length > 0 && (
          <span className="font-normal text-slate-500">as {users.map((u) => `u/${u}`).join(', ')}</span>
        )}
        {outdated && <span className="rounded-full bg-amber-200/80 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">update</span>}
        <ChevronDown className="size-3.5 text-slate-400" />
      </button>

      <Popover
        anchor={ref.current}
        open={open}
        onClose={() => setOpen(false)}
        align="right"
        className="max-h-[80vh] w-[420px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[20px] bg-white p-4 shadow-xl ring-1 ring-black/5 scroll-thin"
      >
        <div className="space-y-3 text-[13px] text-slate-700">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-950">Kinetic Companion</span>
            {latest && <span className="text-slate-500">Latest: v{latest}</span>}
          </div>
          {devices.length ? (
            <div className="space-y-1.5">
              {devices.map((x) => {
                const row = d.devices.find((y) => y.id === x.id);
                return (
                  <div key={x.id} className="flex items-center gap-2 rounded-[12px] bg-[#f2f3f5] px-3 py-2">
                    <span className={cx('size-2 rounded-full', x.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                    <span className="flex-1 truncate font-medium text-slate-900">{row?.name ?? x.name}</span>
                    <span className={cx(x.online && x.version && latest && x.version !== latest ? 'font-medium text-amber-700' : 'text-slate-500')}>
                      {x.version ? `v${x.version}` : ''}
                      {x.online && x.version && latest && x.version !== latest ? ', update' : ''}
                    </span>
                    {!x.online && (
                      <button type="button" onClick={() => void unpair(x.id, row?.name ?? x.name)} className="text-[12px] text-slate-400 hover:text-red-600">
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-slate-500">No browser is set up yet.</p>
          )}
          <div className="rounded-[14px] bg-[#f2f3f5] p-3.5">
            <div className="font-semibold text-slate-950">Update the extension</div>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-slate-600">
              <li>
                Download the latest version and unzip it over the old <b>kinetic-companion</b> folder.
              </li>
              <li>
                Open <CopyText value="chrome://extensions" /> and click the reload arrow on Kinetic Companion.
              </li>
            </ol>
            <div className="mt-2">
              <Shot {...SHOTS.reload} alt="The reload arrow on the Kinetic Companion card" />
            </div>
            {status.data?.extension.available && (
              <a href={status.data.extension.download_url} download className="mt-2 inline-block">
                <Button size="sm" variant="primary" icon={<Download className="size-3.5" />}>
                  Download v{latest}
                </Button>
              </a>
            )}
          </div>
          <PairHere status={status.data} />
          {onSetup && (
            <Button
              size="sm"
              onClick={() => {
                setOpen(false);
                onSetup();
              }}
            >
              Step-by-step setup for another browser
            </Button>
          )}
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
  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [code]);
  const pair = useMutation({
    mutationFn: () => api.post<{ data: { code: string; expires_at: string; kinetic_url: string } }>('/api/companion/pairing-code'),
    onSuccess: (r) => setCode(r.data),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const live = code && Date.parse(code.expires_at) > Date.now();
  return (
    <div className="rounded-[14px] bg-[#f2f3f5] p-3.5">
      <div className="font-semibold text-slate-950">Pair a browser</div>
      <p className="mt-1 text-slate-600">
        In the extension, click <b>Pair with Kinetic</b> and paste these two.
      </p>
      <div className="mt-2 space-y-2">
        <div>
          <div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Kinetic URL</div>
          <CopyText value={code?.kinetic_url ?? status?.kinetic_url ?? window.location.origin} />
        </div>
        <div>
          <div className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Pairing code</div>
          {live ? (
            <div className="flex items-center gap-2">
              <span className="font-mono text-lg font-semibold tracking-[0.2em] text-slate-900">{code.code}</span>
              <CopyText value={code.code} />
            </div>
          ) : (
            <Button size="sm" icon={<KeyRound className="size-3.5" />} loading={pair.isPending} onClick={() => pair.mutate()}>
              {code ? 'Code expired, get a new one' : 'Get a pairing code'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Model and retries for the Reddit section. */
function ModelAndTries({ aiReady, aiHref }: { aiReady: boolean; aiHref: string }) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const q = useQuery({
    queryKey: ['reddit-settings'],
    queryFn: () => api.get('/api/reddit/settings').then((r) => r.data as RedditSettings),
  });
  const save = useMutation({
    mutationFn: (body: { model?: string | null; max_attempts?: number }) => api.put('/api/reddit/settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reddit-settings'] });
      toast('Saved');
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (q.isLoading) {
    return (
      <SurfaceCard className="mb-5">
        <Loading label="Loading Reddit settings…" />
      </SurfaceCard>
    );
  }
  if (q.isError) {
    return (
      <SurfaceCard className="mb-5">
        <Alert
          tone="red"
          title="Could not load Reddit settings"
          action={
            <Button size="sm" onClick={() => void q.refetch()}>
              Retry
            </Button>
          }
        >
          {errorMessage(q.error)}
        </Alert>
      </SurfaceCard>
    );
  }
  const s = q.data;
  if (!s) return null;
  const defaultLabel = s.models.find((m) => m.id === s.default_model)?.label ?? s.default_model ?? 'the workspace default';

  return (
    <div className="mb-5 grid gap-4 lg:grid-cols-2">
      <SurfaceCard className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold text-slate-950">Model</h2>
          {!aiReady && (
            <Link to={aiHref} className="text-[13px] font-semibold text-[#354fe7] hover:underline">
              Connect AI
            </Link>
          )}
        </div>
        <p className="text-[13px] text-slate-600">Judges posts, picks who to answer and writes the replies, for every Reddit reply project.</p>
        <Select aria-label="Model" value={s.model ?? ''} onChange={(e) => save.mutate({ model: e.target.value || null })}>
          <option value="">Workspace default: {defaultLabel}</option>
          {s.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      </SurfaceCard>

      <SurfaceCard className="space-y-2.5">
        <h2 className="text-[16px] font-bold text-slate-950">When a scan finds nothing to review</h2>
        <p className="text-[13px] text-slate-600">Kinetic keeps looking, like a person would: new search wording and more subreddits each time.</p>
        <label className="flex flex-wrap items-center gap-2 text-[14px] text-slate-700">
          <span>Try up to</span>
          <Select aria-label="Tries" className="w-20" value={s.max_attempts} onChange={(e) => save.mutate({ max_attempts: Number(e.target.value) })}>
            {[1, 2, 3, 5, 7, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </Select>
          <span>{s.max_attempts === 1 ? 'time (no retries)' : 'times per scan'}</span>
        </label>
      </SurfaceCard>
    </div>
  );
}

export function SettingsPage({
  d,
  aiHref,
  onAdd,
  onSetup,
}: {
  d: Overview;
  aiHref: string;
  onAdd: () => void;
  onSetup: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const patch = useMutation({
    mutationFn: ({ id, ...body }: { id: number; daily_cap?: number; active?: boolean }) => api.patch(`/api/reddit/accounts/${id}`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reddit'] }),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const check = useMutation({
    mutationFn: () => api.post('/api/reddit/accounts/check'),
    onSuccess: (r) => {
      toast(r.data.checking ? `Checking ${r.data.checking} browser${r.data.checking === 1 ? '' : 's'}…` : 'No browser is online to check.');
      setTimeout(() => qc.invalidateQueries({ queryKey: ['reddit'] }), 8000);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const projectsOf = (accountId: number) => d.projects.filter((p) => p.account_ids.includes(accountId)).map((p) => p.name);
  const noLogin = d.devices.filter((x) => !x.reddit_user);

  return (
    <div>
      <ModelAndTries aiReady={d.ai_ready} aiHref={aiHref} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <SurfaceCard className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-bold tracking-tight text-slate-950">Reddit accounts</h2>
              <p className="mt-0.5 text-[13px] text-slate-600">One Chrome profile per Reddit account, like one mailbox per sender email.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" icon={<RefreshCw className="size-3.5" />} loading={check.isPending} onClick={() => check.mutate()}>
                Check logins
              </Button>
              <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={onAdd}>
                Add account
              </Button>
            </div>
          </div>

          {!d.accounts.length && (
            <InnerPanel>
              <EmptyState
                icon={<Users className="size-5" />}
                title="No Reddit accounts yet"
                description={
                  d.browsers.paired
                    ? 'Log in to Reddit in a paired Chrome profile. Kinetic notices within a minute.'
                    : 'Set up the Companion in a Chrome profile that is logged in to Reddit.'
                }
                action={
                  <Button variant="primary" onClick={d.browsers.paired ? onAdd : onSetup}>
                    {d.browsers.paired ? 'Add account' : 'Set up the Companion'}
                  </Button>
                }
              />
            </InnerPanel>
          )}

          <div className="space-y-2.5">
            {d.accounts.map((a) => {
              const dev = d.devices.find((x) => x.id === a.device?.id);
              const used = projectsOf(a.id);
              return (
                <div key={a.id} className="rounded-[16px] bg-[#f2f3f5] px-4 py-3.5 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <a
                      href={`https://www.reddit.com/user/${a.username}/`}
                      target="_blank"
                      rel="noreferrer"
                      className="font-semibold text-slate-950 hover:text-[#354fe7] hover:underline"
                    >
                      u/{a.username}
                    </a>
                    <span className="flex items-center gap-1.5 text-slate-600">
                      <span className={cx('size-2 rounded-full', dev?.needs_you ? 'bg-amber-500' : a.device?.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                      {a.device ? a.device.name : 'No browser'}
                      {dev?.needs_you ? ' · needs you' : a.device?.online ? '' : ' · offline'}
                    </span>
                    <span className="text-slate-500">{a.posted} posted</span>
                    <span className="ml-auto flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-[13px] text-slate-600">
                        <span>Replies a day</span>
                        <Input
                          type="number"
                          min={0}
                          max={50}
                          className="h-8 w-16"
                          defaultValue={a.daily_cap}
                          onBlur={(e) => Number(e.target.value) !== a.daily_cap && patch.mutate({ id: a.id, daily_cap: Number(e.target.value) })}
                        />
                      </label>
                      <Toggle checked={a.active} onChange={(v) => patch.mutate({ id: a.id, active: v })} label="On" />
                    </span>
                  </div>
                  <div className="mt-1.5 text-[12.5px] text-slate-500">{used.length ? `Posts for ${used.join(', ')}` : 'Posts for any project'}</div>
                </div>
              );
            })}
          </div>

          {noLogin.length > 0 && (
            <div className="pt-2">
              <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">Browsers without a Reddit login</div>
              <div className="space-y-2">
                {noLogin.map((x) => (
                  <div key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[14px] bg-[#f2f3f5] px-4 py-2.5 text-[13px] text-slate-600">
                    <span className={cx('size-2 rounded-full', x.online ? 'bg-emerald-500' : 'bg-slate-300')} />
                    <span className="font-medium text-slate-900">{x.name}</span>
                    <span>{!x.online ? 'Offline' : x.checked ? 'Not logged in to Reddit. Log in there, then click Check logins.' : 'Checking the Reddit login…'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </SurfaceCard>

        <div className="space-y-4">
          <SurfaceCard className="space-y-3 text-[13px] text-slate-600">
            <h3 className="text-[16px] font-bold text-slate-950">How accounts work</h3>
            <ul className="list-disc space-y-1.5 pl-4 leading-relaxed">
              <li>Each Reddit account has its own Chrome profile with the Companion paired and Reddit logged in. Kinetic learns the username by itself.</li>
              <li>Any online profile can read Reddit for scans. Replies are filled only in the profile of the account that posts them — you always click Comment by hand.</li>
              <li>Choose which accounts post for a project in its Offer &amp; style tab. Each account has its own daily limit.</li>
              <li>Two of your accounts never reply in the same thread.</li>
              <li>Use established accounts with a real history. Many subreddits hide comments from new or low-karma accounts.</li>
            </ul>
            <Button size="sm" onClick={onAdd}>
              Show me how to add one
            </Button>
          </SurfaceCard>

          <SurfaceCard className="space-y-2">
            <div className="flex items-center gap-2 text-[14px] font-bold text-slate-950">
              <Table2 className="size-4 text-[#354fe7]" />
              Reddit exports
            </div>
            <p className="text-[13px] text-slate-600">
              Export Reddit posts, comments, or user profiles directly into Kinetic tables.
            </p>
            <Link to="/automations/catalogue" className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#354fe7] hover:underline">
              Open Reddit exports <ArrowRight className="size-3.5" />
            </Link>
          </SurfaceCard>
        </div>
      </div>
    </div>
  );
}
