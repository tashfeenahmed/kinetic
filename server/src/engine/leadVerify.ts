/**
 * Lead email verification waterfall for outreach (Leads page, CSV imports, Campaigns).
 *
 * Runs cheapest/free checks first and only spends paid credits when a free check cannot
 * settle the address:
 *   1. Syntax & common domain typo detection (free, instant)
 *   2. Recipient domain DNS/MX + resolvable MX host check (free, cached 12h)
 *   3. Disposable email domain check (free)
 *   4. SMTP mailbox check over port 25 (free; auto-skips instantly if port 25 is blocked)
 *   5. Paid verification APIs in cost order, respecting monthly credit budgets:
 *      MillionVerifier → ZeroBounce → Hunter
 *
 * Results are cached per email for 7 days in `health_dns_cache` so overlapping lists never
 * burn credits twice. Invalid leads are marked `bounced` and removed from pending campaign slots.
 */
import type { Ctx } from '../context.ts';
import type { Row } from '../db/db.ts';
import { checkRecipientDomain } from './recipientDomain.ts';
import { cancelScheduled } from './sequencer.ts';
import { classifyEmailDomain } from '../gtm/providers/free.ts';
import { isPort25Blocked, smtpOptions, smtpVerify } from '../gtm/lib/smtp.ts';
import { hunterVerify, millionVerifier, quickEmailVerify, reoonVerify, verifaliaVerify, zeroBounce } from '../gtm/providers/vendors.ts';
import { budgetBlock, PROVIDER_INFO, type CreditProvider } from '../gtm/providers/credits.ts';
import type { SettingKey } from '../gtm/settings.ts';
import type { Ctx as GtmCtx, Hit } from '../gtm/providers/types.ts';

export type VerifyVerdict = 'valid' | 'invalid' | 'catch_all' | 'risky' | 'unknown';

export interface VerificationResult {
  verdict: VerifyVerdict;
  provider: string;
  reason?: string;
  issues?: string[];
  role_based: boolean;
  cached?: boolean;
  checked_at: string;
}

export interface LeadVerifySummary {
  checked: number;
  verified: number;
  invalid: number;
  risky: number;
  unknown: number;
  skipped: number;
  providers_used: string[];
  configured_verifiers: string[];
  warnings: string[];
  results: {
    lead_id: number;
    email: string;
    status: string;
    verdict: VerifyVerdict;
    provider: string;
    reason?: string;
    role_based: boolean;
  }[];
}

const CACHE_MS = 7 * 86_400_000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** High-confidence typos of major consumer domains. */
const DOMAIN_TYPOS: Record<string, string> = {
  'gmial.com': 'gmail.com',
  'gmal.com': 'gmail.com',
  'gamil.com': 'gmail.com',
  'gnail.com': 'gmail.com',
  'gmaill.com': 'gmail.com',
  'gmail.co': 'gmail.com',
  'gmail.cm': 'gmail.com',
  'gmail.con': 'gmail.com',
  'hotmial.com': 'hotmail.com',
  'hotmal.com': 'hotmail.com',
  'hotmail.co': 'hotmail.com',
  'hotmail.con': 'hotmail.com',
  'outlok.com': 'outlook.com',
  'outllok.com': 'outlook.com',
  'outlook.con': 'outlook.com',
  'yaho.com': 'yahoo.com',
  'yahooo.com': 'yahoo.com',
  'yahoo.con': 'yahoo.com',
  'icloud.co': 'icloud.com',
  'icloud.con': 'icloud.com',
  'protonmial.com': 'protonmail.com',
};

/** Common shared/role inbox prefixes (higher bounce & spam-complaint rates in cold email). */
const ROLE_PREFIXES = new Set([
  'abuse', 'accounts', 'admin', 'administrator', 'billing', 'careers', 'compliance',
  'contact', 'enquiries', 'enquiry', 'feedback', 'finance', 'hello', 'help', 'helpdesk',
  'hr', 'info', 'inquiries', 'inquiry', 'jobs', 'legal', 'mail', 'marketing', 'media',
  'no-reply', 'noreply', 'office', 'ops', 'orders', 'postmaster', 'press', 'privacy',
  'recruiting', 'recruitment', 'sales', 'security', 'service', 'support', 'team',
  'webmaster',
]);

export function detectDomainTypo(domain: string): string | null {
  return DOMAIN_TYPOS[domain.toLowerCase()] ?? null;
}

export function isRoleAddress(email: string): boolean {
  const local = email.trim().toLowerCase().split('@')[0]?.split('+')[0] ?? '';
  return ROLE_PREFIXES.has(local);
}

