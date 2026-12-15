import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight, BarChart3, Check, CheckCircle2, Chrome, Mail, MessagesSquare, Monitor, Puzzle, Radio, ShieldCheck, SlidersHorizontal, UserPlus,
} from 'lucide-react';
import { api } from '../../lib/api.ts';
import { Page, PageHeader } from '../../components/Layout.tsx';
import { Badge, Button, Menu, Tabs, type TabItem } from '../../components/ui.tsx';
import { Overview } from './Overview.tsx';
import { Catalogue } from './Catalogue.tsx';
import { JobsList } from './Jobs.tsx';
import { LinkedInCampaignDetail, LinkedInCampaigns } from './LinkedInCampaigns.tsx';
import { Monitors } from './Monitors.tsx';
import { Approvals } from './Approvals.tsx';
import { Limits } from './Limits.tsx';
import { Extension, PairBrowserDrawer } from './Extension.tsx';
import { useCompanionStatus } from './shared.tsx';

type RouteTab = 'catalogue' | 'jobs' | 'approvals' | 'overview' | 'campaigns' | 'monitors' | 'limits' | 'extension';

const PRIMARY_TABS: { id: 'catalogue' | 'jobs' | 'approvals'; label: string }[] = [
  { id: 'catalogue', label: 'Task library' },
  { id: 'jobs', label: 'Run history' },
  { id: 'approvals', label: 'Approvals' },
];

const SECONDARY_TABS: { id: 'overview' | 'campaigns' | 'monitors' | 'limits' | 'extension'; label: string; icon: typeof BarChart3 }[] = [
  { id: 'overview', label: 'Overview & stats', icon: BarChart3 },
  { id: 'campaigns', label: 'LinkedIn campaigns', icon: UserPlus },
  { id: 'monitors', label: 'Post monitors', icon: Radio },
  { id: 'limits', label: 'Limits & safety', icon: ShieldCheck },
  { id: 'extension', label: 'Browser extension', icon: Chrome },
];

const VALID_TABS = new Set<string>([
  ...PRIMARY_TABS.map((t) => t.id),
  ...SECONDARY_TABS.map((t) => t.id),
]);

