import { returnLabel, safeReturnTo } from '../lib/returnTo.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { ArrowLeft, ArrowRight, BookOpen, Code2, HelpCircle, Network, Server, Webhook } from 'lucide-react';
import { Page, PageHeader } from '../components/Layout.tsx';
import { Card, cx } from '../components/ui.tsx';
import { BrandIcon } from '../components/BrandIcon.tsx';
import { GtmKeysSection } from '../gtm/index.tsx';
import { OAuthApps } from './integrations/OAuthApps.tsx';
import { IpRoutes } from './integrations/IpRoutes.tsx';
import { SeedAccounts } from './integrations/SeedAccounts.tsx';
import { CreditsPanel } from './integrations/Credits.tsx';

const SECTIONS = [
  { id: 'credits', label: 'Credits' },
  { id: 'ai', label: 'AI' },
  { id: 'providers', label: 'Data, AI & CRM' },
  { id: 'tracking', label: 'Tracking URL' },
  { id: 'domains', label: 'Sending domains' },
  { id: 'mailboxes', label: 'Mailbox sign-in' },
  { id: 'sending', label: 'Sending IPs' },
  { id: 'seeds', label: 'Seed inboxes' },
  { id: 'automation', label: 'Automation & API' },
];

const HASH_ALIASES: Record<string, string> = {
  keys: 'providers',
  'ai-research': 'ai',
  openrouter: 'ai',
  'seed-inboxes': 'seeds',
  'seed-accounts': 'seeds',
  'tracking-url': 'tracking',
  visitors: 'tracking',
};

const TOOLS = [
  { name: 'n8n', domain: 'n8n.io', text: 'HTTP Request node with a Bearer token; Webhook trigger subscribed to events like Lead Interested or Signal Changed.' },
  { name: 'Make', domain: 'make.com', text: 'HTTP module for API calls and a Custom Webhook trigger for replies, bounces and signal changes.' },
  { name: 'Zapier', domain: 'zapier.com', text: '“Webhooks by Zapier”: Catch Hook to receive Kinetic events, Custom Request to call the API.' },
  { name: 'Webhooks', icon: <Webhook className="size-4" />, text: '17 signed event types — sends, replies, interest, bounces, mailbox status, Signal Changed — retried for 24 hours.', to: '/developers/webhooks' },
  { name: 'REST API', icon: <Code2 className="size-4" />, text: 'Everything in the app, including tables. Workspace-scoped tokens, OpenAPI spec and interactive reference.', to: '/developers/api' },
];

