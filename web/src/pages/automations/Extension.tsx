import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Chrome, Download, KeyRound, Lock, Monitor, Pause, Play, Puzzle, Trash2, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtRelative } from '../../lib/format.ts';
import { Alert, Badge, Button, Card, CopyText, Drawer, EmptyState, Loading, cx, useUi } from '../../components/ui.tsx';
import { useCompanionStatus, type Device } from './shared.tsx';
import { CompanionGuide } from './CompanionGuide.tsx';

/** Quick browser pairing drawer opened from the Automations header or a browser task. */
export function PairBrowserDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const qc = useQueryClient();
  const { toast } = useUi();
  const status = useCompanionStatus(open ? 4_000 : 15_000);
  const [code, setCode] = useState<{ code: string; expires_at: string; kinetic_url: string } | null>(null);
  const [guide, setGuide] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const startDevices = useRef<number | null>(null);

  useEffect(() => {
    if (!open) {
      setCode(null);
      startDevices.current = null;
      return;
    }
    if (status.data && startDevices.current === null) {
      startDevices.current = status.data.devices.length;
    } else if (status.data && startDevices.current !== null && status.data.devices.length > startDevices.current) {
      startDevices.current = status.data.devices.length;
      void qc.invalidateQueries({ queryKey: ['automations'] });
      toast('Browser paired');
    }
  }, [open, status.data, qc, toast]);

  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [code]);

  const pair = useMutation({
    mutationFn: () => api.post<{ data: { code: string; expires_at: string; kinetic_url: string } }>('/api/companion/pairing-code'),
    onSuccess: (r) => { setCode(r.data); setNow(Date.now()); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const left = code ? Math.max(0, Math.round((Date.parse(code.expires_at) - now) / 1000)) : 0;
  const s = status.data;
  const devices = s?.devices ?? [];
  const online = !!s?.online;
  const paused = !!s?.paused;

  return (
    <>
      <CompanionGuide open={guide} onClose={() => setGuide(false)} />
      <Drawer
        open={open}
        onClose={onClose}
        width="max-w-lg"
        title="Chrome Companion"
        subtitle="Browser tasks run through your paired Chrome session."
        actions={s ? (
          paused
            ? <Badge tone="yellow">Paused</Badge>
            : devices.length
              ? <Badge tone={online ? 'green' : 'gray'} dot>{online ? 'Online' : 'Offline'}</Badge>
              : <Badge tone="gray">Not paired</Badge>
        ) : undefined}
      >
        {status.isLoading ? (
          <Loading label="Checking paired browsers…" />
        ) : status.isError || !s ? (
          <Alert
            tone="red"
            title="Could not load browser status"
            action={<Button size="sm" onClick={() => void status.refetch()}>Retry</Button>}
          >
            {status.error ? errorMessage(status.error) : 'Try again in a moment.'}
          </Alert>
        ) : (
          <div className="space-y-5 text-[13.5px]">
            {paused && (
              <Alert
                tone="yellow"
                title="All automations are paused"
                action={<Link to="/automations/limits" onClick={onClose} className="shrink-0 text-[13px] font-medium underline">Limits &amp; safety</Link>}
              >
                Browser tasks stay paused until global pause is turned off.
              </Alert>
            )}

            {me?.team?.name && (
              <div className="flex items-center gap-3 rounded-[13px] bg-[#f2f3f5] px-4 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-white text-slate-700">
                  <Monitor className="size-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-slate-500">Workspace</div>
                  <div className="truncate font-semibold text-slate-900">{me.team.name}</div>
                </div>
              </div>
            )}

            <div className="space-y-4 rounded-[13px] bg-[#f2f3f5] p-4">
              <div className="flex items-start gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[12px] font-semibold text-white">1</span>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900">Install Chrome Companion</div>
                  <p className="mt-0.5 text-[13px] text-slate-600">
                    Load the extension in Chrome, Edge, Brave, or Arc. Kinetic never sees your passwords or cookies.
                  </p>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {s.extension.available ? (
                      <a href={s.extension.download_url} download className="inline-flex">
                        <Button size="sm" variant="primary" icon={<Download className="size-3.5" />}>
                          Download{s.extension.version ? ` v${s.extension.version}` : ''}
                        </Button>
                      </a>
                    ) : (
                      <span className="text-[12.5px] text-amber-800">Extension build not found on server.</span>
                    )}
                    <Button size="sm" onClick={() => setGuide(true)}>Step-by-step guide</Button>
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200/80 pt-4">
                <div className="flex items-start gap-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[12px] font-semibold text-white">2</span>
                  <div className="min-w-0 flex-1 space-y-3">
                    <div>
                      <div className="font-semibold text-slate-900">Pair with this workspace</div>
                      <p className="mt-0.5 text-[13px] text-slate-600">
                        Open Companion settings in Chrome and paste the Kinetic URL and pairing code.
                      </p>
                    </div>
                    <div>
                      <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Kinetic URL</div>
                      <CopyText value={code?.kinetic_url ?? s.kinetic_url} className="bg-white" />
                    </div>
                    <div>
                      <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Pairing code</div>
                      {isViewer ? (
                        <div className="flex items-center gap-2 rounded-[10px] bg-white px-3 py-2 text-[12.5px] text-slate-600">
                          <Lock className="size-3.5 shrink-0 text-amber-600" />
                          <span>Read-only access — ask an Editor or Admin to generate a pairing code.</span>
                        </div>
                      ) : code && left > 0 ? (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-lg font-semibold tracking-[0.18em] text-slate-900">{code.code}</span>
                          <CopyText value={code.code} className="bg-white" />
                          <span className="text-[12px] text-slate-500">
                            expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                          </span>
                        </div>
                      ) : (
                        <Button
                          variant="primary"
                          icon={<KeyRound className="size-4" />}
                          loading={pair.isPending}
                          onClick={() => pair.mutate()}
                        >
                          {code ? 'Code expired — generate new code' : 'Generate pairing code'}
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {devices.length > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-slate-900">Paired browsers ({devices.length})</h3>
                  {online && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] font-medium text-emerald-700">
                      <CheckCircle2 className="size-3.5" /> Ready for browser tasks
                    </span>
                  )}
                </div>
                {devices.map((d) => (
                  <DeviceCard
                    key={d.id}
                    d={d}
                    isViewer={isViewer}
                    compact
                    onChange={() => void qc.invalidateQueries({ queryKey: ['automations'] })}
                  />
                ))}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 pt-4">
              <Link
                to="/automations/extension"
                onClick={onClose}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#354fe7] hover:underline"
              >
                <Puzzle className="size-4" />
                Full extension setup &amp; safety details
                <ArrowRight className="size-3.5" />
              </Link>
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        )}
      </Drawer>
    </>
  );
}

/** Install + pairing page for the Kinetic Companion browser extension. */
export function Extension() {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const status = useCompanionStatus();
  const qc = useQueryClient();
  const { toast } = useUi();
  const [code, setCode] = useState<{ code: string; expires_at: string; kinetic_url: string } | null>(null);
  const [guide, setGuide] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!code) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [code]);
  const left = code ? Math.max(0, Math.round((Date.parse(code.expires_at) - now) / 1000)) : 0;

  const pair = useMutation({
    mutationFn: () => api.post<{ data: { code: string; expires_at: string; kinetic_url: string } }>('/api/companion/pairing-code'),
    onSuccess: (r) => { setCode(r.data); setNow(Date.now()); },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (status.isLoading) return <Loading />;
  const s = status.data;
  if (status.isError || !s) {
    return (
      <Alert tone="red" title="Could not load the extension status" action={<Button size="sm" onClick={() => void status.refetch()}>Retry</Button>}>
        {status.error ? errorMessage(status.error) : 'Try again in a moment.'}
      </Alert>
    );
  }

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[1fr_380px]">
      <CompanionGuide open={guide} onClose={() => setGuide(false)} />
      <div className="min-w-0 space-y-5">
        <Card className="min-w-0">
          <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h3 className="text-[16px] font-semibold tracking-tight text-slate-900">Install Kinetic Companion</h3>
              <p className="mt-0.5 text-[13.5px] text-slate-500">A Chrome extension that runs browser automations inside your own logged-in browser, at human pace. Kinetic never sees your passwords or cookies.</p>
            </div>
            <Button variant="primary" className="w-fit shrink-0" onClick={() => setGuide(true)}>Show me step by step</Button>
          </div>
          <ol className="space-y-5 text-[13.5px]">
            <Step n={1} title="Download the extension">
              {s.extension.available
                ? <div className="flex flex-wrap items-center gap-2.5"><a href={s.extension.download_url} download className="max-w-full"><Button variant="primary" className="h-auto min-h-9 max-w-full whitespace-normal py-1.5" icon={<Download className="size-4 shrink-0" />}>Download extension</Button></a><span className="break-all font-mono text-xs text-slate-500">kinetic-companion.zip{s.extension.version ? ` (v${s.extension.version})` : ''}</span></div>
                : <Alert tone="yellow">The extension hasn't been built on this server yet. Run <code className="break-all rounded bg-white/70 px-1">npm run build:extension</code> and reload.</Alert>}
            </Step>
            <Step n={2} title="Load it in Chrome (or Edge, Brave, Arc)">
              Unzip the file, open <CopyText value="chrome://extensions" />, switch on <b>Developer mode</b> (top right), then click <b>Load unpacked</b> and pick the unzipped folder — or simply drag the zip onto that page.
            </Step>
            <Step n={3} title="Pair it with this workspace">
              Open the extension's options (click its icon → <i>Settings</i>), paste the Kinetic URL and the pairing code below, and press <b>Pair</b>.
              <div className="mt-3 rounded-[13px] bg-[#f2f3f5] p-4">
                <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Kinetic URL</div>
                <CopyText value={code?.kinetic_url ?? s.kinetic_url} className="bg-white" />
                <div className="mb-1 mt-3.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Pairing code</div>
                {isViewer ? (
                  <div className="flex items-center gap-2 rounded-[10px] bg-white px-3 py-2 text-[12.5px] text-slate-600">
                    <Lock className="size-3.5 shrink-0 text-amber-600" />
                    <span>Read-only access — ask an Editor or Admin to generate a pairing code.</span>
                  </div>
                ) : code && left > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                    <span className="font-mono text-xl font-semibold tracking-[0.2em] text-slate-900 sm:text-2xl">{code.code}</span>
                    <CopyText value={code.code} className="bg-white" />
                    <span className="text-[12px] text-slate-500">expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</span>
                  </div>
                ) : (
                  <Button className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left" icon={<KeyRound className="size-4 shrink-0" />} loading={pair.isPending} onClick={() => pair.mutate()}>{code ? 'Code expired — new code' : 'Generate pairing code'}</Button>
                )}
                <p className="mt-2.5 text-[12px] text-slate-500">Or paste an API token from Developers → Developer API instead of a code.</p>
              </div>
            </Step>
            <Step n={4} title="Stay logged in">
              Keep the browser open and logged in to LinkedIn (and Instagram, X, Facebook, or Reddit if you use them). The extension uses a background tab, waits between actions and stops on any warning page.
            </Step>
          </ol>
        </Card>
        <Alert tone="blue" title="How it stays safe">
          Every task is handed out by Kinetic one at a time, inside your working hours and within your daily/weekly limits, with randomised delays.
          If a site shows a captcha, a checkpoint or a rate-limit page, the extension stops, pauses that site and tells Kinetic.
        </Alert>
      </div>

      <div className="min-w-0 space-y-3">
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-[15px] font-semibold tracking-tight text-slate-900">Paired browsers</h3>
          <Badge tone={s.online ? 'green' : 'gray'} dot>{s.online ? 'Online' : 'Offline'}</Badge>
        </div>
        {!s.devices.length ? (
          <div className="rounded-[23px] bg-white">
            <EmptyState icon={<Chrome className="size-5" />} title="No browser paired" description="Install the extension and pair it to start running browser automations." />
          </div>
        ) : (
          s.devices.map((d) => <DeviceCard key={d.id} d={d} isViewer={isViewer} onChange={() => void qc.invalidateQueries({ queryKey: ['automations'] })} />)
        )}
      </div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[12px] font-semibold text-white">{n}</span>
      <div className="min-w-0 flex-1"><div className="mb-1 font-semibold text-slate-900">{title}</div><div className="break-words text-slate-600">{children}</div></div>
    </li>
  );
}

const SITES = ['linkedin', 'instagram', 'x', 'facebook', 'whatsapp'];

function DeviceCard({ d, isViewer, compact, onChange }: { d: Device; isViewer: boolean; compact?: boolean; onChange: () => void }) {
  const { toast, confirm } = useUi();
  const patch = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.patch(`/api/companion/devices/${d.id}`, body),
    onSuccess: () => onChange(),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  const unpair = async () => {
    if (!(await confirm({ title: `Unpair ${d.name}?`, message: 'Its token is revoked and it stops taking tasks. You can pair it again any time.', confirmLabel: 'Unpair', danger: true }))) return;
    try { await api.del(`/api/companion/devices/${d.id}`); toast('Unpaired'); onChange(); } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const pauses = Object.entries(d.site_pauses ?? {}).filter(([, until]) => until && Date.parse(until) > Date.now());
  return (
    <div className={cx('min-w-0 text-[13px]', compact ? 'rounded-[13px] bg-[#f2f3f5] p-3.5' : 'rounded-[23px] bg-white p-5')}>
      <div className="flex items-center gap-2">
        <span className={cx('size-2 shrink-0 rounded-full', d.online ? 'bg-emerald-500' : 'bg-slate-300')} />
        <span className="min-w-0 flex-1 truncate font-semibold text-slate-900">{d.name}</span>
        {d.paused && <Badge tone="yellow">Paused</Badge>}
      </div>
      <div className="mt-1 text-[12px] text-slate-500">{d.version ? `v${d.version} · ` : ''}seen {fmtRelative(d.last_seen_at)}</div>
      {d.current_task && <div className="mt-2 rounded-[10px] bg-blue-50 px-2.5 py-1.5 text-[12px] text-blue-800">Running: {d.current_task.job_name ?? d.current_task.kind}</div>}
      <div className="mt-2.5 flex flex-wrap gap-1">
        {SITES.map((site) => <Badge key={site} tone={d.accounts?.[site] ? 'green' : 'gray'}>{site}{d.accounts?.[site] ? ' ✓' : ''}</Badge>)}
      </div>
      {pauses.map(([site, until]) => (
        <div key={site} className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[10px] bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-800">
          <span className="min-w-0 flex-1">{site} paused by a safety stop until {fmtRelative(until)}</span>
          {!isViewer && (
            <button type="button" onClick={() => patch.mutate({ clear_site_pause: site })} className="inline-flex shrink-0 items-center gap-0.5 font-medium hover:underline">
              <X className="size-3" />Clear
            </button>
          )}
        </div>
      ))}
      {d.last_error && <div className="mt-2 break-words text-[12px] text-red-600">{d.last_error}</div>}
      {!isViewer && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" loading={patch.isPending} icon={d.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />} onClick={() => patch.mutate({ paused: !d.paused })}>{d.paused ? 'Resume' : 'Pause'}</Button>
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => void unpair()}>Unpair</Button>
        </div>
      )}
    </div>
  );
}
