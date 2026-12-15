/** Deterministic intent interpretation for a single signal cell change. */
import { newRoles } from './signalChanges.ts';
import { headline, type CellChange } from './engine/store.ts';

export interface SignalIntent {
  level: 'act' | 'research' | 'watch';
  evidence: string;
  why: string;
  next: string;
  opener?: string;
  url?: string;
}

type Rec = Record<string, unknown>;
type TechCat = 'crm' | 'booking' | 'commerce' | 'marketing' | 'chat' | 'analytics';

const DAY_MS = 86_400_000;
const TECH_ORDER: TechCat[] = ['crm', 'booking', 'commerce', 'marketing', 'chat', 'analytics'];

const TECH_CAT_RES: [TechCat, RegExp][] = [
  ['crm', /\bcrm\b/i],
  ['booking', /book|schedul|appoint/i],
  ['commerce', /ecommerce|commerce|payment|checkout|billing|cart/i],
  ['marketing', /marketing|advertis|\bads\b|retarget/i],
  ['chat', /chat|support|helpdesk|messaging/i],
  ['analytics', /analytics|tag manager|experiment|heatmap|session/i],
];

const TECH_TOOL_RES: [TechCat, RegExp][] = [
  ['crm', /\b(salesforce|hubspot|pipedrive|zoho crm|close|attio|copper|freshsales|dynamics 365)\b/i],
  ['booking', /\b(calendly|chili piper|acuity|simplybook|setmore|booksy|fresha|square appointments|mindbody|opentable|resdiary|treatwell|vagaro|timely|cal\.com|zoho bookings|google appointment|savvycal)\b/i],
  ['commerce', /\b(shopify|woocommerce|bigcommerce|magento|stripe|paddle|chargebee|adyen|recurly|klarna)\b/i],
  ['marketing', /\b(hubspot|marketo|pardot|klaviyo|mailchimp|activecampaign|customer\.io|brevo|braze|iterable|google ads|meta pixel|linkedin insight|tiktok pixel|6sense|demandbase|clearbit|rb2b)\b/i],
  ['chat', /\b(intercom|drift|crisp|qualified|zendesk|livechat|tawk\.to|freshchat|help scout|tidio|gorgias)\b/i],
  ['analytics', /\b(google analytics|google tag manager|segment|mixpanel|amplitude|heap|posthog|hotjar|fullstory|plausible|fathom|matomo|optimizely|clarity)\b/i],
];

const TECH_COPY: Record<TechCat, { label: string; why: string; next: string; offer: string }> = {
  crm: { label: 'CRM', why: 'A new CRM connection can change how enquiries are assigned.',
    next: 'Check which forms use the tool and who responds to new enquiries.', offer: 'a checklist for routing each form submission to the right person' },
  booking: { label: 'booking', why: 'The booking page is a place to check for confirmation and reminder gaps.',
    next: 'Check whether visitors can book and reschedule directly.', offer: 'a sample booking confirmation and reminder sequence' },
  commerce: { label: 'checkout', why: 'A checkout change can affect what customers receive after an order.',
    next: 'Confirm the storefront uses the tool before contacting the commerce team.', offer: 'a short checklist for testing order confirmations and follow-up emails' },
  marketing: { label: 'marketing', why: 'A new tag can change which enquiries get attributed to a campaign.',
    next: 'Verify the tool on a landing page. A tag alone does not establish ad spend.', offer: 'a quick way to check which campaigns lead to enquiries' },
  chat: { label: 'chat', why: 'A new chat channel may need someone to pick up conversations after hours.',
    next: 'Review the public chat and its out-of-hours options.', offer: 'a sample handoff for after-hours enquiries' },
  analytics: { label: 'analytics', why: 'A tracking change is a chance to check whether completed enquiries are counted.',
    next: 'Verify the tag on the form and identify the action that matters.', offer: 'a checklist for testing form completion tracking' },
};

