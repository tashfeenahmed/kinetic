export interface Tracking {
  url: string;
  reachable: boolean;
  https: boolean;
  problem: string | null;
}

export interface VisitorSettings {
  respect_dnt: boolean;
  retention_days: number;
  alert_threshold: number;
  alert_on: 'targets' | 'all' | 'off';
  alert_slack: boolean;
  alert_webhook_url: string | null;
  target_domains: string[];
  auto_push_table_id: number | null;
  auto_push_score: number | null;
}

export interface VisitCounts {
  sessions: number;
  companies: number;
  people: number;
  high_intent: number;
}

export interface Overview {
  trend?: VisitCounts & { days: number; daily: Array<VisitCounts & { date: string }> };
  tracking: Tracking;
  sites: number;
  sessions_24h: number;
  sessions_7d: number;
  companies_7d: number;
  people_7d: number;
  high_intent: number;
  identified_rate: number;
  settings: VisitorSettings;
}

export interface Site {
  id: number;
  domain: string;
  name: string;
  site_key: string;
  key_pages: string[];
  last_hit_at: string | null;
  verified_at: string | null;
  created_at?: string;
  sessions_7d: number;
  script_url: string;
  snippet: string;
}

export interface PageStat {
  path: string;
  views: number;
}

export interface CompanyPerson {
  id: number;
  email: string;
  name: string | null;
  title: string | null;
}

export interface CompanyProfile {
  industry: string | null;
  employees: unknown;
  description: string | null;
  location: unknown;
  linkedin: string | null;
}

export interface Company {
  id: number;
  name: string;
  domain: string | null;
  source: string;
  visits: number;
  pageviews: number;
  key_pageviews: number;
  score: number;
  visits_30d: number;
  first_seen_at: string;
  last_seen_at: string;
  top_pages: PageStat[];
  people: CompanyPerson[];
  profile: CompanyProfile | null;
  pushed_table_id: number | null;
}

export interface SessionEvent {
  type: 'pageview' | 'click' | 'identify' | string;
  path: string;
  url?: string;
  title: string;
  duration_s: number;
  at: string | null;
}

export interface CompanySession {
  id: number;
  site: string;
  started_at: string;
  last_seen_at: string;
  pageviews: number;
  key_pages: number;
  duration_s: number;
  score: number;
  landing_url?: string | null;
  referrer: string | null;
  utm: { source: string | null; medium: string | null; campaign: string | null };
  person: { email: string; name: string | null } | null;
  paths: Record<string, number>;
  events: SessionEvent[];
}

export interface CompanyDetail extends Company {
  sessions: CompanySession[];
}

export interface Person {
  id: number;
  email: string;
  name: string | null;
  title: string | null;
  lead_id: number | null;
  company: string | null;
  company_id: number | null;
  company_domain: string | null;
  source: string;
  visits: number;
  pageviews: number;
  score: number;
  last_seen_at: string;
  top_pages: PageStat[];
  summary: string;
}

export interface FeedItem {
  id: number;
  type: 'pageview' | 'click' | 'identify';
  path: string;
  url: string;
  title: string;
  duration_s: number;
  at: string;
  site: string;
  company: { id: number; name: string; domain: string | null; score: number } | null;
  person: { id: number; email: string; name: string | null } | null;
  network: { status: string; name: string | null } | null;
  referrer: string | null;
  utm_source: string | null;
}

export interface GtmKeyInfo {
  key: string;
  label: string;
  set: boolean;
  fromEnv: boolean;
  preview: string;
}

export function trackingSetupPath(pathname: string, search: string) {
  const returnTo = `${pathname}${search}`;
  return `/integrations?returnTo=${encodeURIComponent(returnTo)}#tracking`;
}

export function safeExternalUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}
