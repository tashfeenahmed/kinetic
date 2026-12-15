/**
 * Enquiry options signal: fetches a single public page (no link crawling or form
 * submission) and extracts a conservative, stable sorted list of visible enquiry
 * actions (valuation, viewing, appointment, demo, quote, free trial, pricing, etc.)
 * from real interactive anchors, buttons, and accessible names.
 */
import { Parser } from 'htmlparser2';
import { toDomain } from '../lib/sandbox.ts';
import { fetchFirst, looksBlocked, siteVariants, type SignalInput } from './signals.ts';
import type { Ctx, Hit } from './types.ts';

const hiddenTags = new Set(['head', 'script', 'style', 'svg', 'iframe', 'template', 'noscript']);
const HIDDEN_STYLE_RE = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important)?\s*(?:;|$)/i;

const MAX_LABEL_CHARS = 72;
const MAX_LABEL_WORDS = 10;

// Reject editorial/informational/account links so articles, FAQs and legal links never look like enquiry CTAs.
const NOISE_RE = /\b(?:blog|article|articles|guide|guides|tips|checklist|faq|faqs|policy|policies|terms|privacy|cookie|cookies|cancel|unsubscribe|reschedule|login|log\s+in|sign\s+in|case\s+study|case\s+studies|podcast|webinar|whitepaper|ebook|e-book|report|documentation|docs|webhook|how\s+to|why|about\s+our|read\s+more|learn\s+more\s+about|news|press)\b/i;