const BLOCKED_RE = /just a moment|attention required|checking your browser|enable javascript|access denied|are you a robot|captcha|request blocked|403 forbidden|404 not found|page not found|service unavailable|bad gateway|account suspended|under maintenance/i;
const BOILERPLATE_RE = /cookie(s|\s+policy|\s+settings|\s+preferences)?|accept all|privacy policy|terms (of|and) (service|use)|all rights reserved|©\s*\d{4}|copyright\s*\d{4}|skip to (main )?content|gdpr|ccpa|subscribe to our newsletter/i;
// Price tags on individual listings and routine changes to inventory are not pricing launches.
const PRICING_RE = /\b(pricing|price plans?|pricing tiers?|per month|per user|per seat|annual billing|enterprise plan|free trial|subscription plans?)\b/i;
const LOCATION_RE = /\b(new office|new branch|new location|now open in|expanding to|expanded to|relocated to|second location)\b/i;
const SERVICE_RE = /\b(new service|now offering|we now offer|added support for|new practice|new treatment|new program|new solution|new integration)\b/i;

const COMMERCIAL_PATH_RE = /^\/(pricing|plans|demo|contact|book|booking|quote|trial|signup|sign-up|get-started|enterprise|buy|checkout|compare|integrations|security|solutions|services|case-studies)(\/|$)/i;
const NEWS_ACT_RE = /\b(launch(es|ed|ing)?|expand(s|ed|ing|sion)?|opens?|opening|acquir(es|ed|ing|ition)|merger|raises?|raised|funding|series [a-e]|seed round|wins?|won|award(s|ed)?|partner(s|ed|ship)?|appoints?|new office|new product|branch of the year)\b/i;
const NEWS_NEG_RE = /\b(layoffs?|lays off|laid off|bankrupt(cy)?|lawsuit|sued|data breach|breach|hacked|outage|fined|recall(s|ed)?|shuts? down|shutting down|closes? down|insolvenc)\b/i;

const asObj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const dataOf = (v: unknown): Rec => asObj(asObj(v).data);
const numOf = (v: unknown): number | null => {
  const h = headline(v);
  if (h == null || h === '' || typeof h === 'boolean') return null;
  const n = Number(h);
  return Number.isFinite(n) ? n : null;
};