/** Which mailbox-level verification APIs are configured in Integrations. */
export function configuredVerifiers(ctx: Ctx): string[] {
  const s = ctx.gtm?.settings;
  if (!s) return [];
  const out: string[] = [];
  if (s.get('QUICKEMAILVERIFICATION_API_KEY')) out.push('quickemailverification');
  if (s.get('VERIFALIA_USERNAME') && s.get('VERIFALIA_PASSWORD')) out.push('verifalia');
  if (s.get('REOON_API_KEY')) out.push('reoon');
  if (s.get('HUNTER_API_KEY')) out.push('hunter');
  if (s.get('MILLIONVERIFIER_API_KEY')) out.push('millionverifier');
  if (s.get('ZEROBOUNCE_API_KEY')) out.push('zerobounce');
  return out;
}

export interface VerifyEmailOptions {
  skipPaid?: boolean;
  skipSmtp?: boolean;
  force?: boolean;
}

/** Test hook to override provider calls without real network traffic. */
export type CustomVerifierFn = (ctx: Ctx, email: string, opts: VerifyEmailOptions) => Promise<VerificationResult>;
let customVerifier: CustomVerifierFn | null = null;
export function setLeadVerifier(fn: CustomVerifierFn | null) {
  customVerifier = fn;
}

function gtmCtx(ctx: Ctx): GtmCtx | null {
  if (!ctx.gtm) return null;
  return { settings: ctx.gtm.settings, log: () => {} };
}

function normalizeVerdict(v: string | undefined): VerifyVerdict {
  if (v === 'valid' || v === 'invalid' || v === 'catch_all' || v === 'risky' || v === 'unknown') return v;
  return 'unknown';
}

