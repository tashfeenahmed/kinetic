/**
 * The prospect searches that need no API key and no AI model: what each one asks for
 * and the request it sends to POST /api/gtm/find.
 */
export type FreeSourceId = 'companies' | 'google_maps' | 'jobs' | 'people';

export interface FreeSource {
  id: FreeSourceId;
  label: string;
  /** What the main box asks for. */
  field: string;
  placeholder: string;
  /** Second box (local businesses only). */
  place?: { field: string; placeholder: string };
  /** Where the results come from. */
  from: string;
  examples: { query: string; place?: string }[];
  /** Counted noun for the result message. */
  one: string;
  many: string;
}

export const FREE_SOURCES: readonly FreeSource[] = [
  {
    id: 'companies', label: 'Startups', field: 'What they do', placeholder: 'e.g. restaurant software',
    from: 'Searches the public Y Combinator directory. No key needed.',
    examples: [{ query: 'restaurant software' }, { query: 'point of sale' }, { query: 'developer tools' }],
    one: 'company', many: 'companies',
  },
  {
    id: 'google_maps', label: 'Local businesses', field: 'Type of business', placeholder: 'e.g. dentist',
    place: { field: 'City or area', placeholder: 'e.g. Galway, Ireland' },
    from: 'Searches OpenStreetMap, or Google Maps if you add a key.',
    examples: [{ query: 'dentist', place: 'Galway, Ireland' }, { query: 'accountant', place: 'Leeds, UK' }, { query: 'restaurant', place: 'Austin, Texas' }],
    one: 'business', many: 'businesses',
  },
  {
    id: 'jobs', label: 'Open jobs', field: 'Company website', placeholder: 'e.g. stripe.com',
    from: 'Reads public job boards such as Greenhouse, Lever and Ashby. No key needed.',
    examples: [{ query: 'stripe.com' }, { query: 'linear.app' }],
    one: 'open job', many: 'open jobs',
  },
  {
    id: 'people', label: 'Developers', field: 'GitHub organisation', placeholder: 'e.g. vercel',
    from: 'Lists public members of a GitHub organisation. No key needed.',
    examples: [{ query: 'vercel' }, { query: 'supabase' }],
    one: 'person', many: 'people',
  },
];

const FREE_LIMIT = 50;

export const freeSource = (id: FreeSourceId): FreeSource => FREE_SOURCES.find((s) => s.id === id)!;

/** The request body for a free search, or null while a required box is still empty. */
export function freeSearchBody(id: FreeSourceId, query: string, place = '') {
  const q = query.trim();
  const where = place.trim();
  if (!q || (freeSource(id).place && !where)) return null;
  if (id === 'google_maps') return { mode: id, query: q, params: { location: where }, limit: FREE_LIMIT, table_name: `${q} · ${where}`.slice(0, 60) };
  return { mode: id, query: q, limit: FREE_LIMIT };
}

/** "Found 25 businesses (OpenStreetMap)." */
export function freeResultMessage(id: FreeSourceId, rows: number, source: string): string {
  const s = freeSource(id);
  return `Found ${rows} ${rows === 1 ? s.one : s.many} (${source}).`;
}
