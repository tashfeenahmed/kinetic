import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, LayoutGrid, Mail, Monitor } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { Page, PageHeader } from '../../components/Layout.tsx';
import { Badge, Button, Tabs } from '../../components/ui.tsx';
import { Overview } from './Overview.tsx';
import { Catalogue } from './Catalogue.tsx';
import { JobsList } from './Jobs.tsx';
import { LinkedInCampaignDetail, LinkedInCampaigns } from './LinkedInCampaigns.tsx';
import { Monitors } from './Monitors.tsx';
import { Approvals } from './Approvals.tsx';
import { Limits } from './Limits.tsx';
import { Extension } from './Extension.tsx';
import { useCompanionStatus } from './shared.tsx';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'catalogue', label: 'Catalogue' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'campaigns', label: 'LinkedIn campaigns' },
  { id: 'monitors', label: 'Post monitors' },
  { id: 'approvals', label: 'Approvals' },
  { id: 'limits', label: 'Limits & safety' },
  { id: 'extension', label: 'Extension' },
];

/** /automations/:tab and /automations/campaigns/:id — server exports and Companion-driven browser automations. */
export function AutomationsPage() {
  const params = useParams();
  const navigate = useNavigate();
  const [tab = 'overview', sub] = (params['*'] ?? '').split('/').filter(Boolean);
  const active = TABS.some((t) => t.id === tab) ? tab : 'overview';
  const status = useCompanionStatus();
  const approvals = useQuery({
    queryKey: ['automations', 'approvals', 'pending'],
    queryFn: () => api.get<{ data: unknown[] }>('/api/automations/approvals', { status: 'pending' }).then((r) => r.data.length),
    refetchInterval: 30_000,
  });
  const devices = status.data?.devices.length ?? 0;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;
  const campaignId = active === 'campaigns' && sub ? Number(sub) : null;

  const badge = status.data ? (
    paused
      ? <Badge tone="yellow">All automations paused</Badge>
      : devices
        ? <Badge tone={online ? 'green' : 'gray'} dot>{online ? 'Browser online' : 'Browser offline'}</Badge>
        : <Badge tone="yellow">Browser not paired</Badge>
  ) : undefined;

  return (
    <Page wide>
      <PageHeader
        title="Automations"
        badge={badge}
        subtitle={
          <>
            Export data into tables (GitHub &amp; server-side <b>Reddit exports</b> run on the server; LinkedIn, social &amp; subreddit reads run in your paired browser) and run LinkedIn outreach.{' '}
            <Link to="/reddit" className="font-medium text-slate-700 underline">Reddit reply projects</Link> draft manual replies;{' '}
            <Link to="/campaigns" className="font-medium text-slate-700 underline">Email campaigns</Link> send from connected mailboxes.
          </>
        }
        actions={<Button variant="primary" icon={<LayoutGrid className="size-4" />} onClick={() => navigate('/automations/catalogue')}>New automation</Button>}
      />
      <Tabs className="mb-6" value={active} onChange={(id) => navigate(id === 'overview' ? '/automations' : `/automations/${id}`)}
        items={TABS.map((t) => (t.id === 'approvals' && approvals.data ? { ...t, count: approvals.data } : t))} />
      {active === 'overview' && <Overview />}
      {active === 'catalogue' && <Catalogue />}
      {active === 'jobs' && <JobsList emptyAction={<Button variant="primary" onClick={() => navigate('/automations/catalogue')}>Browse the catalogue</Button>} />}
      {active === 'campaigns' && (
        campaignId ? <LinkedInCampaignDetail key={campaignId} id={campaignId} /> : (
          <div className="space-y-4">
            <div className="grid gap-3 rounded-2xl border border-zinc-200 bg-zinc-50/70 p-3.5 text-[12.5px] text-zinc-600 sm:grid-cols-2">
              <div className="flex items-start gap-2.5">
                <Monitor className="mt-0.5 size-4 shrink-0 text-zinc-500" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-900">
                    LinkedIn campaigns (here)
                    <Badge tone={online ? 'green' : 'yellow'}>{devices ? (online ? 'Browser online' : 'Browser offline') : 'Needs paired browser'}</Badge>
                  </div>
                  <p className="mt-0.5">Runs in your paired Chrome Companion browser to visit profiles, send connection invites, and follow up via LinkedIn DMs.</p>
                  {!online && (
                    <Link to="/automations/extension" className="mt-1 inline-flex items-center gap-1 font-medium text-zinc-900 underline">
                      {devices ? 'Check paired browser' : 'Pair Chrome Companion'} <ArrowRight className="size-3" />
                    </Link>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-2.5 border-t border-zinc-200/80 pt-3 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                <Mail className="mt-0.5 size-4 shrink-0 text-zinc-500" />
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-zinc-900">
                    Email campaigns
                    <Badge tone="green">No browser needed</Badge>
                  </div>
                  <p className="mt-0.5">Multi-step cold email sequences sent from your connected sender mailboxes on the server.</p>
                  <Link to="/campaigns" className="mt-1 inline-flex items-center gap-1 font-medium text-zinc-900 underline">
                    Open Email campaigns <ArrowRight className="size-3" />
                  </Link>
                </div>
              </div>
            </div>
            <LinkedInCampaigns />
          </div>
        )
      )}
      {active === 'monitors' && <Monitors />}
      {active === 'approvals' && <Approvals />}
      {active === 'limits' && <Limits />}
      {active === 'extension' && <Extension />}
    </Page>
  );
}