function resolveHashId(hash: string): string {
  const raw = hash.replace(/^#/, '').trim().toLowerCase();
  if (!raw) return '';
  return HASH_ALIASES[raw] ?? raw;
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const overflowY = window.getComputedStyle(node).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

function scrollElementClearOfSticky(target: HTMLElement, stickyEl: HTMLElement | null) {
  const stickyHeight = stickyEl ? stickyEl.getBoundingClientRect().height : 0;
  const offset = stickyHeight + 16;
  const scroller = findScrollParent(target);
  if (scroller) {
    const scrollerRect = scroller.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const nextTop = scroller.scrollTop + (targetRect.top - scrollerRect.top) - offset;
    scroller.scrollTo({ top: Math.max(0, nextTop), behavior: 'auto' });
  } else {
    const targetRect = target.getBoundingClientRect();
    window.scrollTo({ top: Math.max(0, window.scrollY + targetRect.top - offset), behavior: 'auto' });
  }
}

function focusTargetControl(id: string, el: HTMLElement) {
  let control: HTMLElement | null = null;
  if (id === 'ai') {
    control = el.querySelector<HTMLInputElement>('input[data-setting-key="OPENROUTER_API_KEY"]:not(:disabled)')
      ?? el.querySelector<HTMLInputElement>('input:not(:disabled)');
  } else if (id === 'tracking') {
    control = el.querySelector<HTMLInputElement>('input[data-setting-key="TRACKING_PUBLIC_URL"]:not(:disabled)')
      ?? el.querySelector<HTMLInputElement>('input:not(:disabled)');
  } else if (id === 'seeds') {
    control = el.querySelector<HTMLButtonElement>('button:not(:disabled)');
  }
  (control ?? el).focus({ preventScroll: true });
}

function Section({
  id, title, description, highlighted, scrollClass, children,
}: {
  id: string; title: string; description: string; highlighted?: boolean; scrollClass: string; children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      tabIndex={-1}
      className={cx(scrollClass, 'rounded-2xl outline-none transition-shadow', highlighted && 'ring-2 ring-brand-500/30 ring-offset-4')}
    >
      <div className="mb-3">
        <h2 className="text-[17px] font-semibold tracking-tight text-slate-900">{title}</h2>
        <p className="mt-0.5 text-[13.5px] text-slate-500">{description}</p>
      </div>
      {children}
    </section>
  );
}

const SHORTCUT_LINK = 'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-2.5 text-[13px] font-medium text-slate-800 shadow-sm transition-colors hover:bg-slate-50';

export function IntegrationsPage() {
  const location = useLocation();
  const [params] = useSearchParams();
  const backTo = safeReturnTo(params.get('returnTo'));
  const targetId = resolveHashId(location.hash);

  const stickyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const alignRef = useRef<(() => void) | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const [navTick, setNavTick] = useState(0);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);

  const triggerAnchor = useCallback(() => {
    setNavTick((n) => n + 1);
  }, []);

  useEffect(() => {
    const onHash = () => setNavTick((n) => n + 1);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => () => {
    if (savedTimerRef.current != null) window.clearTimeout(savedTimerRef.current);
  }, []);

  // Scroll + focus the targeted anchor once mounted, and keep it aligned while async sections above finish expanding.
  useEffect(() => {
    if (!targetId) {
      alignRef.current = null;
      return;
    }
    let cancelled = false;
    let userTookOver = false;
    let focused = false;
    let rafId = 0;

    const align = (shouldFocus: boolean) => {
      if (cancelled || userTookOver) return false;
      const el = document.getElementById(targetId);
      if (!el) return false;
      scrollElementClearOfSticky(el, stickyRef.current);
      if (shouldFocus && !focused) {
        focused = true;
        focusTargetControl(targetId, el);
        setHighlightedId(targetId);
      }
      return true;
    };

    const scheduleAlign = (shouldFocus: boolean) => {
      if (cancelled || userTookOver) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => { align(shouldFocus); });
    };

    alignRef.current = () => scheduleAlign(!focused);
    scheduleAlign(true);

    const cancelOnUser = () => { userTookOver = true; };
    const cancelOnScrollKey = (e: KeyboardEvent) => {
      if (['PageDown', 'PageUp', 'Home', 'End', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') userTookOver = true;
      }
    };
    window.addEventListener('wheel', cancelOnUser, { passive: true });
    window.addEventListener('touchstart', cancelOnUser, { passive: true });
    window.addEventListener('pointerdown', cancelOnUser, { passive: true });
    window.addEventListener('keydown', cancelOnScrollKey);

    const root = contentRef.current;
    const mo = root ? new MutationObserver(() => {
      if (!focused) scheduleAlign(true);
      else scheduleAlign(false);
    }) : null;
    if (root && mo) mo.observe(root, { childList: true, subtree: true });

    const ro = root && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
      scheduleAlign(!focused);
    }) : null;
    if (root && ro) ro.observe(root);

    const settleTimer = window.setTimeout(() => {
      mo?.disconnect();
      ro?.disconnect();
    }, 3000);
    const highlightTimer = window.setTimeout(() => {
      setHighlightedId((curr) => (curr === targetId ? null : curr));
    }, 2600);

    return () => {
      cancelled = true;
      alignRef.current = null;
      cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.clearTimeout(highlightTimer);
      mo?.disconnect();
      ro?.disconnect();
      window.removeEventListener('wheel', cancelOnUser);
      window.removeEventListener('touchstart', cancelOnUser);
      window.removeEventListener('pointerdown', cancelOnUser);
      window.removeEventListener('keydown', cancelOnScrollKey);
    };
  }, [targetId, navTick]);

  const handleKeysReady = useCallback(() => {
    alignRef.current?.();
  }, []);

  const handleKeysSaved = useCallback(() => {
    if (!backTo) return;
    setSavedBanner(true);
    if (savedTimerRef.current != null) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedBanner(false), 5000);
  }, [backTo]);

  const scrollClass = backTo ? 'scroll-mt-32' : 'scroll-mt-20';

  return (
    <Page wide>
      <PageHeader
        title="Integrations"
        subtitle="Every service Kinetic connects to — data providers, AI, search, CRMs, alerts, mailboxes, sending IPs and automation tools."
        actions={<>
          <Link to="/developers/docs" className={SHORTCUT_LINK}><BookOpen className="size-4 text-slate-500" /> Docs</Link>
          <Link to="/developers/api" className={SHORTCUT_LINK}><Code2 className="size-4 text-slate-500" /> API</Link>
          <Link to="/developers/webhooks" className={SHORTCUT_LINK}><Webhook className="size-4 text-slate-500" /> Webhooks</Link>
          <Link to="/help" className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-slate-100"><HelpCircle className="size-4 text-slate-500" /> Help</Link>
        </>}
      />

      <div
        ref={stickyRef}
        className="sticky top-0 z-20 -mx-4 mb-6 border-b border-slate-200/80 bg-white/95 px-4 py-2 backdrop-blur sm:-mx-8 sm:px-8"
      >
        {backTo && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <Link
              to={backTo}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[13px] font-medium text-slate-800 transition-colors hover:border-slate-300 hover:bg-slate-100"
            >
              <ArrowLeft className="size-4" />
              {returnLabel(backTo)}
            </Link>
            {savedBanner && <span className="text-xs font-medium text-emerald-700">Saved — ready to go back</span>}
          </div>
        )}
        <nav aria-label="Integration sections" className="flex gap-1 overflow-x-auto py-0.5 scroll-thin">
          {SECTIONS.map((s) => {
            const active = targetId === s.id;
            return (
              <Link
                key={s.id}
                to={{ search: location.search, hash: `#${s.id}` }}
                onClick={triggerAnchor}
                className={cx(
                  'whitespace-nowrap rounded-full border px-3 py-1 text-[13px] font-medium transition-colors',
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 text-slate-600 hover:border-slate-300 hover:text-slate-900',
                )}
              >
                {s.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div ref={contentRef} className="space-y-10">
        <Section id="credits" scrollClass={scrollClass} highlighted={highlightedId === 'credits'} title="Credits" description="How many paid lookups each email/people vendor has used this month, and the monthly limit Kinetic keeps to.">
          <CreditsPanel />
        </Section>

        <Section id="providers" scrollClass={scrollClass} highlighted={highlightedId === 'providers'} title="Data, AI & CRM providers" description="Power your tables: AI research, web search, email finding and verification, company data, signals, Slack, HubSpot and Salesforce. Every key is optional and stored encrypted.">
          <GtmKeysSection
            targetId={targetId || undefined}
            targetTick={navTick}
            highlightedId={highlightedId}
            onReady={handleKeysReady}
            onSaved={handleKeysSaved}
          />
        </Section>

        <Section id="domains" scrollClass={scrollClass} highlighted={highlightedId === 'domains'} title="Sending domains" description="Connect Cloudflare (key above, under Email infrastructure) and set up each sending domain's MX, SPF, DKIM and DMARC with Add domain on the Sender Emails page.">
          <Link to={backTo ? `/sender-emails?returnTo=${encodeURIComponent(backTo)}` : '/sender-emails'} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-800 hover:border-slate-300">
            <BrandIcon domain="cloudflare.com" size={28} /> Open Sender Emails <ArrowRight className="size-4" />
          </Link>
        </Section>

        <Section id="mailboxes" scrollClass={scrollClass} highlighted={highlightedId === 'mailboxes'} title="Mailbox sign-in" description="Your own Google and Microsoft OAuth apps, so mailboxes can connect with “Sign in with Google/Microsoft”. App passwords and IMAP/SMTP work without this.">
          <div className="mb-3 flex items-center gap-2">
            <BrandIcon domain="google.com" size={32} /><BrandIcon domain="microsoft.com" size={32} />
          </div>
          <OAuthApps />
        </Section>

        <Section id="sending" scrollClass={scrollClass} highlighted={highlightedId === 'sending'} title="Sending infrastructure" description="Pin mailboxes to fixed IPs or proxies, and keep seed inboxes for inbox placement tests.">
          <div className="space-y-6">
            <div>
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700"><BrandIcon size={28} fallback={<Network className="size-4" />} /> Sending IPs & proxies</div>
              <IpRoutes />
            </div>
            <div
              id="seeds"
              tabIndex={-1}
              className={cx(scrollClass, 'rounded-2xl outline-none transition-shadow', highlightedId === 'seeds' && 'ring-2 ring-brand-500/30 ring-offset-4')}
            >
              <div className="mb-2 flex items-center gap-2 text-sm font-medium text-slate-700">
                <BrandIcon size={28} fallback={<Server className="size-4" />} /> Seed inboxes
                <span className="ml-1 flex gap-1"><BrandIcon domain="gmail.com" size={22} /><BrandIcon domain="outlook.com" size={22} /><BrandIcon domain="yahoo.com" size={22} /></span>
              </div>
              <SeedAccounts />
            </div>
          </div>
        </Section>

        <Section id="automation" scrollClass={scrollClass} highlighted={highlightedId === 'automation'} title="Automation & API" description="Everything else connects through API tokens and signed webhooks.">
          <Card padded>
            <div className="grid gap-4 pb-5 sm:grid-cols-2 xl:grid-cols-3">
              {TOOLS.map((t) => {
                const body = (
                  <div className="h-full rounded-2xl border border-slate-200 p-4 transition-colors hover:border-slate-300">
                    <div className="flex items-center gap-2.5">
                      <BrandIcon domain={t.domain} fallback={t.icon} size={32} />
                      <div className="font-semibold text-slate-900">{t.name}</div>
                    </div>
                    <p className="mt-2 text-[13px] text-slate-600">{t.text}</p>
                  </div>
                );
                return t.to ? <Link key={t.name} to={t.to}>{body}</Link> : <div key={t.name}>{body}</div>;
              })}
              <div className="flex flex-col justify-center gap-2 rounded-2xl border border-dashed border-slate-300 p-4">
                <Link to="/developers/api" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">Create an API token <ArrowRight className="size-4" /></Link>
                <Link to="/developers/webhooks" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">Set up webhooks <ArrowRight className="size-4" /></Link>
                <Link to="/developers/docs" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">Read the docs <ArrowRight className="size-4" /></Link>
                <Link to="/help" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">Help &amp; FAQ <ArrowRight className="size-4" /></Link>
              </div>
            </div>
          </Card>
        </Section>
      </div>
    </Page>
  );
}
