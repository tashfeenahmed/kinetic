/**
 * Paid data credits: Apollo, Hunter, Prospeo and People Data Labs.
 *
 * The free steps (website + web search read with AI, pattern + SMTP check) run first in
 * every email/people waterfall; these vendors are the fallback. Each call that spends a
 * credit is metered here per calendar month, every vendor has a monthly budget (its free
 * allowance by default), and a waterfall skips a vendor once its budget is used up.
 * Hunter and Prospeo also report their live balance, shown next to the local count.
 */
import type { Db } from '../../db/db.ts';
import { getSetting, setSetting } from '../../settings.ts';
import type { Settings, SettingKey } from '../settings.ts';
import { getJson } from '../lib/http.ts';

export type CreditProvider = 'apollo' | 'hunter' | 'prospeo' | 'pdl' | 'quickemailverification' | 'verifalia' | 'reoon';
export const CREDIT_PROVIDERS: CreditProvider[] = ['apollo', 'hunter', 'prospeo', 'pdl', 'quickemailverification', 'verifalia', 'reoon'];

export const PROVIDER_INFO: Record<CreditProvider, { label: string; key: SettingKey; extraKeys?: SettingKey[]; freeMonthly: number; freeDaily?: number; note: string }> = {
  apollo: { label: 'Apollo', key: 'APOLLO_API_KEY', freeMonthly: 100, note: 'Paid plans: people search free, 1 credit per email revealed. The free plan only allows company lookups' },
  hunter: { label: 'Hunter', key: 'HUNTER_API_KEY', freeMonthly: 50, note: 'Free plan: 50 credits/month (email finder 1, verifier 0.5, domain search 1 per 10 emails)' },
  prospeo: { label: 'Prospeo', key: 'PROSPEO_API_KEY', freeMonthly: 75, note: 'Free plan: 75 credits/month (1 per email found, 1 per search page)' },
  pdl: { label: 'People Data Labs', key: 'PDL_API_KEY', freeMonthly: 100, note: 'Free plan: 100 records/month; emails and phones hidden' },
  quickemailverification: { label: 'QuickEmailVerification', key: 'QUICKEMAILVERIFICATION_API_KEY', freeMonthly: 3000, freeDaily: 100, note: 'Free plan: 100 verifications/day (~3,000/month), resets daily UTC' },
  verifalia: { label: 'Verifalia', key: 'VERIFALIA_USERNAME', extraKeys: ['VERIFALIA_PASSWORD'], freeMonthly: 750, freeDaily: 25, note: 'Free plan: 25 verifications/day (~750/month), resets midnight UTC' },
  reoon: { label: 'Reoon', key: 'REOON_API_KEY', freeMonthly: 600, freeDaily: 20, note: 'Free plan: 20 verifications/day (~600/month) + 100 signup credits; unknowns refunded' },
};

/** Waterfall step ids that spend a vendor's credits. */
export const STEP_PROVIDER: Record<string, CreditProvider> = {
  apollo: 'apollo', hunter: 'hunter', prospeo: 'prospeo', pdl: 'pdl',
  quickemailverification: 'quickemailverification', verifalia: 'verifalia', reoon: 'reoon',
};

const month = (d = new Date()) => d.toISOString().slice(0, 7);
const dayKey = (d = new Date()) => `d:${d.toISOString().slice(0, 10)}`;

/** Record credits spent (only call when the vendor actually charged, i.e. returned data). */
export function useCredits(db: Db | undefined, provider: CreditProvider, credits: number, now = new Date()) {
  if (!db || !(credits > 0)) return;
  const at = now.toISOString();
  db.run(`INSERT INTO provider_usage (provider, month, calls, credits, last_at) VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(provider, month) DO UPDATE SET calls = calls + 1, credits = credits + excluded.credits, last_at = excluded.last_at`,
  [provider, month(now), credits, at]);
  if (PROVIDER_INFO[provider].freeDaily) {
    db.run(`INSERT INTO provider_usage (provider, month, calls, credits, last_at) VALUES (?, ?, 1, ?, ?)
      ON CONFLICT(provider, month) DO UPDATE SET calls = calls + 1, credits = credits + excluded.credits, last_at = excluded.last_at`,
    [provider, dayKey(now), credits, at]);
  }
}

export function usedThisMonth(db: Db, provider: CreditProvider, now = new Date()): { calls: number; credits: number; last_at: string | null } {
  return db.get('SELECT calls, credits, last_at FROM provider_usage WHERE provider = ? AND month = ?', [provider, month(now)]) ?? { calls: 0, credits: 0, last_at: null };
}

