import { useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { ArrowRight, Mail, MessagesSquare, Monitor, Search, Server, Table2 } from 'lucide-react';
import { Alert, Badge, Input, Loading, cx } from '../../components/ui.tsx';
import { JobForm } from './JobForm.tsx';
import { CATEGORY_LABEL, CategoryChip, NETWORK_LABEL, NetworkIcon, useCompanionStatus, usePhantoms, type Category, type Network, type Phantom } from './shared.tsx';

const ORDER: Network[] = ['linkedin', 'sales_navigator', 'instagram', 'x', 'facebook', 'whatsapp', 'reddit', 'github'];

type PhantomItem = Phantom & { ai_ready?: boolean };

function outputLabel(p: Phantom): string {
  if (p.id === 'linkedin.ai_post_responder') return 'Output: Draft comments (approval queue)';
  if (p.category === 'action') return 'Output: Account actions + log table';
  if (p.category === 'monitor') return 'Output: Live table watcher';
  return 'Output: Table export';
}

function sectionTitle(n: Network): string {
  return n === 'reddit' ? 'Reddit exports' : NETWORK_LABEL[n];
}

/** Phantom catalogue: a card grid grouped by network with explicit runtime, output and readiness labels. */
export function Catalogue() {
  const loc = useLocation();
  const phantoms = usePhantoms();
  const status = useCompanionStatus();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | 'all'>('all');
  const [availability, setAvailability] = useState<'all' | 'ready'>('all');
  const [open, setOpen] = useState<Phantom | null>(null);
  const devices = status.data?.devices.length ?? 0;
  const paired = devices > 0;
  const online = !!status.data?.online;
  const paused = !!status.data?.paused;
  const allItems = (phantoms.data?.data ?? []) as PhantomItem[];
  const serverCount = allItems.filter((p) => p.runner === 'server').length;
  const browserCount = allItems.filter((p) => p.runner === 'extension').length;
  const aiReady = allItems.length ? allItems[0]?.ai_ready !== false : true;
  const aiHref = `/integrations?returnTo=${encodeURIComponent(`${loc.pathname}${loc.search}`)}#ai`;

  const groups = useMemo(() => {
    const list = allItems.filter((p) =>
      (cat === 'all' || p.category === cat)
      && (availability === 'all' || (!paused && (p.runner === 'server' || (paired && online))))
      && (!q || `${p.label} ${p.description} ${p.network} ${sectionTitle(p.network)}`.toLowerCase().includes(q.toLowerCase())));
    return ORDER.map((n) => ({ network: n, items: list.filter((p) => p.network === n) })).filter((g) => g.items.length);
  }, [allItems, q, cat, availability, paired, online, paused]);

  if (phantoms.isLoading) return <Loading />;
  return (
    <div className="space-y-6">
      {paused && status.isSuccess && (
        <Alert tone="yellow" title="All automations are paused"
          action={<Link to="/automations/limits" className="shrink-0 text-[13px] font-medium underline">Resume on Limits &amp; safety</Link>}>
          Global pause is on. Resume automations before running new exports or browser actions.
        </Alert>
      )}
      {!paused && !paired && status.isSuccess && (
        <Alert tone="yellow" title={`No browser paired yet — ${serverCount} server exports are ready now`}
          action={<Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Pair browser</Link>}>
          <span>
            <b>Ready without pairing (Runs on server → Table export):</b> GitHub exports and server-side <b>Reddit exports</b> (Reddit Search Export, Reddit User Profile &amp; Activity).{' '}
            <b>Needs a paired browser ({browserCount} tasks):</b> LinkedIn, Sales Navigator, Instagram, X, Facebook, WhatsApp, plus browser-read Reddit exports (Subreddit Posts, Post Commenters).
          </span>
        </Alert>
      )}
      {!paused && paired && !online && status.isSuccess && (
        <Alert tone="yellow" title={`Paired browser is offline — ${serverCount} server exports still run now`}
          action={<Link to="/automations/extension" className="shrink-0 text-[13px] font-medium underline">Check browser</Link>}>
          Server-side GitHub and Reddit exports (Search Export, User Profile &amp; Activity) can start immediately. Browser-based tasks will queue until Chrome Companion is online.
        </Alert>
      )}

      {/* Clear tool comparison strip: Reddit exports vs Reddit reply projects, LinkedIn vs Email campaigns */}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 text-[12.5px] text-zinc-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
              <Table2 className="size-4 text-zinc-500" />Reddit exports vs Reddit reply projects
            </span>
            <Link to="/reddit" className="inline-flex items-center gap-1 font-medium text-zinc-900 hover:underline">
              Open Reddit reply projects <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <p className="mt-1 leading-relaxed">
            <b>Reddit exports (here):</b> pull posts, comments, or user profiles into tables — Search &amp; User exports run on the server without pairing; Subreddit &amp; Commenter reads need a paired browser.{' '}
            <b>Reddit reply projects (/reddit):</b> scan conversations in a paired browser and draft manual replies with AI.
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-3.5 text-[12.5px] text-zinc-600">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
              <Mail className="size-4 text-zinc-500" />LinkedIn campaigns vs Email campaigns
            </span>
            <span className="flex items-center gap-3">
              <Link to="/automations/campaigns" className="font-medium text-zinc-900 hover:underline">LinkedIn</Link>
              <Link to="/campaigns" className="inline-flex items-center gap-1 font-medium text-zinc-900 hover:underline">
                Email campaigns <ArrowRight className="size-3.5" />
              </Link>
            </span>
          </div>
          <p className="mt-1 leading-relaxed">
            <b>LinkedIn campaigns (Automations):</b> run in your paired Chrome browser to send profile visits, invites, and DMs within daily limits.{' '}
            <b>Email campaigns (/campaigns):</b> run from your connected sender mailboxes on the server — no browser extension needed.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search automations" className="pl-8" />
        </div>
        {(['all', 'data', 'action', 'monitor'] as const).map((c) => (
          <button key={c} onClick={() => setCat(c)}
            className={cx('rounded-[7px] px-2.5 py-1 text-[13px]', cat === c ? 'bg-zinc-900 text-white' : 'text-zinc-600 hover:bg-zinc-100')}>
            {c === 'all' ? 'All' : CATEGORY_LABEL[c]}
          </button>
        ))}
        <button
          onClick={() => setAvailability((a) => (a === 'ready' ? 'all' : 'ready'))}
          className={cx('rounded-[7px] border px-2.5 py-1 text-[12.5px] sm:ml-auto',
            availability === 'ready' ? 'border-emerald-600 bg-emerald-50 font-medium text-emerald-800' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50')}>
          {availability === 'ready' ? 'Showing ready now' : `Ready now (${paused ? 0 : paired && online ? allItems.length : serverCount})`}
        </button>
      </div>

      {groups.map((g) => (
        <section key={g.network}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <NetworkIcon network={g.network} size={20} />
            <h3 className="text-[13.5px] font-semibold text-zinc-900">{sectionTitle(g.network)}</h3>
            <span className="text-[12px] text-zinc-400">{g.items.length}</span>
            {g.network === 'reddit' && (
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-500 sm:ml-2">
                <span>Exports into Kinetic tables (Search &amp; Users run on server; Subreddit &amp; Commenters need paired browser).</span>
                <Link to="/reddit" className="inline-flex items-center gap-1 font-medium text-zinc-800 underline">
                  <MessagesSquare className="size-3.5" />Looking to draft manual replies? Open Reddit reply projects
                </Link>
              </span>
            )}
            {g.network === 'linkedin' && (
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-500 sm:ml-2">
                <span>Runs in your paired Chrome browser.</span>
                <Link to="/automations/campaigns" className="font-medium text-zinc-800 underline">LinkedIn campaigns</Link>
                <span>·</span>
                <Link to="/campaigns" className="font-medium text-zinc-800 underline">Email campaigns (no extension)</Link>
              </span>
            )}
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {g.items.map((p) => {
              const needsBrowser = p.needs_extension || p.runner === 'extension';
              const readyNow = !paused && (!needsBrowser || (paired && online));
              const queuesOffline = !paused && needsBrowser && paired && !online;
              const dim = needsBrowser && !paired;
              const needsAi = p.id === 'linkedin.ai_post_responder' && !aiReady;
              return (
                <button key={p.id} onClick={() => setOpen(p)}
                  className={cx('group flex flex-col rounded-2xl border border-zinc-200 bg-white p-3.5 text-left transition hover:border-zinc-300 hover:shadow-sm', dim && 'opacity-75 hover:opacity-100')}>
                  <div className="flex items-start gap-2.5">
                    <NetworkIcon network={p.network} size={26} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-medium text-zinc-900">{p.label}</span>
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[12.5px] leading-snug text-zinc-500">{p.description}</div>
                    </div>
                  </div>
                  <div className="mt-2.5 text-[11.5px] font-medium text-zinc-500">{outputLabel(p)}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px] text-zinc-500">
                    <CategoryChip category={p.category} />
                    {needsBrowser
                      ? <span className="inline-flex items-center gap-1"><Monitor className="size-3" />Paired browser</span>
                      : <span className="inline-flex items-center gap-1 text-emerald-700"><Server className="size-3" />Server (no browser)</span>}
                    {readyNow
                      ? <Badge tone="green">Ready now</Badge>
                      : paused
                        ? <Badge tone="yellow">Paused</Badge>
                        : queuesOffline
                          ? <Badge tone="gray">Browser offline</Badge>
                          : <Badge tone="yellow">Needs browser</Badge>}
                    {needsAi && <Badge tone="yellow">Needs AI</Badge>}
                    {p.watchable && <span className="ml-auto text-zinc-400">Watcher</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {!aiReady && (
        <p className="text-[12.5px] text-zinc-500">
          AI-assisted LinkedIn comments and <code className="rounded bg-zinc-100 px-1">{'{ai_message}'}</code> templates need an AI key.{' '}
          <Link to={aiHref} className="font-medium text-zinc-800 underline">Connect AI on Integrations</Link>.
        </p>
      )}
      {!groups.length && <p className="py-10 text-center text-[13px] text-zinc-500">No automations match the current filters.</p>}
      <JobForm phantom={open} open={!!open} onClose={() => setOpen(null)} />
    </div>
  );
}
