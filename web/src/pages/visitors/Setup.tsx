import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CheckCircle2, Copy, Globe, Link2, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { fmtRelative } from '../../lib/format.ts';
import {
  Alert, Badge, Button, Card, EmptyState, Field, Input, Loading, Modal, Select, Textarea, Toggle, useUi,
} from '../../components/ui.tsx';
import { BrandIcon } from '../../components/BrandIcon.tsx';
import { useGtmTables } from '../../gtm/lib/queries';
import { trackingSetupPath, type GtmKeyInfo, type Site, type Tracking, type VisitorSettings } from './types.ts';

export function SitesPanel({
  tracking,
  onStartSetup,
}: {
  tracking?: Tracking;
  onStartSetup?: (site?: Site | null) => void;
}) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const { toast, confirm } = useUi();
  const location = useLocation();
  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const canWrite = !isViewer;

  const sites = useQuery({
    queryKey: ['visitors', 'sites'],
    queryFn: () => api.get<{ data: Site[]; tracking: Tracking }>('/api/visitors/sites'),
  });

  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Site | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const refresh = () => qc.invalidateQueries({ queryKey: ['visitors'] });

  const verify = useMutation({
    mutationFn: (id: number) => api.post<{ ok: boolean; detail: string }>(`/api/visitors/sites/${id}/verify`),
    onSuccess: (r) => {
      toast(r.detail, r.ok ? 'success' : 'error');
      void refresh();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const remove = async (s: Site) => {
    if (
      !(await confirm({
        title: `Stop tracking ${s.domain}?`,
        message: 'Its sessions and events are deleted. Company and person totals are kept.',
        confirmLabel: 'Remove site',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.del(`/api/visitors/sites/${s.id}`);
      toast('Site removed');
      void refresh();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const copySnippet = async (s: Site) => {
    try {
      await navigator.clipboard.writeText(s.snippet);
      setCopiedId(s.id);
      toast('Snippet copied');
      window.setTimeout(() => setCopiedId((prev) => (prev === s.id ? null : prev)), 1800);
    } catch {
      toast('Could not copy automatically — select and copy the snippet manually.', 'error');
    }
  };

  if (sites.isLoading) return <Loading label="Loading tracked sites…" />;
  if (sites.isError) {
    return (
      <Alert
        tone="red"
        title="Couldn’t load tracked sites"
        action={<Button size="sm" onClick={() => void sites.refetch()}>Retry</Button>}
      >
        {errorMessage(sites.error)}
      </Alert>
    );
  }

  const list = sites.data?.data ?? [];
  const liveTracking = sites.data?.tracking ?? tracking;
  const trackingSetupTo = trackingSetupPath(location.pathname, location.search);

  return (
    <div className="space-y-4">
      {isViewer && (
        <Alert tone="blue" title="Read-only access">
          Viewers can inspect tracked domains and snippets, but cannot add, edit, verify, or remove sites.
        </Alert>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[13.5px] text-slate-600">
          Add the snippet to every page of your site inside <code className="rounded bg-white px-1.5 py-0.5 text-[12px] text-slate-800">&lt;head&gt;</code>. It is ~2 KB, sets no third-party cookies, and uses first-party storage only.
        </p>
        {canWrite && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {onStartSetup && (
              <Button size="sm" variant="secondary" onClick={() => onStartSetup(null)}>
                Guided setup
              </Button>
            )}
            <Button variant="primary" size="sm" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
              Add site
            </Button>
          </div>
        )}
      </div>

      {list.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Globe className="size-5" />}
            title="Track your first website"
            description="Add your domain to get an install snippet. Email links that point to it will then identify the lead who clicked."
            action={
              canWrite ? (
                <Button
                  variant="primary"
                  icon={<Plus className="size-4" />}
                  onClick={() => (onStartSetup ? onStartSetup(null) : setAdding(true))}
                >
                  Add site
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        list.map((s) => (
          <Card key={s.id}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <BrandIcon
                  domain={s.domain}
                  fallback={<Globe className="size-4" />}
                  size={36}
                  className="rounded-[11px] border-0 bg-[#f2f3f5] shadow-none"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-slate-900">{s.domain}</span>
                    {s.last_hit_at ? (
                      <Badge tone="green" dot>Receiving events</Badge>
                    ) : s.verified_at ? (
                      <Badge tone="blue" dot>Snippet found</Badge>
                    ) : (
                      <Badge dot>Not installed</Badge>
                    )}
                  </div>
                  <div className="mt-1 text-[13px] text-slate-500">
                    {s.sessions_7d} session{s.sessions_7d === 1 ? '' : 's'} in 7 days · last event {fmtRelative(s.last_hit_at)} · key pages{' '}
                    <span className="text-slate-700">{s.key_pages.join(', ') || '—'}</span>
                  </div>
                </div>
              </div>

              {canWrite && (
                <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0">
                  {!s.last_hit_at && onStartSetup && (
                    <Button size="sm" variant="ghost" onClick={() => onStartSetup(s)}>
                      Setup guide
                    </Button>
                  )}
                  <Button
                    size="sm"
                    icon={<CheckCircle2 className="size-3.5" />}
                    loading={verify.isPending && verify.variables === s.id}
                    onClick={() => verify.mutate(s.id)}
                  >
                    Verify install
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(s)}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void remove(s)} aria-label={`Remove ${s.domain}`}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              )}
            </div>

            <div className="mt-4 rounded-[16px] bg-[#f2f3f5] p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-slate-500">Install snippet</span>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={copiedId === s.id ? <Check className="size-3.5 text-emerald-600" /> : <Copy className="size-3.5" />}
                  onClick={() => void copySnippet(s)}
                >
                  {copiedId === s.id ? 'Copied' : 'Copy snippet'}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-[13px] bg-slate-900 p-3.5 font-mono text-[12px] leading-relaxed text-slate-100 scroll-thin">
                <code>{s.snippet}</code>
              </pre>
              <p className="mt-2.5 text-[12.5px] leading-relaxed text-slate-600">
                Identify visitors on form submit with <code className="rounded bg-white px-1 py-0.5 text-slate-800">kinetic.identify(email)</code> or add{' '}
                <code className="rounded bg-white px-1 py-0.5 text-slate-800">data-kinetic-identify</code> to the form. Tag key buttons with{' '}
                <code className="rounded bg-white px-1 py-0.5 text-slate-800">data-kinetic="Book demo"</code>.
              </p>
            </div>
          </Card>
        ))
      )}

      {liveTracking && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-white px-4 py-3 text-[13px] text-slate-600">
          <span>
            Snippet and events use <code className="rounded bg-[#f2f3f5] px-1.5 py-0.5 text-[12px] text-slate-800">{liveTracking.url}</code>
            {liveTracking.reachable && liveTracking.https ? '.' : ' — not publicly reachable over HTTPS yet.'}
          </span>
          {isAdmin ? (
            <Link to={trackingSetupTo} className="inline-flex items-center gap-1.5 font-medium text-[#354fe7] hover:underline">
              <Link2 className="size-3.5" />
              Change on Integrations
            </Link>
          ) : (
            <span className="text-[12.5px] text-slate-500">Managed by workspace admins</span>
          )}
        </div>
      )}

      {canWrite && (adding || editing) && (
        <SiteModal
          site={editing}
          onClose={() => {
            setAdding(false);
            setEditing(null);
          }}
          onSaved={() => void refresh()}
        />
      )}
    </div>
  );
}

function SiteModal({ site, onClose, onSaved }: { site: Site | null; onClose: () => void; onSaved: () => void }) {
  const { toast } = useUi();
  const [domain, setDomain] = useState(site?.domain ?? '');
  const [keyPages, setKeyPages] = useState((site?.key_pages ?? ['/pricing', '/demo', '/contact']).join('\n'));

  const save = useMutation({
    mutationFn: () => {
      const body = {
        domain: domain.trim(),
        key_pages: keyPages
          .split(/[\n,]/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
      return site ? api.patch(`/api/visitors/sites/${site.id}`, body) : api.post('/api/visitors/sites', body);
    },
    onSuccess: () => {
      toast(site ? 'Site updated' : 'Site added — paste the snippet into your site');
      onSaved();
      onClose();
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={site ? `Edit ${site.domain}` : 'Add a website'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!domain.trim()} onClick={() => save.mutate()}>
            {site ? 'Save' : 'Add site'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Domain" hint="Subdomains (www, app, docs…) are included. Email links to this domain carry the lead token.">
          <Input autoFocus value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="yourdomain.com" />
        </Field>
        <Field label="Key pages" hint="One path per line. Views of these pages raise the intent score most. A trailing * matches a prefix (e.g. /docs*).">
          <Textarea rows={4} value={keyPages} onChange={(e) => setKeyPages(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

export function SettingsPanel({ tracking }: { tracking?: Tracking }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const { toast } = useUi();
  const location = useLocation();
  const isViewer = me?.role === 'viewer';
  const isAdmin = me?.role === 'admin';
  const canWrite = !isViewer;

  const settings = useQuery({
    queryKey: ['visitors', 'settings'],
    queryFn: () => api.get<VisitorSettings>('/api/visitors/settings'),
  });
  const trackingKey = useQuery({
    queryKey: ['visitors', 'tracking-key'],
    queryFn: async () => {
      const rows = await api.get<GtmKeyInfo[]>('/api/gtm/keys');
      return rows.find((k) => k.key === 'TRACKING_PUBLIC_URL') ?? null;
    },
    staleTime: 60_000,
  });
  const tables = useGtmTables();

  const [s, setS] = useState<VisitorSettings | null>(null);
  const [targets, setTargets] = useState('');
  const [trackingDraft, setTrackingDraft] = useState('');
  const [trackingDirty, setTrackingDirty] = useState(false);

  useEffect(() => {
    if (settings.data) {
      setS(settings.data);
      setTargets(settings.data.target_domains.join('\n'));
    }
  }, [settings.data]);

  useEffect(() => {
    if (!trackingDirty && tracking?.url) {
      setTrackingDraft(tracking.url);
    }
  }, [tracking?.url, trackingDirty]);

  const save = useMutation({
    mutationFn: () =>
      api.put<VisitorSettings>('/api/visitors/settings', {
        ...s!,
        alert_webhook_url: s!.alert_webhook_url || null,
        target_domains: targets
          .split(/[\n,\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      }),
    onSuccess: () => {
      toast('Settings saved');
      void qc.invalidateQueries({ queryKey: ['visitors'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const trimmedTrackingUrl = trackingDraft.trim();
  const trackingUrlError = (() => {
    if (!trackingDirty || !trimmedTrackingUrl) return '';
    try {
      const parsed = new URL(trimmedTrackingUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return 'Enter a full URL starting with https://';
      }
      return '';
    } catch {
      return 'Enter a valid URL such as https://track.yourdomain.com';
    }
  })();

  const saveTrackingUrl = useMutation({
    mutationFn: () => api.put('/api/gtm/keys', { TRACKING_PUBLIC_URL: trimmedTrackingUrl || null }),
    onSuccess: () => {
      setTrackingDirty(false);
      toast('Tracking public URL updated');
      void qc.invalidateQueries({ queryKey: ['visitors'] });
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  if (settings.isLoading) return <Loading label="Loading visitor settings…" />;
  if (settings.isError) {
    return (
      <Alert
        tone="red"
        title="Couldn’t load visitor settings"
        action={<Button size="sm" onClick={() => void settings.refetch()}>Retry</Button>}
      >
        {errorMessage(settings.error)}
      </Alert>
    );
  }
  if (!s) return <Loading label="Loading visitor settings…" />;

  const set = (patch: Partial<VisitorSettings>) => setS({ ...s, ...patch });
  const fromEnv = !!trackingKey.data?.fromEnv;
  const trackingSetupTo = trackingSetupPath(location.pathname, location.search);

  return (
    <div className="space-y-4">
      {isViewer && (
        <Alert tone="blue" title="Read-only access">
          Viewers can inspect visitor settings, but cannot modify alerts, auto-push rules, or retention settings.
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Alerts"
          description="Slack or webhook when a target company or a known lead shows high intent. Also sent as the High Intent Visit webhook event."
        >
          <div className="space-y-4">
            <Field label="Alert on">
              <Select
                disabled={!canWrite}
                value={s.alert_on}
                onChange={(e) => set({ alert_on: e.target.value as VisitorSettings['alert_on'] })}
              >
                <option value="targets">Known leads and target companies</option>
                <option value="all">Any identified company</option>
                <option value="off">Off</option>
              </Select>
            </Field>
            <Field label="High-intent score" hint="0–100. Built from pages viewed, key pages, repeat visits, time on site, and recency (last 30 days).">
              <Input
                type="number"
                min={1}
                max={100}
                disabled={!canWrite}
                value={s.alert_threshold}
                onChange={(e) => set({ alert_threshold: Number(e.target.value) })}
              />
            </Field>
            <Field label="Target companies" hint="One domain per line. Companies you already have leads at count as targets automatically.">
              <Textarea
                rows={4}
                disabled={!canWrite}
                value={targets}
                onChange={(e) => setTargets(e.target.value)}
                placeholder="yourdomain.com"
              />
            </Field>
            <Toggle
              checked={s.alert_slack}
              disabled={!canWrite}
              onChange={(v) => set({ alert_slack: v })}
              label="Post to Slack"
              description={
                <>
                  Uses the Slack webhook from{' '}
                  <Link to="/integrations" className="font-medium text-[#354fe7] hover:underline">
                    Integrations
                  </Link>
                  .
                </>
              }
            />
            <Field label="Webhook URL (optional)">
              <Input
                disabled={!canWrite}
                value={s.alert_webhook_url ?? ''}
                onChange={(e) => set({ alert_webhook_url: e.target.value })}
                placeholder="https://hooks.yourdomain.com/visitors"
              />
            </Field>
          </div>
        </Card>

        <div className="space-y-4">
          <Card title="Auto-push to a table" description="Companies above a score are added to a table automatically (checked every minute).">
            <div className="space-y-4">
              <Field label="Table">
                <Select
                  disabled={!canWrite}
                  value={s.auto_push_table_id ?? ''}
                  onChange={(e) => set({ auto_push_table_id: e.target.value ? Number(e.target.value) : null })}
                >
                  <option value="">Off</option>
                  {(tables.data ?? []).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </Select>
              </Field>
              {s.auto_push_table_id && (
                <Field label="Minimum score">
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    disabled={!canWrite}
                    value={s.auto_push_score ?? 60}
                    onChange={(e) => set({ auto_push_score: Number(e.target.value) })}
                  />
                </Field>
              )}
            </div>
          </Card>

          <Card title="Privacy & retention">
            <div className="space-y-4">
              <Toggle
                checked={s.respect_dnt}
                disabled={!canWrite}
                onChange={(v) => set({ respect_dnt: v })}
                label="Respect Do Not Track / Global Privacy Control"
                description="Browsers that send DNT or GPC are not tracked."
              />
              <Field label="Keep raw events for (days)" hint="Older pageviews and sessions are deleted; company and person totals are kept.">
                <Input
                  type="number"
                  min={30}
                  max={3650}
                  disabled={!canWrite}
                  value={s.retention_days}
                  onChange={(e) => set({ retention_days: Number(e.target.value) })}
                />
              </Field>
              <Alert tone="blue">
                Website visitor tracking may need a cookie/consent notice on your site depending on where your visitors are (e.g. GDPR/ePrivacy in the EU and UK).
              </Alert>
            </div>
          </Card>

          <Card
            title="Public tracking URL"
            description="Instance-level HTTPS address used by the tracking snippet and collector endpoint."
            actions={<Badge tone={isAdmin ? 'purple' : 'gray'}>Admin only</Badge>}
          >
            <div className="space-y-3">
              {isAdmin ? (
                <>
                  <Field
                    label="Tracking public URL"
                    error={trackingUrlError || undefined}
                    hint={
                      fromEnv
                        ? 'Configured via TRACKING_PUBLIC_URL in .env and locked in the UI.'
                        : 'Leave blank to fall back to PUBLIC_URL. Only /v.js and /api/v/collect need to be public.'
                    }
                  >
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        disabled={fromEnv || saveTrackingUrl.isPending}
                        invalid={!!trackingUrlError}
                        value={trackingDraft}
                        onChange={(e) => {
                          setTrackingDirty(true);
                          setTrackingDraft(e.target.value);
                        }}
                        placeholder="https://track.yourdomain.com"
                      />
                      {!fromEnv && (
                        <Button
                          variant="secondary"
                          disabled={!trackingDirty || !!trackingUrlError}
                          loading={saveTrackingUrl.isPending}
                          onClick={() => saveTrackingUrl.mutate()}
                        >
                          Update URL
                        </Button>
                      )}
                    </div>
                  </Field>
                  <div className="text-[12.5px] text-slate-500">
                    Manage IPinfo and Slack credentials on{' '}
                    <Link to={trackingSetupTo} className="font-medium text-[#354fe7] hover:underline">
                      Integrations
                    </Link>
                    .
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-2.5 rounded-[14px] bg-[#f2f3f5] p-3.5 text-[13px] text-slate-600">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-slate-500" />
                  <div>
                    <div className="font-medium text-slate-900">
                      Current URL: <code className="font-mono text-[12px]">{tracking?.url ?? '—'}</code>
                    </div>
                    <p className="mt-0.5">Only workspace admins can change the public tracking URL or IP enrichment keys.</p>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {canWrite && (
            <div className="flex justify-end">
              <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
                Save settings
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