export function usedToday(db: Db, provider: CreditProvider, now = new Date()): { calls: number; credits: number; last_at: string | null } {
  return db.get('SELECT calls, credits, last_at FROM provider_usage WHERE provider = ? AND month = ?', [provider, dayKey(now)]) ?? { calls: 0, credits: 0, last_at: null };
}

/** Mark a daily-quota provider as exhausted for the remainder of today (UTC) after a 402/429 quota error. */
export function noteDailyExhausted(db: Db | undefined, provider: CreditProvider, now = new Date()) {
  if (!db) return;
  const key = `quota_exhausted:${provider}:${now.toISOString().slice(0, 10)}`;
  db.run(
    `INSERT INTO health_dns_cache (key, value, listed_since, checked_at) VALUES (?, '1', NULL, ?)
     ON CONFLICT(key) DO UPDATE SET value = '1', checked_at = excluded.checked_at`,
    [key, now.toISOString()],
  );
}

export function isDailyExhausted(db: Db, provider: CreditProvider, now = new Date()): boolean {
  const key = `quota_exhausted:${provider}:${now.toISOString().slice(0, 10)}`;
  return !!db.get('SELECT 1 FROM health_dns_cache WHERE key = ?', [key]);
}

export function budgets(db: Db): Record<CreditProvider, number> {
  let saved: Partial<Record<CreditProvider, number>> = {};
  try { saved = JSON.parse(getSetting(db, 'credit_budgets') || '{}'); } catch { /* defaults */ }
  return Object.fromEntries(CREDIT_PROVIDERS.map((p) => [p, Number.isFinite(saved[p]) ? Number(saved[p]) : PROVIDER_INFO[p].freeMonthly])) as Record<CreditProvider, number>;
}

export function setBudgets(db: Db, patch: Partial<Record<CreditProvider, number>>) {
  const next = { ...budgets(db) };
  for (const p of CREDIT_PROVIDERS) if (patch[p] != null) next[p] = Math.max(0, Math.round(Number(patch[p])));
  setSetting(db, 'credit_budgets', JSON.stringify(next));
  return next;
}

/** Why a vendor must be skipped right now (monthly budget or daily free quota used up), or null. */
export function budgetBlock(db: Db, provider: CreditProvider, now = new Date()): string | null {
  const info = PROVIDER_INFO[provider];
  const budget = budgets(db)[provider];
  const used = usedThisMonth(db, provider, now).credits;
  if (used >= budget) return `monthly budget reached (${fmt(used)}/${budget})`;
  if (isDailyExhausted(db, provider, now)) return 'daily quota reached (resets 00:00 UTC)';
  // Enforce the free daily cap locally only when the user kept the free monthly budget;
  // raising the monthly budget above the free tier assumes a paid plan without the daily cap.
  if (info.freeDaily && budget <= info.freeMonthly) {
    const today = usedToday(db, provider, now).credits;
    if (today >= info.freeDaily) return `daily free quota reached (${fmt(today)}/${info.freeDaily}, resets 00:00 UTC)`;
  }
  return null;
}

// ---- plan blocks: a vendor refuses an endpoint on the account's plan (e.g. Apollo free) ----
// Recorded per waterfall step ("work_email:apollo") against the key in use, so a new key or
// an upgrade is retried; also retried after a week in case the plan changed.
const PLAN_BLOCK_TTL = 7 * 86_400_000;
type PlanBlocks = Record<string, { provider: CreditProvider; reason: string; key: string; at: string }>;
const keyTag = (v: string | undefined) => (v ? v.slice(-6) : '');

function planBlocks(db: Db): PlanBlocks {
  try { return JSON.parse(getSetting(db, 'credit_plan_blocks') || '{}'); } catch { return {}; }
}

/**
 * True when an error means "your plan (or account) doesn't allow this" rather than a passing
 * failure: Apollo's free plan refusing people endpoints, or Hunter restricting a new account.
 */
export function isPlanError(e: any): boolean {
  if (![402, 403, 429].includes(e?.status)) return false;
  const body = JSON.stringify(e?.body ?? e?.message ?? '');
  if (e.status === 429) return /restricted_account|account was restricted/i.test(body);
  return /API_INACCESSIBLE|not included in your|upgrade your plan|plan does not|not available on (the|your) (free )?plan/i.test(body);
}

