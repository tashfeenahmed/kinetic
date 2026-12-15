export interface WorkspaceStats {
  emails_sent: number;
  leads_contacted: number;
  unique_opens: number;
  bounced: number;
  unique_replies: number;
  interested: number;
  meetings: number;
  won: number;
  won_value: number;
  open_deals: number;
  unsubscribed: number;
  reply_rate: number;
  interested_rate: number;
  bounce_rate: number;
  open_rate: number;
  active_campaigns: number;
  launched_campaigns: number;
  connected_senders: number;
  disconnected_senders: number;
  total_leads: number;
  unread_replies: number;
  scheduled_emails: number;
}

export interface ChartPoint {
  date: string;
  sent: number;
  opened: number;
  replied: number;
  interested: number;
  bounced: number;
  unsubscribed: number;
}

export type MetricKey = 'sent' | 'replied' | 'interested';

export interface HomeReply {
  id: number;
  from_name: string | null;
  from_email: string;
  subject: string | null;
  preview: string;
  category: string;
  label?: string;
  read: boolean;
  interested: boolean;
  received_at: string;
  campaign_name?: string | null;
}

export interface HomeTable {
  id: number;
  name: string;
  row_count: number;
  updated_at: string;
}

export interface HomeSignal {
  intent?: { level: 'act' | 'research' | 'watch'; evidence: string };
  rowId?: number;
  columnId?: number;
  source?: string;
  row?: unknown;
  label?: string;
  column?: string;
  table?: string;
  to?: unknown;
  at?: string;
  replyId?: number;
  campaignId?: number;
  tableId?: number;
}

export interface HomeVisitorOverview {
  sites: number;
  high_intent: number;
  companies_7d: number;
  settings?: { alert_threshold: number };
}

export interface HomeVisitorCompany {
  id: number;
  name: string;
  domain: string | null;
  visits: number;
  score: number;
  last_seen_at: string;
  top_pages?: { path: string; views: number }[];
}

export interface HomeRedditProject {
  id: number;
  name: string;
  active: boolean;
  last_scan_at: string | null;
  counts?: Record<string, number>;
}

export interface HomeRedditOverview {
  projects: HomeRedditProject[];
}

export interface UpNextItem {
  id: string;
  kind: 'reply' | 'visitor' | 'reddit' | 'signal';
  title: string;
  subtitle: string;
  at?: string | null;
  to: string;
  unread?: boolean;
  avatarSeed?: string;
  badge?: string;
}

export function formatShortValue(v: unknown): string {
  const h = v && typeof v === 'object' && !Array.isArray(v) && 'value' in (v as Record<string, unknown>)
    ? (v as Record<string, unknown>).value
    : v;
  if (h == null) return '';
  return Array.isArray(h) ? h.join(', ') : typeof h === 'object' ? JSON.stringify(h) : String(h);
}

export function formatChartDate(iso: string, includeWeekday = false): string {
  if (!iso) return '—';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    ...(includeWeekday ? { weekday: 'short' } : {}),
    month: 'short',
    day: 'numeric',
    ...(dateOnly ? { timeZone: 'UTC' } : {}),
  });
}

export function formatLocalLongDate(now: Date): string {
  return now.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

export function timeOfDayGreeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}