/** /automations/* — Task library default, Run history, Approvals, plus secondary views via overflow & preserved URLs. */
export function AutomationsPage() {
  const params = useParams();
  const navigate = useNavigate();
  const [pairOpen, setPairOpen] = useState(false);

  const segments = (params['*'] ?? '').split('/').filter(Boolean);
  const rawTab = segments[0] ?? 'catalogue';
  const sub = segments[1] ? decodeURIComponent(segments[1]) : undefined;
  const active: RouteTab = VALID_TABS.has(rawTab) ? (rawTab as RouteTab) : 'catalogue';

  const status = useCompanionStatus();
  const approvals = useQuery({
    queryKey: ['automations', 'approvals', 'pending'],
    queryFn: () => api.get<{ data: unknown[] }>('/api/automations/approvals', { status: 'pending' }).then((r) => r.data.length),
    refetchInterval: 30_000,
  });

  const devices = status.data?.devices.length ?? 0;
  const paired = devices > 0;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;

  const campaignId = active === 'campaigns' && sub ? Number(sub) : null;
  const deepLinkPhantomId = active === 'catalogue' && sub ? sub : null;
  const activeSecondary = SECONDARY_TABS.find((t) => t.id === active);

  const tabItems: TabItem[] = [
    ...PRIMARY_TABS.map((t) => (t.id === 'approvals' && approvals.data ? { ...t, count: approvals.data } : t)),
    ...(activeSecondary ? [{ id: activeSecondary.id, label: activeSecondary.label }] : []),
  ];

  const onTabChange = (id: string) => {
    navigate(id === 'catalogue' ? '/automations' : `/automations/${id}`);
  };

  const pairButton = !paired ? (
    <Button icon={<Puzzle className="size-4" />} onClick={() => setPairOpen(true)}>Pair browser</Button>
  ) : online ? (
    <Button icon={<CheckCircle2 className="size-4 text-emerald-600" />} onClick={() => setPairOpen(true)}>Browser paired</Button>
  ) : (
    <Button icon={<Monitor className="size-4 text-amber-600" />} onClick={() => setPairOpen(true)}>Browser offline</Button>
  );

  const overflowMenu = (
    <Menu
      trigger={(open) => (
        <button
          type="button"
          onClick={open}
          aria-label="More automation views and settings"
          title="Limits, monitors, overview and settings"
          className="inline-flex size-10 items-center justify-center rounded-[13px] bg-white text-slate-700 transition-colors hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
        >
          <SlidersHorizontal className="size-4" />
        </button>
      )}
      items={[
        ...SECONDARY_TABS.map((item) => {
          const Icon = item.icon;
          return {
            label: (
              <span className="flex flex-1 items-center justify-between gap-3">
                <span>{item.label}</span>
                {active === item.id && <Check className="size-3.5 text-[#354fe7]" />}
              </span>
            ),
            icon: <Icon className="size-4 text-slate-500" />,
            onClick: () => navigate(`/automations/${item.id}`),
          };
        }),
        'divider',
        {
          label: 'Reddit reply projects',
          icon: <MessagesSquare className="size-4 text-slate-500" />,
          onClick: () => navigate('/reddit'),
        },
        {
          label: 'Email campaigns',
          icon: <Mail className="size-4 text-slate-500" />,
          onClick: () => navigate('/campaigns'),
        },
      ]}
    />
  );

  return (
    <Page wide>
      <PageHeader
        title="Automations"
        badge={paused ? <Badge tone="yellow">All automations paused</Badge> : undefined}
        subtitle="Choose a task to collect data into a table."
        actions={
          <div className="flex items-center gap-2">
            {pairButton}
            {overflowMenu}
          </div>
        }
      />

      <Tabs
        className="mb-6"
        value={active}
        onChange={onTabChange}
        items={tabItems}
      />

      {active === 'catalogue' && (
        <Catalogue
          deepLinkPhantomId={deepLinkPhantomId}
          onClearDeepLink={() => navigate('/automations/catalogue', { replace: true })}
          onPairBrowser={() => setPairOpen(true)}
        />
      )}
      {active === 'jobs' && (
        <JobsList emptyAction={<Button variant="primary" onClick={() => navigate('/automations')}>Browse task library</Button>} />
      )}
      {active === 'approvals' && <Approvals />}
      {active === 'overview' && <Overview onPairBrowser={() => setPairOpen(true)} />}
      {active === 'campaigns' && (
        campaignId ? <LinkedInCampaignDetail key={campaignId} id={campaignId} /> : (
          <div className="space-y-5">
            <div className="grid gap-3 rounded-[23px] bg-white p-4 text-[13px] text-slate-600 sm:grid-cols-2 sm:p-5">
              <div className="flex items-start gap-3 rounded-[13px] bg-[#f2f3f5] p-3.5">
                <Monitor className="mt-0.5 size-4 shrink-0 text-slate-500" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                    LinkedIn campaigns (here)
                    <Badge tone={online ? 'green' : 'yellow'}>{devices ? (online ? 'Browser online' : 'Browser offline') : 'Needs paired browser'}</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed">Runs in your paired Chrome Companion browser to visit profiles, send connection invites, and follow up via LinkedIn DMs.</p>
                  {!online && (
                    <button
                      type="button"
                      onClick={() => setPairOpen(true)}
                      className="mt-1.5 inline-flex items-center gap-1 font-medium text-[#354fe7] hover:underline"
                    >
                      {devices ? 'Check paired browser' : 'Pair Chrome Companion'} <ArrowRight className="size-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-3 rounded-[13px] bg-[#f2f3f5] p-3.5">
                <Mail className="mt-0.5 size-4 shrink-0 text-slate-500" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                    Email campaigns
                    <Badge tone="green">No browser needed</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed">Multi-step cold email sequences sent from your connected sender mailboxes on the server.</p>
                  <Link to="/campaigns" className="mt-1.5 inline-flex items-center gap-1 font-medium text-[#354fe7] hover:underline">
                    Open Email campaigns <ArrowRight className="size-3" />
                  </Link>
                </div>
              </div>
            </div>
            <LinkedInCampaigns />
          </div>
        )
      )}
      {active === 'monitors' && <Monitors onPairBrowser={() => setPairOpen(true)} />}
      {active === 'limits' && <Limits />}
      {active === 'extension' && <Extension />}

      <PairBrowserDrawer open={pairOpen} onClose={() => setPairOpen(false)} />
    </Page>
  );
}
