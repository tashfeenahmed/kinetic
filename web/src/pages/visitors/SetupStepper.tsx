import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Code2, Copy, Globe, Radio, RefreshCw } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtRelative } from '../../lib/format.ts';
import { Alert, Button, Field, Input, Textarea, cx, useUi } from '../../components/ui.tsx';
import { trackingSetupPath, type GtmKeyInfo, type Site, type Tracking } from './types.ts';

const STEPS = [
  { id: 0, title: 'Connect a site', desc: 'Confirm the tracking URL and website domain', icon: Globe },
  { id: 1, title: 'Install snippet', desc: 'Add one small script inside <head>', icon: Code2 },
  { id: 2, title: 'Verify traffic', desc: 'Check the install or wait for a real visit', icon: Radio },
] as const;

interface SetupStepperProps {
  tracking?: Tracking;
  initialSite?: Site | null;
  onComplete: () => void;
  onCancel?: () => void;
}

export function SetupStepper({ tracking, initialSite = null, onComplete, onCancel }: SetupStepperProps) {
  const { me } = useAuth();
  const { toast } = useUi();
  const qc = useQueryClient();
  const location = useLocation();

  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const canWrite = !isViewer;
  const trackingSetupTo = trackingSetupPath(location.pathname, location.search);

  const [step, setStep] = useState<number>(initialSite ? 1 : 0);
  const [site, setSite] = useState<Site | null>(initialSite);
  const [domain, setDomain] = useState(initialSite?.domain ?? '');
  const [keyPages, setKeyPages] = useState((initialSite?.key_pages ?? ['/pricing', '/demo', '/contact']).join('\n'));
  const [showKeyPages, setShowKeyPages] = useState(false);
  const [trackingUrl, setTrackingUrl] = useState(tracking?.url ?? '');
  const [trackingTouched, setTrackingTouched] = useState(false);
  const [copied, setCopied] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{ ok: boolean; detail: string } | null>(null);

  const trackingKeyQuery = useQuery({
    queryKey: ['visitors', 'tracking-key'],
    queryFn: async () => {
      const rows = await api.get<GtmKeyInfo[]>('/api/gtm/keys');
      return rows.find((k) => k.key === 'TRACKING_PUBLIC_URL') ?? null;
    },
    staleTime: 60_000,
  });

  // Poll sites on step 3 so a real browser visit or updated snippet shows up automatically.
  const liveSitesQuery = useQuery({
    queryKey: ['visitors', 'sites'],
    queryFn: () => api.get<{ data: Site[]; tracking: Tracking }>('/api/visitors/sites'),
    enabled: !!site,
    refetchInterval: step === 2 ? 5000 : false,
  });

  useEffect(() => {
    if (!trackingTouched && tracking?.url) {
      setTrackingUrl(tracking.url);
    }
  }, [tracking?.url, trackingTouched]);

  const liveSite = useMemo(() => {
    if (!site) return null;
    return liveSitesQuery.data?.data.find((s) => s.id === site.id) ?? site;
  }, [liveSitesQuery.data, site]);

  const liveTracking = liveSitesQuery.data?.tracking ?? tracking;
  const fromEnv = !!trackingKeyQuery.data?.fromEnv;
  const canEditTrackingUrl = isAdmin && !fromEnv;

  const trimmedTracking = trackingUrl.trim().replace(/\/+$/, '');
  const trackingChanged = canEditTrackingUrl && trackingTouched && trimmedTracking !== (liveTracking?.url ?? '').replace(/\/+$/, '');

  const trackingUrlError = useMemo(() => {
    if (!trackingChanged || !trimmedTracking) return '';
    try {
      const parsed = new URL(trimmedTracking);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'Enter a full URL starting with https://';
      }
      return '';
    } catch {
      return 'Enter a valid URL such as https://track.yourdomain.com';
    }
  }, [trackingChanged, trimmedTracking]);

  const connectMutation = useMutation({
    mutationFn: async () => {
      if (trackingChanged) {
        await api.put('/api/gtm/keys', { TRACKING_PUBLIC_URL: trimmedTracking || null });
      }
      const parsedPages = keyPages
        .split(/[\n,]/)
        .map((p) => p.trim())
        .filter(Boolean);
      const body = { domain: domain.trim(), key_pages: parsedPages.length ? parsedPages : undefined };
      const saved = site
        ? await api.patch<Site>(`/api/visitors/sites/${site.id}`, body)
        : await api.post<Site>('/api/visitors/sites', body);
      return saved;
    },
    onSuccess: async (saved) => {
      setSite(saved);
      setDomain(saved.domain);
      setVerifyResult(null);
      await qc.invalidateQueries({ queryKey: ['visitors'] });
      setStep(1);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const verifyMutation = useMutation({
    mutationFn: (id: number) => api.post<{ ok: boolean; detail: string }>(`/api/visitors/sites/${id}/verify`),
    onSuccess: (res) => {
      setVerifyResult(res);
      toast(res.detail, res.ok ? 'success' : 'info');
      void qc.invalidateQueries({ queryKey: ['visitors'] });
    },
    onError: (e) => {
      const msg = errorMessage(e);
      setVerifyResult({ ok: false, detail: msg });
      toast(msg, 'error');
    },
  });

  const copySnippet = async () => {
    if (!liveSite?.snippet) return;
    try {
      await navigator.clipboard.writeText(liveSite.snippet);
      setCopied(true);
      toast('Snippet copied');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      toast('Could not copy automatically — select and copy the snippet manually.', 'error');
    }
  };

  const hasTraffic = !!liveSite?.last_hit_at;
  const isVerified = !!liveSite?.verified_at;
  const currentStepMeta = STEPS[step] ?? STEPS[0];

  return (
    <section
      aria-label="Website visitor setup"
      className="grid overflow-hidden rounded-[23px] bg-white lg:grid-cols-[1.25fr_0.75fr]"
    >
      {/* Active step panel */}
      <div className="flex flex-col justify-between p-6 sm:p-8">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-slate-500">Step {step + 1} of 3</span>
            {onCancel && (
              <Button size="sm" variant="ghost" onClick={onCancel}>
                Back to visitors
              </Button>
            )}
          </div>
          <h2 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900">
            {currentStepMeta.title}
          </h2>

          {isViewer && (
            <div className="mt-4">
              <Alert tone="blue" title="Read-only workspace access">
                Viewers cannot connect websites or change tracking settings. Ask a workspace admin or editor to finish setup.
              </Alert>
            </div>
          )}

          {step === 0 && (
            <div className="mt-4 space-y-4">
              <p className="text-[14px] leading-relaxed text-slate-600">
                Use a public HTTPS address so visitors’ browsers can reach Kinetic, then enter the website domain you want to track.
              </p>

              <Field
                label="Website domain"
                hint="Subdomains (www, app, docs…) are included automatically. Email links to this domain identify leads who click through."
              >
                <Input
                  value={domain}
                  disabled={!canWrite || connectMutation.isPending}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="yourdomain.com"
                  autoComplete="off"
                />
              </Field>

              <Field
                label="Public tracking URL"
                error={trackingUrlError || undefined}
                hint={
                  fromEnv
                    ? 'Set via TRACKING_PUBLIC_URL in .env — edit your environment configuration to change it.'
                    : isAdmin
                      ? 'Public HTTPS address for this Kinetic instance (e.g. a Cloudflare Tunnel). A localhost address only works on this computer.'
                      : 'Only workspace admins can change the public tracking URL. Ask an admin to update it in Integrations.'
                }
              >
                <Input
                  value={trackingUrl}
                  disabled={!canEditTrackingUrl || connectMutation.isPending}
                  invalid={!!trackingUrlError}
                  onChange={(e) => {
                    setTrackingTouched(true);
                    setTrackingUrl(e.target.value);
                  }}
                  placeholder="https://track.yourdomain.com"
                  autoComplete="off"
                />
              </Field>

              {liveTracking && (!liveTracking.reachable || !liveTracking.https) && !trackingChanged && (
                <Alert
                  tone="yellow"
                  title={!liveTracking.reachable ? 'Tracking URL is only reachable locally' : 'Tracking URL is not HTTPS'}
                  action={
                    isAdmin ? (
                      <Link
                        to={trackingSetupTo}
                        className="whitespace-nowrap rounded-[13px] bg-white px-3 py-1.5 text-[13px] font-medium text-amber-900 hover:bg-amber-100/60"
                      >
                        Open Integrations
                      </Link>
                    ) : undefined
                  }
                >
                  {liveTracking.problem}
                </Alert>
              )}

              <div>
                <button
                  type="button"
                  onClick={() => setShowKeyPages((v) => !v)}
                  className="text-[13px] font-medium text-[#354fe7] hover:underline"
                >
                  {showKeyPages ? 'Hide high-intent key pages' : 'Customize high-intent key pages'}
                </button>
                {showKeyPages && (
                  <div className="mt-2.5">
                    <Field
                      label="Key pages"
                      hint="One path per line. Views of these pages weigh most in the intent score. Use a trailing * for prefixes (e.g. /docs*)."
                    >
                      <Textarea
                        rows={3}
                        disabled={!canWrite || connectMutation.isPending}
                        value={keyPages}
                        onChange={(e) => setKeyPages(e.target.value)}
                      />
                    </Field>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 1 && liveSite && (
            <div className="mt-4 space-y-4">
              <p className="text-[14px] leading-relaxed text-slate-600">
                Add this script inside the <code className="rounded bg-[#f2f3f5] px-1.5 py-0.5 text-[12.5px] text-slate-800">&lt;head&gt;</code> on every page of <strong className="font-semibold text-slate-900">{liveSite.domain}</strong>. It is ~2 KB, sets no third-party cookies, and uses first-party storage only.
              </p>

              <div className="rounded-[16px] bg-[#f2f3f5] p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-slate-500">Install snippet · {liveSite.domain}</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={copied ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                    onClick={copySnippet}
                  >
                    {copied ? 'Copied' : 'Copy snippet'}
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded-[13px] bg-slate-900 p-3.5 font-mono text-[12.5px] leading-relaxed text-slate-100 scroll-thin">
                  <code>{liveSite.snippet}</code>
                </pre>
                <p className="mt-2.5 text-[12.5px] text-slate-600">
                  Optional: call <code className="rounded bg-white px-1 py-0.5 text-slate-800">kinetic.identify(email)</code> on form submit, add <code className="rounded bg-white px-1 py-0.5 text-slate-800">data-kinetic-identify</code> to a form, or tag key buttons with <code className="rounded bg-white px-1 py-0.5 text-slate-800">data-kinetic="Book demo"</code>.
                </p>
              </div>

              {liveTracking && (!liveTracking.reachable || !liveTracking.https) && (
                <Alert tone="yellow" title="Public HTTPS URL recommended">
                  Your snippet currently points to <code className="rounded bg-amber-100 px-1">{liveTracking.url}</code>. Public HTTPS websites require an HTTPS tracking URL before browsers will load the script.
                </Alert>
              )}
            </div>
          )}

          {step === 2 && liveSite && (
            <div className="mt-4 space-y-4">
              <p className="text-[14px] leading-relaxed text-slate-600">
                Publish your change, then open <strong className="font-semibold text-slate-900">{liveSite.domain}</strong> in a browser or run an install check below. Kinetic listens for real page views automatically.
              </p>

              <div className="rounded-[16px] bg-[#f2f3f5] p-4">
                <div className="flex items-start gap-3">
                  <span
                    className={cx(
                      'mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[12px]',
                      hasTraffic
                        ? 'bg-emerald-100 text-emerald-700'
                        : isVerified
                          ? 'bg-[#eef1ff] text-[#354fe7]'
                          : 'bg-amber-100 text-amber-700',
                    )}
                  >
                    {hasTraffic ? (
                      <CheckCircle2 className="size-4" />
                    ) : (
                      <Radio className={cx('size-4', !isVerified && 'animate-pulse')} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-semibold text-slate-900">
                      {hasTraffic
                        ? 'Traffic received'
                        : isVerified
                          ? 'Snippet found in page HTML'
                          : 'Waiting for a real visit or install check'}
                    </div>
                    <p className="mt-0.5 text-[13px] text-slate-600">
                      {hasTraffic
                        ? `Last event received ${fmtRelative(liveSite.last_hit_at)} on ${liveSite.domain}.`
                        : isVerified
                          ? `Verified on ${liveSite.domain}. Open the site in a real browser to record your first session.`
                          : `Checking ${liveSite.domain} every 5 seconds for your first real page view.`}
                    </p>
                  </div>
                </div>
              </div>

              {verifyResult && (
                <Alert
                  tone={verifyResult.ok ? 'green' : 'yellow'}
                  title={verifyResult.ok ? 'Install verified' : 'Snippet not detected yet'}
                >
                  {verifyResult.detail}
                </Alert>
              )}
            </div>
          )}
        </div>

        {/* Step footer actions */}
        <div className="mt-7 flex flex-wrap items-center gap-2.5 pt-2">
          {step > 0 && (
            <Button
              variant="secondary"
              icon={<ArrowLeft className="size-4" />}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              Back
            </Button>
          )}

          {step === 0 && (
            <Button
              variant="primary"
              disabled={!canWrite || !domain.trim() || !!trackingUrlError}
              loading={connectMutation.isPending}
              icon={<ArrowRight className="size-4" />}
              onClick={() => connectMutation.mutate()}
            >
              {site ? 'Update & view snippet' : 'Save & get snippet'}
            </Button>
          )}

          {step === 1 && (
            <Button
              variant="primary"
              icon={<ArrowRight className="size-4" />}
              onClick={() => setStep(2)}
            >
              I’ve added it
            </Button>
          )}

          {step === 2 && liveSite && (
            <>
              {canWrite && (
                <Button
                  variant={hasTraffic || isVerified ? 'secondary' : 'primary'}
                  icon={<RefreshCw className="size-4" />}
                  loading={verifyMutation.isPending}
                  onClick={() => verifyMutation.mutate(liveSite.id)}
                >
                  Verify install
                </Button>
              )}
              <Button
                variant={hasTraffic || isVerified || !canWrite ? 'primary' : 'secondary'}
                icon={<ArrowRight className="size-4" />}
                onClick={onComplete}
              >
                {hasTraffic ? 'View visitors' : 'Open visitors dashboard'}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Right-hand step progress panel (gray inset inside white card) */}
      <div className="p-4 sm:p-6 lg:pl-0">
        <div className="flex h-full flex-col justify-between rounded-[18px] bg-[#f2f3f5] p-5">
          <div>
            <div className="mb-3 text-[12px] font-semibold uppercase tracking-wide text-slate-500">
              Setup checklist
            </div>
            <ol className="space-y-2.5">
              {STEPS.map((item) => {
                const Icon = item.icon;
                const completed = item.id < step || (item.id === 2 && hasTraffic);
                const active = item.id === step;
                const clickable = item.id === 0 || (!!liveSite && item.id <= 2);

                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={!clickable}
                      onClick={() => clickable && setStep(item.id)}
                      aria-current={active ? 'step' : undefined}
                      className={cx(
                        'flex w-full items-start gap-3 rounded-[14px] p-3 text-left transition-colors',
                        active
                          ? 'bg-white shadow-xs'
                          : clickable
                            ? 'hover:bg-white/60'
                            : 'cursor-default opacity-70',
                      )}
                    >
                      <span
                        className={cx(
                          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[10px]',
                          completed
                            ? 'bg-emerald-100 text-emerald-700'
                            : active
                              ? 'bg-[#eef1ff] text-[#354fe7]'
                              : 'bg-white text-slate-500',
                        )}
                      >
                        {completed ? <Check className="size-4" /> : <Icon className="size-4" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cx('block text-[13.5px] font-semibold', active ? 'text-slate-900' : 'text-slate-800')}>
                          {item.title}
                        </span>
                        <span className="mt-0.5 block text-[12.5px] leading-snug text-slate-500">
                          {item.desc}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="mt-6 rounded-[14px] bg-white/80 p-3.5 text-[12.5px] leading-relaxed text-slate-600">
            <span className="font-semibold text-slate-900">Privacy-friendly by default.</span>{' '}
            No third-party cookies, residential ISPs and bots are filtered out, and Do Not Track / GPC can be enforced in Settings.
          </div>
        </div>
      </div>
    </section>
  );
}