// Ordered from most specific to more general; first match wins per candidate label.
const ENQUIRY_RULES: readonly [string, RegExp][] = [
  ['Request a valuation', /\b(?:(?:request|book|arrange|schedule|get|order|ask\s+for)\s+(?:a\s+|an\s+|your\s+)?(?:(?:free|instant|online|no[- ]obligation|quick|property|home|house|sales|rental|lettings?|market|expert|accurate)\s+){0,3}(?:valuation|market\s+appraisal|property\s+appraisal|appraisal)|(?:free|instant|online|property|home|house|sales|rental|lettings?|market)\s+(?:(?:free|instant|online|property|home|house|market)\s+)?(?:valuation|market\s+appraisal)|valuation\s+request|value\s+(?:my|your)\s+(?:home|house|property)|(?:what(?:'s|\s+is)|how\s+much\s+is)\s+(?:my|your)\s+(?:home|house|property)\s+worth)\b/i],
  ['Book a viewing', /\b(?:(?:book|arrange|request|schedule|organize|organise)\s+(?:a\s+|an\s+|your\s+)?(?:(?:private|property|home|house|in[- ]person|virtual|live|guided|campus|showroom|office|site|free)\s+){0,2}(?:viewing|tour|showing)|viewing\s+request)\b/i],
  ['Book a demo', /\b(?:(?:book|request|schedule|get|arrange)\s+(?:a\s+|an\s+|your\s+)?(?:(?:free|live|personalized|personalised|custom|guided|1[- ]on[- ]1|private|product|interactive)\s+){0,2}demo|demo\s+request|live\s+demo)\b/i],
  ['Request a quote', /\b(?:(?:request|get|ask\s+for|receive|obtain|start)\s+(?:a\s+|an\s+|your\s+)?(?:(?:free|instant|online|quick|custom|tailored|no[- ]obligation|personalized|personalised|project|price|pricing)\s+){0,3}(?:quote|quotation|estimate|proposal)|(?:free|instant|online|quick|custom|no[- ]obligation)\s+(?:(?:free|instant|online|quick|custom)\s+)?(?:quote|quotation|estimate)|(?:quote|quotation|estimate)\s+request)\b/i],
  ['Free trial', /\b(?:(?:start|begin|get|claim|activate|try)\s+(?:a\s+|an\s+|your\s+)?(?:\d{1,2}[- ]day\s+)?free\s+trial|(?:\d{1,2}[- ]day\s+)?free\s+trial|free\s+\d{1,2}[- ]day\s+trial|try\s+(?:it\s+|us\s+)?(?:for\s+)?free|(?:start|get\s+started)\s+(?:for\s+)?free)\b/i],
  ['Pricing', /^(?:(?:view|see|check|explore|compare|our)\s+)?(?:pricing(?:\s+(?:plans?|tiers?|options?|packages?))?|pricing\s*(?:&|and|\/)\s*(?:plans?|rates?|fees?|packages?)|(?:plans?|rates?|fees?|packages?)\s*(?:&|and|\/)\s*pricing)$|^compare\s+plans$/i],
  ['Request a callback', /\b(?:(?:request|arrange|schedule|book|get)\s+(?:a\s+|an\s+)?(?:free\s+)?call\s?back|call\s+me\s+back|call\s?back\s+request)\b/i],
  ['Contact sales', /\b(?:(?:contact|talk\s+to|speak\s+(?:to|with)|chat\s+(?:to|with)|ask|reach|connect\s+with|enquire\s+with|inquire\s+with)\s+(?:our\s+)?sales(?:\s+team)?|sales\s+(?:enquiry|inquiry))\b/i],
  ['Book an appointment', /\b(?:(?:book|schedule|make|request|arrange)\s+(?:a\s+|an\s+|your\s+)?(?:(?:free|initial|intro|introductory|online|in[- ]person|phone|video|discovery|strategy|1[- ]on[- ]1|private|dental|clinic|salon)\s+){0,2}(?:appointment|consultation|call|meeting|visit|session|table)|reserve\s+(?:a\s+)?table|free\s+(?:initial\s+)?consultation|appointment\s+request)\b|^(?:book\s+(?:now|online)|online\s+booking|book\s+a\s+slot)$/i],
  ['Make an enquiry', /\b(?:(?:make|send|submit|start)\s+(?:a\s+|an\s+)?(?:(?:general|new|online|quick|property|booking|course|wedding|event)\s+)?(?:enquiry|inquiry)|(?:enquire|inquire)\s+(?:now|online|today|here)|(?:online|general|quick)\s+(?:enquiry|inquiry))\b|^(?:enquire|inquire)$/i],
];

function normalizeLabel(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[’‘`]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[\s>»›→←↗•·|+\-*!?:.,()[\]]+/, '')
    .replace(/[\s>»›→←↗•·|+\-*!?:.,()[\]]+$/, '')
    .trim();
}

/** Map a single interactive element label / accessible name to a canonical enquiry type, or null. */
export function classifyEnquiryLabel(raw: string): string | null {
  const clean = normalizeLabel(raw);
  if (clean.length < 4 || clean.length > MAX_LABEL_CHARS) return null;
  if (clean.split(' ').length > MAX_LABEL_WORDS) return null;
  if (NOISE_RE.test(clean)) return null;
  for (const [label, re] of ENQUIRY_RULES) {
    if (re.test(clean)) return label;
  }
  return null;
}

/** Only read public controls. Keep the active label bounded and never follow a link. */
export function extractEnquiryPaths(html: string): string[] {
  const found = new Set<string>();
  const add = (text?: string) => {
    if (!text || text.length > 250) return;
    const label = classifyEnquiryLabel(text);
    if (label) found.add(label);
  };
  let depth = 0, hiddenAt = 0;
  let active: { depth: number; text: string } | undefined;
  const parser = new Parser({
    onopentag(name, attrs) {
      depth++;
      if (hiddenAt) return;
      if (hiddenTags.has(name) || 'hidden' in attrs || attrs['aria-hidden']?.toLowerCase() === 'true'
        || 'disabled' in attrs || attrs['aria-disabled']?.toLowerCase() === 'true' || HIDDEN_STYLE_RE.test(attrs.style ?? '')) {
        hiddenAt = depth;
        return;
      }
      if (name === 'img' && active) add(attrs.alt);
      const input = name === 'input' && /^(submit|button|image)$/i.test(attrs.type ?? '');
      if (input || name === 'button' || (name === 'a' && 'href' in attrs) || /^(button|link)$/i.test(attrs.role ?? '')) {
        add(attrs['aria-label']);
        add(attrs.title);
        if (input) add(attrs.type === 'image' ? attrs.alt : attrs.value);
        else active = { depth, text: '' };
      }
    },
    ontext(text) {
      if (!hiddenAt && active && active.text.length <= 250) active.text += ' ' + text.slice(0, 251);
    },
    onclosetag() {
      if (active?.depth === depth) {
        add(active.text);
        active = undefined;
      }
      if (hiddenAt === depth) hiddenAt = 0;
      depth--;
    },
  });
  parser.end(html);
  return [...found].sort();
}

function httpUrl(raw: string): string | null {
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    return !u.username && !u.password && (u.protocol === 'http:' || u.protocol === 'https:') ? u.toString() : null;
  } catch {
    return null;
  }
}

function targetUrls(input: SignalInput): string[] {
  const target = input.target?.trim() ?? '';
  const domain = toDomain(input.domain);
  if (target) {
    const resolved = target.startsWith('/') ? (domain ? `https://${domain}${target}` : '') : target;
    const url = resolved ? httpUrl(resolved) : null;
    return url ? [url] : [];
  }
  if (!domain) return [];
  const base = httpUrl(`https://${domain}`);
  if (!base) return [];
  return siteVariants(base);
}

function previousReading(prev: unknown): { value: string[]; url?: string } | null {
  if (!prev || typeof prev !== 'object' || Array.isArray(prev)) return null;
  const p = prev as { value?: unknown; data?: { url?: unknown } };
  const url = typeof p.data?.url === 'string' && p.data.url ? p.data.url : undefined;
  if (Array.isArray(p.value)) {
    return { value: p.value.filter((v): v is string => typeof v === 'string'), url };
  }
  // Engine stores empty array hits as `{ value: null, data: { url } }`.
  if (p.value === null && url) {
    return { value: [], url };
  }
  return null;
}

export async function enquiryPaths(input: SignalInput, ctx: Ctx): Promise<Hit | null> {
  const urls = targetUrls(input);
  if (!urls.length) return null;
  const page = await fetchFirst(urls);
  const text = page.text.replace(/\s+/g, ' ').trim();
  const prev = previousReading(ctx.prev);
  const source = new URL(page.url);
  source.search = source.hash = '';
  const url = source.href;
  // A bot wall or error page is not a real reading: keep the last good reading (or skip baseline on first run).
  if (looksBlocked(page.status, page.title, text)) {
    if (prev) {
      ctx.log(`${url}: page looks blocked or broken (HTTP ${page.status}), keeping the last reading`);
      return { value: prev.value, data: { url: prev.url ?? url } };
    }
    ctx.log(`${url}: page looks blocked or broken (HTTP ${page.status}), skipping baseline`);
    return null;
  }
  const paths = extractEnquiryPaths(page.html);
  ctx.log(`${url}: ${paths.length ? paths.join(', ') : 'no enquiry options found'}`);
  return { value: paths, data: { url } };
}