function clean(v: unknown, max: number): string {
  if (v == null || (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean')) return '';
  const s = String(v)
    .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function safeUrl(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const raw = v.trim();
  if (!raw || raw.length > 500 || /[\u0000-\u001F\u007F]/.test(raw)) return undefined;
  try {
    const u = new URL(raw);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || !u.hostname) return undefined;
    return u.href.length <= 500 ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function parseMs(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const compact = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i.exec(s);
  const ms = Date.parse(compact ? `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}Z` : s);
  return Number.isFinite(ms) ? ms : null;
}

function finish(res: SignalIntent | undefined): SignalIntent | undefined {
  if (!res) return undefined;
  const evidence = clean(res.evidence, 180);
  const why = clean(res.why, 180);
  const next = clean(res.next, 160);
  if (!evidence || !why || !next) return undefined;
  const opener = res.level === 'watch' ? undefined : (clean(res.opener, 220) || undefined);
  const url = safeUrl(res.url);
  return { level: res.level, evidence, why, next, ...(opener ? { opener } : {}), ...(url ? { url } : {}) };
}

const cleanList = (v: unknown, cap = 40): string[] => {
  const h = headline(v);
  if (!Array.isArray(h)) return [];
  return h.map((x) => clean(x, cap)).filter(Boolean);
};

const baseTool = (s: string) => s.toLowerCase().replace(/\s+v?\d+(?:\.\d+)*$/i, '').trim();

function techCategory(tool: string, byCat: Rec): TechCat | undefined {
  const low = tool.toLowerCase();
  const base = baseTool(tool);
  for (const [catName, list] of Object.entries(byCat)) {
    if (!Array.isArray(list)) continue;
    if (!list.some((x) => { const c = clean(x, 60).toLowerCase(); return c === low || baseTool(c) === base; })) continue;
    for (const [cat, re] of TECH_CAT_RES) if (re.test(catName)) return cat;
  }
  for (const [cat, re] of TECH_TOOL_RES) if (re.test(tool)) return cat;
  return undefined;
}

function intentTechStack(c: CellChange): SignalIntent | undefined {
  const fd = dataOf(c.from), td = dataOf(c.to);
  if (td.reachable === false) {
    return { level: 'watch', evidence: 'Site was unreachable during the latest tech scan.', why: 'Inaccessible pages produce incomplete fingerprints.', next: 'Wait for a reachable scan before acting.' };
  }
  if (fd.reachable === false) {
    return { level: 'watch', evidence: 'Site became reachable again after a failed scan.', why: 'Tools appearing after an unreachable baseline may not be newly installed.', next: 'Wait for the next clean diff before reaching out.' };
  }
  const fromList = cleanList(c.from), toList = cleanList(c.to);
  const fromExact = new Set(fromList.map((t) => t.toLowerCase()));
  const toExact = new Set(toList.map((t) => t.toLowerCase()));
  if (fromExact.size === toExact.size && [...toExact].every((t) => fromExact.has(t))) return undefined;

  const fromBase = new Map(fromList.map((t) => [baseTool(t), t]));
  const toBase = new Map(toList.map((t) => [baseTool(t), t]));
  const added = [...toBase.entries()].filter(([k]) => !fromBase.has(k)).map(([, t]) => t);
  const removed = [...fromBase.entries()].filter(([k]) => !toBase.has(k)).map(([, t]) => t);

  if (!added.length) {
    const evidence = removed.length ? `Previously seen site tools were not detected: ${removed.slice(0, 3).join(', ')}.` : 'Detected tool versions changed on the site.';
    return { level: 'watch', evidence, why: 'Missing fingerprints or minor version updates are often noisy and not a reliable outreach hook.', next: 'Keep watching instead of pitching on removals.' };
  }
  const byCat = asObj(td.byCategory);
  const grouped = new Map<TechCat, string[]>();
  for (const tool of added) {
    const cat = techCategory(tool, byCat);
    if (cat) (grouped.get(cat) ?? grouped.set(cat, []).get(cat)!).push(tool);
  }
  for (const cat of TECH_ORDER) {
    const hits = grouped.get(cat);
    if (!hits?.length) continue;
    const copy = TECH_COPY[cat];
    const primary = hits[0];
    return {
      level: 'research', evidence: `Newly detected ${copy.label} tool: ${hits.slice(0, 3).join(', ')}.`,
      why: copy.why, next: copy.next, opener: `I noticed signs of ${primary} on your site. Would it help if I sent ${copy.offer}?`,
    };
  }
  return { level: 'watch', evidence: `Site tech updated with ${added.slice(0, 3).join(', ')}.`, why: 'Generic CMS, library, or infrastructure fingerprints rarely indicate a commercial trigger.', next: 'Monitor for commercial tooling changes before reaching out.' };
}

interface JobRec { title: string; dept: string; url?: string }

function readJobs(v: unknown): JobRec[] {
  if (!Array.isArray(v)) return [];
  const out: JobRec[] = [];
  for (const j of v) {
    const o = asObj(j);
    const title = clean(o.title, 60);
    if (title) out.push({ title, dept: clean(o.department, 40), url: safeUrl(o.url) });
  }
  return out;
}

function roleOffer(j: JobRec): [string, string] {
  const role = `${j.title} ${j.dept}`;
  if (/\b(lettings?|negotiator|property|real estate|viewings?)\b/i.test(role)) {
    return ['Managing enquiries and viewings may be part of the role.', 'a template for following up with people after a viewing'];
  }
  if (/\b(sales|account executive|bdr|sdr|business development|revenue)\b/i.test(role)) {
    return ['The team may be reviewing how leads get assigned.', 'a sample first-week plan for handling new leads in the CRM'];
  }
  if (/\b(marketing|growth|demand|content|seo|paid|brand|lifecycle)\b/i.test(role)) {
    return ['The listing may identify a channel the team wants to improve.', 'a checklist for tracking enquiries from a campaign through to a booked call'];
  }
  if (/\b(engineer|developer|devops|data|security|product|design|architect|sre)\b/i.test(role)) {
    return ['The job description may identify a project that needs extra help.', 'a short onboarding checklist for handing off technical projects'];
  }
  if (/\b(ops|operations|finance|hr|people|support|customer success|admin|administrator|coordinator)\b/i.test(role)) {
    return ['Look for recurring admin work in the job description.', 'an example of turning recurring admin requests into an assigned task list'];
  }
  return ['The job description can reveal what the team needs help with.', 'a short checklist for handing over recurring tasks to a new hire'];
}

function intentHiring(c: CellChange): SignalIntent | undefined {
  const from = numOf(c.from), to = numOf(c.to);
  if (from == null || to == null) return;
  const titles = newRoles(c);
  const title = clean(titles[0], 60);
  const job = title && readJobs(dataOf(c.to).jobs).find((j) => j.title === title);
  if (job) {
    const [why, offer] = roleOffer(job);
    return {
      level: to < from ? 'research' : 'act',
      evidence: `Newly listed role: ${title}${titles.length > 1 ? ` (+${titles.length - 1} more)` : ''}. Open roles: ${from} → ${to}.`,
      why, next: 'Check that the job is still open and that the offer matches a listed responsibility.',
      opener: `I saw your listing for ${title}. Would it help if I shared ${offer}?`, url: job.url,
    };
  }
  if (to === from) return;
  return to < from
    ? { level: 'watch', evidence: `Open roles fell from ${from} to ${to}.`, why: 'A listing may have expired or been filled.', next: 'Wait for a specific new role.' }
    : { level: 'research', evidence: `Open roles increased from ${from} to ${to}.`, why: 'The counts do not identify which opening is new.', next: 'Check the job board for newly posted roles relevant to your offer.' };
}

function intentAudit(c: CellChange): SignalIntent | undefined {
  const fromS = clean(headline(c.from), 200), toS = clean(headline(c.to), 200);
  const fd = dataOf(c.from), td = dataOf(c.to);
  const url = safeUrl(td.url);
  if (!toS || /did not load/i.test(clean(td.note, 80))) {
    return { level: 'watch', evidence: 'Website did not load during the latest audit.', why: 'An unreachable page cannot confirm real site changes.', next: 'Wait for a successful audit before acting.', url };
  }
  if (!fromS || /did not load/i.test(clean(fd.note, 80))) {
    return { level: 'watch', evidence: 'Website audit established after a missing prior reading.', why: 'Without a prior readable audit, newly seen findings may already have been in place.', next: 'Wait for the next change diff before reaching out.', url };
  }
  const diffArr = (a: unknown, b: unknown) => {
    const prev = new Set(Array.isArray(a) ? a.map((x) => clean(x, 40).toLowerCase()).filter(Boolean) : []);
    return (Array.isArray(b) ? b.map((x) => clean(x, 40)).filter(Boolean) : []).filter((x) => !prev.has(x.toLowerCase()));
  };
  const changes = Array.isArray(td.changes) ? td.changes.map((x) => clean(x, 80)) : [];
  const addedBooking = Array.isArray(fd.booking) ? diffArr(fd.booking, td.booking) : changes.map((s) => /^added booking \((.+)\)$/i.exec(s)?.[1]).filter((x): x is string => !!x);
  const addedAds = Array.isArray(fd.ads) ? diffArr(fd.ads, td.ads) : changes.map((s) => /^started (.+) ads$/i.exec(s)?.[1]).filter((x): x is string => !!x);
  if (addedBooking.length || addedAds.length) {
    const tool = addedBooking[0] ?? addedAds[0];
    const booking = !!addedBooking.length;
    return {
      level: 'research', evidence: `Newly detected ${booking ? 'booking tool' : 'ad pixel'}: ${tool}.`,
      why: booking ? 'Check whether visitors can schedule directly and what happens next.' : 'A new tag can indicate a tracking change. It does not confirm a live campaign.',
      next: booking ? 'Confirm the booking option is live on the public page.' : 'Check whether the same tool appears on a relevant landing page.',
      opener: booking ? `I noticed ${tool} on your booking page. Would a sample booking reminder sequence be useful?`
        : `I noticed the ${tool} tag on your site. Would a quick checklist for tracking completed enquiries help?`, url,
    };
  }

  const fromAgency = clean(asObj(fd.agency).name, 50), toAgency = clean(asObj(td.agency).name, 50);
  if (toAgency && toAgency !== fromAgency) {
    return { level: 'research', evidence: `Website credit updated${fromAgency ? ` from ${fromAgency}` : ''} to ${toAgency}.`, why: 'An agency credit update can point to a recent redesign or vendor refresh.', next: 'Check whether the site was rebuilt before deciding on outreach.', url };
  }
  if (fromS.toLowerCase() === toS.toLowerCase() && !changes.length) return undefined;
  return { level: 'watch', evidence: 'Routine audit details or removed tools changed on the site.', why: 'Tool removals, metadata edits, and minor audit shifts are weak outreach signals.', next: 'Wait for a stronger public addition before reaching out.', url };
}

function intentWebsiteChange(c: CellChange): SignalIntent | undefined {
  const fromH = clean(headline(c.from), 64), toH = clean(headline(c.to), 64);
  if (!toH || fromH === toH) return undefined;
  const td = dataOf(c.to);
  const url = safeUrl(td.url);
  const status = typeof td.status === 'number' ? td.status : undefined;
  const title = clean(td.title, 100);
  const rawAdded = Array.isArray(td.added) ? td.added.map((s) => clean(s, 140)).filter((s) => s.length >= 15) : [];
  if ((status && status >= 400) || BLOCKED_RE.test(title) || rawAdded.some((s) => BLOCKED_RE.test(s))) {
    return { level: 'watch', evidence: 'Watched page returned an error or bot-check wall.', why: 'Inaccessible or challenged pages are not real content updates.', next: 'Ignore until a normal page snapshot returns.', url };
  }
  const added = rawAdded.filter((s) => !BOILERPLATE_RE.test(s));
  if (!added.length) {
    if (!fromH) return undefined;
    return { level: 'watch', evidence: 'Watched page changed with only boilerplate or cookie copy.', why: 'Footer, legal, and cookie edits rarely signal a business change.', next: 'Wait for substantive page copy before acting.', url };
  }
  const pick = (re: RegExp) => added.find((s) => re.test(s));
  const expansion = pick(LOCATION_RE), service = pick(SERVICE_RE), pricing = pick(PRICING_RE);
  const excerpt = expansion ?? service ?? pricing;
  if (excerpt) {
    const offer = expansion ? 'a plan for routing enquiries to the right office' : service
      ? 'an example follow-up for enquiries about the new service' : 'a simple way to track which plans generate sales questions';
    return {
      level: 'research', evidence: `New website copy: “${clean(excerpt, 120)}”`,
      why: 'A change to the public offer could affect how the team handles enquiries.',
      next: 'Check the page for a dated announcement. An edited sentence can describe an existing offer.',
      opener: `I noticed “${clean(excerpt, 65)}” on your site. Would it be useful if I sent ${offer}?`, url,
    };
  }
  return { level: 'watch', evidence: `Page edit: “${clean(added[0], 105)}”`,
    why: 'This could be routine content or inventory rotation.', next: 'Wait for a change to the offer or how customers can enquire.', url };
}

function intentWebsiteVisits(c: CellChange, nowMs: number): SignalIntent | undefined {
  const fromN = numOf(c.from) ?? 0;
  const td = dataOf(c.to);
  const toN = numOf(c.to) ?? numOf(td.visits30d) ?? 0;
  if (toN <= 0 || toN <= fromN) return undefined;
  const lastMs = parseMs(td.lastVisit);
  const stale = lastMs != null && (nowMs - lastMs) / DAY_MS > 14;
  const pages = Array.isArray(td.pages) ? td.pages.map((p) => {
    const o = asObj(p);
    const raw = typeof p === 'string' ? p : String(o.path ?? '');
    return { path: clean(raw.split(/[?#]/)[0], 50), views: Math.max(1, Number(o.views) || 1) };
  }).filter((p) => p.path.startsWith('/')) : [];
  const commercial = pages.filter((p) => COMMERCIAL_PATH_RE.test(p.path));
  const commViews = commercial.reduce((n, p) => n + p.views, 0);
  if (!stale && toN >= 2 && commercial.length && (commViews >= 2 || commercial.length >= 2 || (numOf(td.pageviews30d) ?? 0) >= 3)) {
    const list = [...new Set(commercial.map((p) => p.path.split('/').slice(0, 2).join('/')))].slice(0, 3).join(', ');
    return { level: 'research', evidence: `Internal hint: ${toN} recent account visits including ${list}.`, why: 'Repeated commercial page views merit prioritizing account research without mentioning site tracking.', next: 'Review account fit internally and find a public hook before reaching out.' };
  }

  return { level: 'watch', evidence: `Internal hint: ${toN} ${stale ? 'older' : 'recent'} site ${toN === 1 ? 'visit' : 'visits'}.`, why: 'Light, older, or non-commercial traffic is not enough on its own.', next: 'Wait for repeat commercial page activity or a public signal.' };
}

function intentContract(c: CellChange, nowMs: number): SignalIntent | undefined {
  const fromId = clean(headline(c.from), 60), toId = clean(headline(c.to), 60);
  if (!toId || fromId.toLowerCase() === toId.toLowerCase()) return undefined;
  const td = dataOf(c.to);
  const latest = asObj(td.latest ?? (Array.isArray(td.awards) ? td.awards[0] : undefined));
  const agency = clean(latest.agency, 60), desc = clean(latest.description, 80);
  const amount = latest.amount == null || latest.amount === '' ? NaN : Number(latest.amount);
  const amtText = Number.isFinite(amount) && amount > 0 ? `$${amount >= 1e6 ? `${(amount / 1e6).toFixed(1)}M` : amount >= 1e3 ? `${Math.round(amount / 1e3)}k` : Math.round(amount)}` : '';
  const startMs = parseMs(latest.start);
  const age = startMs != null ? (nowMs - startMs) / DAY_MS : 0;
  const url = safeUrl(latest.url);
  if (age > 180 || (Number.isFinite(amount) && amount <= 0)) {
    return { level: 'watch', evidence: `Contract record ${toId}${agency ? ` (${agency})` : ''} is older or non-positive.`, why: 'Historical awards or de-obligations rarely create immediate new work.', next: 'Watch for fresh positive contract awards.', url };
  }
  const ev = `Contract award ${toId}${amtText ? ` (${amtText})` : ''}${agency ? ` from ${agency}` : ''}${desc ? `: ${desc}` : ''}.`;
  if (startMs != null && age >= 0 && age <= 90 && (agency || desc)) {
    return { level: 'research', evidence: ev, why: 'A public contract may add delivery and reporting work.', next: 'Check the recipient and scope in the original award.', opener: `I saw the ${agency ? `${agency} ` : ''}contract award. Would a sample delivery and reporting checklist help?`, url };
  }
  return { level: 'research', evidence: ev, why: 'Contract award details need a quick check for timing and relevance.', next: 'Open the award record to confirm scope before reaching out.', url };
}

function intentFiling(c: CellChange, nowMs: number): SignalIntent | undefined {
  const fromS = clean(headline(c.from), 140), toS = clean(headline(c.to), 140);
  if (!toS || fromS.toLowerCase() === toS.toLowerCase()) return undefined;
  const td = dataOf(c.to);
  const latest = asObj(Array.isArray(td.filings) ? td.filings[0] : undefined);
  if (c.kind === 'funding_sec') {
    const filed = clean(latest.filed ?? toS, 30), filer = clean(latest.company, 60), form = clean(latest.form ?? 'Form D', 20);
    const ms = parseMs(filed);
    const url = safeUrl(latest.url);
    if (ms != null && (nowMs - ms) / DAY_MS > 90) return { level: 'watch', evidence: `Older SEC ${form} filed ${filed}.`, why: 'Filings older than a quarter are usually stale for outreach.', next: 'Monitor for newer filings.', url };
    return { level: 'research', evidence: `SEC ${form} filed ${filed}${filer ? ` by ${filer}` : ''}.`, why: 'Form D filings can indicate a private raise, though name matches must be verified.', next: 'Open the EDGAR record to confirm the filer and offering details.', url };
  }
  if (c.kind === 'sec_filings') {
    const filed = clean(latest.filed, 30), url = safeUrl(latest.url);
    const events = Array.isArray(latest.events) ? latest.events.map((e) => clean(e, 40)).filter(Boolean).join(', ') : toS;
    const ms = parseMs(filed);
    if ((ms != null && (nowMs - ms) / DAY_MS > 60) || /restructuring|layoffs|bankruptcy|delisting|impairment|terminated/i.test(events) || !/executive|acquisition|material agreement|change in control|new debt|auditor/i.test(events)) {
      return { level: 'watch', evidence: `SEC filing update: ${toS}.`, why: 'Routine, older, or sensitive filings are not a direct outreach hook.', next: 'Monitor for clearer commercial announcements.', url };
    }
    return { level: 'research', evidence: `Recent SEC filing: ${toS}.`, why: 'Material 8-K events often shift leadership or priorities once confirmed in the filing text.', next: 'Read the filing summary to verify relevance before reaching out.', url };
  }
  const date = clean(latest.date, 30), cat = clean(latest.category, 40);
  const num = clean(td.number, 16);
  const url = /^[A-Za-z0-9]{1,12}$/.test(num) ? `https://find-and-update.company-information.service.gov.uk/company/${num}/filing-history` : undefined;
  const ms = parseMs(date);
  if ((ms != null && (nowMs - ms) / DAY_MS > 60) || !/officers|persons-with-significant-control|capital|change-of-name|incorporation/i.test(`${cat} ${toS}`)) {
    return { level: 'watch', evidence: `UK filing recorded: ${toS}.`, why: 'Routine statutory filings rarely indicate a timely outreach reason.', next: 'Watch for leadership or structural updates.', url };
  }
  return { level: 'research', evidence: `Recent UK filing: ${toS}.`, why: 'Officer or structural filings can mark a leadership transition once verified.', next: 'Check the Companies House filing details before reaching out.', url };
}

function intentNews(c: CellChange, nowMs: number): SignalIntent | undefined {
  const fromS = clean(headline(c.from), 140), title = clean(headline(c.to), 120);
  if (!title || fromS.toLowerCase() === title.toLowerCase()) return undefined;
  const td = dataOf(c.to);
  const first = asObj(Array.isArray(td.items) ? td.items[0] : Array.isArray(td.articles) ? td.articles[0] : Array.isArray(td.stories) ? td.stories[0] : undefined);
  const dateMs = parseMs(td.latestDate ?? first.date ?? first.seendate ?? first.created_at);
  const url = safeUrl(td.url ?? first.link ?? first.url ?? first.hn);
  if (dateMs != null && (nowMs - dateMs) / DAY_MS > 14) {
    return { level: 'watch', evidence: `Older news mention: "${clean(title, 95)}".`, why: 'Coverage older than two weeks is usually stale for timely outreach.', next: 'Wait for a fresher update before reaching out.', url };
  }
  if (NEWS_NEG_RE.test(title)) {
    return { level: 'watch', evidence: `Sensitive news mention: "${clean(title, 95)}".`, why: 'Negative or sensitive press is not an appropriate cold-outreach hook.', next: 'Hold outreach and monitor the situation.', url };
  }
  if (NEWS_ACT_RE.test(title)) {
    const short = clean(title, 92);
    return { level: 'research', evidence: `News: “${short}”`,
      why: 'The story may mention an expansion, new project or change in leadership.',
      next: 'Confirm the company, date and project in the original article. Only offer help tied to a specific task.', url };
  }

  return { level: 'research', evidence: `Recent mention: "${clean(title, 95)}".`, why: 'A new headline appeared, though its relevance to the business needs checking.', next: 'Skim the article to confirm company match and angle before reaching out.', url };
}

export function signalIntent(change: CellChange, now: Date): SignalIntent | undefined {
  if (!change || change.type !== 'signal' || !change.kind) return undefined;
  const nowMs = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
  switch (change.kind) {
    case 'tech_stack': return finish(intentTechStack(change));
    case 'hiring': return finish(intentHiring(change));
    case 'website_audit': return finish(intentAudit(change));
    case 'website_change': return finish(intentWebsiteChange(change));
    case 'website_visits': return finish(intentWebsiteVisits(change, nowMs));
    case 'gov_contracts': return finish(intentContract(change, nowMs));
    case 'funding_sec':
    case 'sec_filings':
    case 'uk_filings': return finish(intentFiling(change, nowMs));
    case 'news':
    case 'gdelt':
    case 'hacker_news': return finish(intentNews(change, nowMs));
    default: return undefined;
  }
}