export async function verifyEmailAddress(ctx: Ctx, rawEmail: string, opts: VerifyEmailOptions = {}): Promise<VerificationResult> {
  if (customVerifier) return customVerifier(ctx, rawEmail, opts);

  const email = rawEmail.trim().toLowerCase();
  const checkedAt = ctx.now().toISOString();
  const roleBased = isRoleAddress(email);

  // 1. Syntax & common typo check (free, instant).
  if (!EMAIL_RE.test(email)) {
    return { verdict: 'invalid', provider: 'syntax', reason: 'invalid email syntax', role_based: roleBased, checked_at: checkedAt };
  }
  const domain = email.split('@')[1]!;
  const typo = detectDomainTypo(domain);
  if (typo) {
    return { verdict: 'invalid', provider: 'syntax', reason: `likely typo (did you mean ${typo}?)`, role_based: roleBased, checked_at: checkedAt };
  }

  // Return cached verdict if fresh (avoids spending paid credits twice on overlapping lists).
  const cacheKey = `verify:${email}`;
  if (!opts.force) {
    const cached = ctx.db.get('SELECT value, checked_at FROM health_dns_cache WHERE key = ?', [cacheKey]);
    if (cached && ctx.now().getTime() - Date.parse(cached.checked_at) < CACHE_MS) {
      try {
        const parsed = JSON.parse(cached.value) as VerificationResult;
        // Re-check if cached result was only 'unknown' and a paid verifier is now available.
        if (parsed.verdict !== 'unknown' || opts.skipPaid || configuredVerifiers(ctx).length === 0) {
          return { ...parsed, cached: true };
        }
      } catch { /* ignore corrupt cache */ }
    }
  }

  const saveCache = (res: VerificationResult) => {
    if (res.verdict === 'unknown') return res;
    ctx.db.run(
      `INSERT INTO health_dns_cache (key, value, listed_since, checked_at) VALUES (?, ?, NULL, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, checked_at = excluded.checked_at`,
      [cacheKey, JSON.stringify(res), checkedAt],
    );
    return res;
  };

  // 2. Recipient domain DNS/MX check (free, cached 12h).
  const rcpt = await checkRecipientDomain(ctx, email);
  if (rcpt.verdict === 'dead') {
    return saveCache({ verdict: 'invalid', provider: 'dns', reason: rcpt.why ?? 'domain cannot receive mail', role_based: roleBased, checked_at: checkedAt });
  }

  // 3. Disposable / freemail check (free, cached 24h).
  const domainKind = await classifyEmailDomain(domain).catch(() => 'business' as const);
  if (domainKind === 'disposable') {
    return saveCache({ verdict: 'invalid', provider: 'disposable', reason: 'disposable email domain', role_based: roleBased, checked_at: checkedAt });
  }
  const isFreemail = domainKind === 'freemail';

  // 4. Free SMTP probe over port 25 (auto-skips immediately once port 25 is detected blocked).
  let smtpReason: string | undefined;
  if (!opts.skipSmtp) {
    const smtpOpts = ctx.gtm ? smtpOptions(ctx.gtm.settings) : {};
    const smtp = await smtpVerify(email, { ...smtpOpts, timeoutMs: 8_000, greylistRetryMs: 0 }).catch(() => null);
    if (smtp && (smtp.verdict === 'valid' || smtp.verdict === 'invalid')) {
      return saveCache({
        verdict: smtp.verdict,
        provider: 'smtp',
        reason: smtp.verdict === 'valid' ? 'accepted by mail server' : (smtp.reply || smtp.reason),
        role_based: roleBased,
        checked_at: checkedAt,
      });
    }
    if (smtp?.verdict === 'catch_all' && (opts.skipPaid || configuredVerifiers(ctx).length === 0)) {
      return saveCache({ verdict: 'catch_all', provider: 'smtp', reason: 'domain accepts all addresses (catch-all)', role_based: roleBased, checked_at: checkedAt });
    }
    smtpReason = smtp?.reply || smtp?.reason;
  }

  // 5. HTTPS verification waterfall: free recurring daily-quota APIs first (auto-rotating when
  //    one hits its daily/monthly cap), then paid APIs.
  const gc = gtmCtx(ctx);
  const issues: string[] = [];
  if (gc && !opts.skipPaid) {
    const apiSteps: {
      id: string;
      label: string;
      requires: SettingKey[];
      budgetKey?: CreditProvider;
      run: (i: { email: string }, c: GtmCtx) => Promise<Hit | null>;
    }[] = [
      { id: 'quickemailverification', label: PROVIDER_INFO.quickemailverification.label, requires: ['QUICKEMAILVERIFICATION_API_KEY'], budgetKey: 'quickemailverification', run: quickEmailVerify },
      { id: 'verifalia', label: PROVIDER_INFO.verifalia.label, requires: ['VERIFALIA_USERNAME', 'VERIFALIA_PASSWORD'], budgetKey: 'verifalia', run: verifaliaVerify },
      { id: 'reoon', label: PROVIDER_INFO.reoon.label, requires: ['REOON_API_KEY'], budgetKey: 'reoon', run: reoonVerify },
      { id: 'hunter', label: PROVIDER_INFO.hunter.label, requires: ['HUNTER_API_KEY'], budgetKey: 'hunter', run: hunterVerify },
      { id: 'millionverifier', label: 'MillionVerifier', requires: ['MILLIONVERIFIER_API_KEY'], run: millionVerifier },
      { id: 'zerobounce', label: 'ZeroBounce', requires: ['ZEROBOUNCE_API_KEY'], run: zeroBounce },
    ];
    for (const step of apiSteps) {
      if (!step.requires.every((k) => gc.settings.get(k))) continue;
      if (step.budgetKey) {
        const block = budgetBlock(ctx.db, step.budgetKey);
        if (block) {
          issues.push(`${step.label}: ${block}`);
          continue;
        }
      }
      try {
        const hit = await step.run({ email }, gc);
        const verdict = normalizeVerdict(hit?.value == null ? undefined : String(hit.value));
        if (verdict !== 'unknown') {
          const reason = hit?.data?.sub_status || hit?.data?.reason || hit?.data?.result || hit?.data?.status || verdict;
          return saveCache({
            verdict,
            provider: step.id,
            reason: String(reason),
            ...(issues.length ? { issues } : {}),
            role_based: roleBased,
            checked_at: checkedAt,
          });
        }
      } catch (err: any) {
        ctx.log.warn({ err, provider: step.id, email }, 'email verification provider failed');
        const postBlock = step.budgetKey ? budgetBlock(ctx.db, step.budgetKey) : null;
        const msg = postBlock ?? String(err?.message ?? err).slice(0, 140);
        issues.push(`${step.label}: ${msg}`);
      }
    }
  }

  // 6. Fallback when only DNS/MX could run.
  if (isFreemail) {
    return {
      verdict: 'risky',
      provider: 'dns',
      reason: issues.length ? `free mail provider; verification skipped (${issues[0]})` : 'free mail provider; mailbox unconfirmed',
      ...(issues.length ? { issues } : {}),
      role_based: roleBased,
      checked_at: checkedAt,
    };
  }
  if (issues.length > 0) {
    return {
      verdict: 'unknown',
      provider: 'dns',
      reason: `Verification could not complete (${issues.join('; ')})`,
      issues,
      role_based: roleBased,
      checked_at: checkedAt,
    };
  }
  const noVerifiers = configuredVerifiers(ctx).length === 0;
  const fallbackReason = isPort25Blocked()
    ? 'domain has MX; outbound port 25 is blocked — add QuickEmailVerification, Verifalia, Reoon, Hunter or MillionVerifier in Integrations'
    : (smtpReason ? `domain has MX; mailbox unconfirmed (${smtpReason})` : 'domain has MX; mailbox unconfirmed');
  const fallbackIssues = noVerifiers && isPort25Blocked()
    ? ['No email verifier configured — add QuickEmailVerification, Verifalia, or Reoon in Settings → Integrations']
    : undefined;
  return { verdict: 'unknown', provider: 'dns', reason: fallbackReason, ...(fallbackIssues ? { issues: fallbackIssues } : {}), role_based: roleBased, checked_at: checkedAt };
}