export function notePlanBlock(settings: Settings, step: string, provider: CreditProvider, e: any) {
  const all = planBlocks(settings.db);
  const body = e?.body;
  const reason = String(body?.errors?.[0]?.details ?? body?.error ?? e?.message ?? 'not on this plan').replace(/\s+/g, ' ').slice(0, 200);
  all[step] = { provider, reason, key: keyTag(settings.get(PROVIDER_INFO[provider].key)), at: new Date().toISOString() };
  setSetting(settings.db, 'credit_plan_blocks', JSON.stringify(all));
}

/** Why this waterfall step can't run on the vendor plan, or null. */
export function planBlock(settings: Settings, step: string, provider: CreditProvider): string | null {
  const b = planBlocks(settings.db)[step];
  // A restricted account is often lifted once the user logs in, so check again after a few hours.
  const ttl = /restricted/i.test(b?.reason ?? '') ? 6 * 3_600_000 : PLAN_BLOCK_TTL;
  if (!b || b.key !== keyTag(settings.get(PROVIDER_INFO[provider].key)) || Date.now() - Date.parse(b.at) > ttl) return null;
  return /restricted/i.test(b.reason) ? 'account restricted' : 'not on your plan';
}

function planBlockedSteps(settings: Settings, provider: CreditProvider): { steps: string[]; reason: string | null } {
  const active = Object.entries(planBlocks(settings.db)).filter(([step, b]) => b.provider === provider && planBlock(settings, step, provider));
  return { steps: active.map(([step]) => step.split(':')[0]!), reason: active[0]?.[1].reason ?? null };
}

const fmt = (n: number) => String(Math.round(n * 10) / 10);

// ---- live balances (free account endpoints), cached for 10 minutes ----
const liveCache = new Map<CreditProvider, { at: number; v: Live | null }>();
interface Live { remaining: number | null; used?: number | null; available?: number | null; resets?: string | null; plan?: string | null }

async function live(settings: Settings, p: CreditProvider): Promise<Live | null> {
  const key = settings.get(PROVIDER_INFO[p].key);
  if (!key) return null;
  const hit = liveCache.get(p);
  if (hit && Date.now() - hit.at < 600_000) return hit.v;
  let v: Live | null = null;
  try {
    if (p === 'hunter') {
      const d = await getJson('https://api.hunter.io/v2/account', { query: { api_key: key }, timeoutMs: 10_000 });
      const c = d?.data?.requests?.credits;
      v = { remaining: c ? Number(c.remaining ?? Number(c.available) - Number(c.used)) : null, used: c?.used ?? null, available: c?.available ?? null, resets: d?.data?.reset_date ?? null, plan: d?.data?.plan_name ?? null };
    } else if (p === 'prospeo') {
      const d = await getJson('https://api.prospeo.io/account-information', { headers: { 'X-KEY': key }, timeoutMs: 10_000 });
      const r = d?.response ?? d;
      v = { remaining: r?.remaining_credits ?? null, used: r?.used_credits ?? null, resets: r?.next_quota_renewal_date ?? null, plan: r?.current_plan ?? null };
    } else if (p === 'reoon') {
      const d = await getJson('https://emailverifier.reoon.com/api/v1/check-account-balance/', { query: { key }, timeoutMs: 10_000 });
      if (d?.status === 'success') {
        const daily = Number(d.remaining_daily_credits ?? 0);
        const instant = Number(d.remaining_instant_credits ?? 0);
        v = { remaining: daily + instant, resets: 'daily UTC', plan: daily ? `${daily} daily + ${instant} instant` : null };
      }
    }
  } catch { v = null; }
  liveCache.set(p, { at: Date.now(), v });
  return v;
}

/** Everything the Credits panel shows. */
export async function creditsOverview(settings: Settings) {
  const db = settings.db;
  const b = budgets(db);
  return Promise.all(CREDIT_PROVIDERS.map(async (p) => {
    const info = PROVIDER_INFO[p];
    const used = usedThisMonth(db, p);
    const today = info.freeDaily ? usedToday(db, p) : null;
    const connected = settings.has(info.key) && (info.extraKeys ?? []).every((k) => settings.has(k));
    return {
      id: p, label: info.label, note: info.note, connected,
      month: month(), used: Math.round(used.credits * 10) / 10, calls: used.calls, last_at: used.last_at,
      budget: b[p], free_monthly: info.freeMonthly,
      daily_used: today ? Math.round(today.credits * 10) / 10 : null,
      free_daily: info.freeDaily ?? null,
      blocked: connected ? budgetBlock(db, p) : null,
      ...(() => { const b = connected ? planBlockedSteps(settings, p) : { steps: [], reason: null }; return { plan_blocked: b.steps, plan_reason: b.reason }; })(),
      live: connected ? await live(settings, p) : null,
    };
  }));
}