function verdictToLeadStatus(verdict: VerifyVerdict): 'verified' | 'bounced' | 'risky' | 'unknown' {
  if (verdict === 'valid') return 'verified';
  if (verdict === 'invalid') return 'bounced';
  if (verdict === 'catch_all' || verdict === 'risky') return 'risky';
  return 'unknown';
}

function safeJson(s: unknown): Record<string, unknown> {
  try { return JSON.parse(String(s || '{}')); } catch { return {}; }
}

/**
 * Verifies a batch of leads, updates their `status` + `source_detail.verification`, and
 * removes invalid leads from pending/in-sequence campaign slots so they never bounce.
 */
export async function verifyLeads(
  ctx: Ctx,
  workspaceId: number,
  leadIds: number[],
  opts: { mode?: 'unverified' | 'all'; skipPaid?: boolean; force?: boolean; concurrency?: number } = {},
): Promise<LeadVerifySummary> {
  const uniqueIds = [...new Set(leadIds)].slice(0, 500);
  const summary: LeadVerifySummary = {
    checked: 0, verified: 0, invalid: 0, risky: 0, unknown: 0, skipped: 0,
    providers_used: [], configured_verifiers: configuredVerifiers(ctx), warnings: [], results: [],
  };
  if (!uniqueIds.length) return summary;

  const ph = uniqueIds.map(() => '?').join(',');
  const rows = ctx.db.all<Row>(`SELECT * FROM leads WHERE workspace_id = ? AND id IN (${ph})`, [workspaceId, ...uniqueIds]);
  const mode = opts.mode ?? 'unverified';
  const toCheck: Row[] = [];
  for (const lead of rows) {
    if (lead.status === 'unsubscribed') { summary.skipped++; continue; }
    if (lead.status === 'bounced' && !(mode === 'all' && opts.force)) { summary.skipped++; continue; }
    if (mode === 'unverified' && lead.status === 'verified') { summary.skipped++; continue; }
    toCheck.push(lead);
  }

  const providers = new Set<string>();
  const warnings = new Set<string>();
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 5, 10));
  let idx = 0;

  const worker = async () => {
    while (idx < toCheck.length) {
      const lead = toCheck[idx++]!;
      const res = await verifyEmailAddress(ctx, lead.email, { skipPaid: opts.skipPaid, force: opts.force });
      const nextStatus = verdictToLeadStatus(res.verdict);
      const now = ctx.now().toISOString();
      const detail = {
        ...safeJson(lead.source_detail),
        verification: {
          verdict: res.verdict,
          provider: res.provider,
          reason: res.reason ?? null,
          role_based: res.role_based,
          checked_at: res.checked_at,
        },
      };

      ctx.db.tx(() => {
        ctx.db.update('leads', lead.id, { status: nextStatus, source_detail: JSON.stringify(detail), updated_at: now });
        if (nextStatus === 'bounced') {
          const reason = `verification failed (${res.reason ?? res.provider})`;
          ctx.db.run(
            `UPDATE campaign_leads SET status = 'bounced', next_due_at = NULL WHERE lead_id = ? AND status IN ('pending','in_sequence')`,
            [lead.id],
          );
          cancelScheduled(ctx, { leadId: lead.id }, reason);
        }
      });

      providers.add(res.provider);
      for (const issue of res.issues ?? []) warnings.add(issue);
      summary.checked++;
      if (nextStatus === 'verified') summary.verified++;
      else if (nextStatus === 'bounced') summary.invalid++;
      else if (nextStatus === 'risky') summary.risky++;
      else summary.unknown++;
      summary.results.push({
        lead_id: lead.id,
        email: lead.email,
        status: nextStatus,
        verdict: res.verdict,
        provider: res.provider,
        reason: res.reason,
        role_based: res.role_based,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, toCheck.length) }, () => worker()));
  summary.providers_used = [...providers];
  summary.warnings = [...warnings];
  return summary;
}
