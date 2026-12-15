import { fmtDateTime } from '../../lib/format.ts';

export const SCHEDULE_LABELS: Record<string, string> = {
  off: 'Manual only',
  hourly: 'Every hour',
  daily: 'Every day',
  weekly: 'Every week',
};

const SCHEDULE_MS: Record<string, number> = {
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 7 * 86_400_000,
};

export const FALLBACK_SOURCES: { id: string; label: string; ready: boolean }[] = [
  { id: 'google_maps', label: 'Local businesses (Google Maps / OpenStreetMap)', ready: true },
  { id: 'funding_rounds', label: 'Recently funded companies (official filings: US, UK, FR, ES, CH, NO)', ready: true },
  { id: 'company_lookalikes', label: 'Lookalike companies', ready: true },
  { id: 'people_lookalikes', label: 'Lookalike people', ready: true },
  { id: 'find_companies', label: 'Companies (YC directory, then AI web search)', ready: true },
  { id: 'ai_companies', label: 'Companies (AI web search)', ready: false },
  { id: 'yc_companies', label: 'YC directory', ready: true },
  { id: 'apollo_companies', label: 'Apollo companies', ready: false },
  { id: 'apollo_people', label: 'Apollo people', ready: false },
  { id: 'github_people', label: 'GitHub org members', ready: true },
  { id: 'jobs', label: 'Public job boards', ready: true },
  { id: 'hacker_news', label: 'Hacker News (launches, who is hiring, people asking for a tool)', ready: true },
  { id: 'hubspot_contacts', label: 'HubSpot contacts', ready: false },
  { id: 'hubspot_companies', label: 'HubSpot companies', ready: false },
];

export const PARAM_HINTS: Record<string, string> = {
  google_maps: '{"query": "dental clinics", "location": "Manchester", "radius_km": 10} or {"query": "coffee shop", "bbox": {"south": …, "west": …, "north": …, "east": …}}',
  funding_rounds: '{"countries": "us,uk,fr,es,ch,no", "sector": "tech", "days": 7} — sector: tech | health | fintech | energy | consumer; or "keywords": "robots, drones"',
  company_lookalikes: '{"seeds": ["stripe.com", "adyen.com"]} or {"table_id": 12}',
  people_lookalikes: '{"seeds": ["VP Sales", "Head of Revenue"], "companies": ["ramp.com"], "location": "UK"}',
  find_companies: '{"query": "restaurant POS"}',
  ai_companies: '{"query": "B2B payroll software in the UK"}',
  yc_companies: '{"query": "fintech", "batch": "W24", "region": "Europe", "hiring": "yes"}',
  apollo_companies: '{"keywords": "logistics", "locations": "Germany", "employees": "11-50"}',
  apollo_people: '{"titles": "Head of Sales", "domains": "ramp.com", "seniorities": "vp,director"}',
  github_people: '{"org": "vercel"} or {"domain": "vercel.com"}',
  jobs: '{"domains": "ramp.com, linear.app", "keywords": "sales"}',
  hacker_news: '{"mode": "launches", "keywords": "crm", "days": 30} — mode: launches | hiring (with "months") | intent',
  hubspot_contacts: '{}',
  hubspot_companies: '{}',
};

export interface SourceFieldSpec {
  key: string;
  label: string;
  kind: 'text' | 'number' | 'select' | 'list' | 'table';
  placeholder?: string;
  hint?: string;
  required?: boolean;
  min?: number;
  max?: number;
  options?: { value: string; label: string }[];
  aliases?: string[];
  /** Semantic group used to carry values across sources without silent loss. */
  semantic?: 'query' | 'location' | 'domains' | 'titles';
  /** Half-width layout hint inside a 2-column grid. */
  half?: boolean;
  /** Only render when predicate returns true for current params. */
  showWhen?: (params: Record<string, unknown>) => boolean;
}

export interface SourceSchema {
  fields: SourceFieldSpec[];
  emptyNote?: string;
  /** At least one of these fields (or an advanced param) must be filled. */
  requireAny?: { keys: string[]; message: string };
}

export const SOURCE_SCHEMAS: Record<string, SourceSchema> = {
  google_maps: {
    fields: [
      { key: 'query', label: 'Search terms', kind: 'text', required: true, semantic: 'query', placeholder: 'e.g. dental clinics, coffee shops, plumbers' },
      { key: 'location', label: 'Location', kind: 'text', required: true, semantic: 'location', half: true, placeholder: 'e.g. Manchester, UK or Berlin' },
      { key: 'radius_km', label: 'Radius (km)', kind: 'number', half: true, min: 1, max: 200, aliases: ['radiusKm'], placeholder: 'e.g. 10', hint: 'Optional. Uses the city area if blank.' },
    ],
  },
  funding_rounds: {
    fields: [
      { key: 'keywords', label: 'Keywords (optional)', kind: 'text', semantic: 'query', aliases: ['query'], placeholder: 'e.g. robotics, payroll, AI' },
      {
        key: 'sector', label: 'Sector', kind: 'select', half: true,
        options: [
          { value: '', label: 'Any sector' },
          { value: 'tech', label: 'Tech' },
          { value: 'fintech', label: 'Fintech' },
          { value: 'health', label: 'Health' },
          { value: 'energy', label: 'Energy' },
          { value: 'consumer', label: 'Consumer' },
        ],
      },
      { key: 'days', label: 'Lookback (days)', kind: 'number', half: true, min: 1, max: 90, placeholder: '7', hint: '1–90 days (defaults to 7).' },
      { key: 'countries', label: 'Countries (optional)', kind: 'text', semantic: 'location', aliases: ['country'], placeholder: 'us, uk, fr, es, ch, no (or all)', hint: 'Leave blank to check all supported registers.' },
    ],
  },
  company_lookalikes: {
    fields: [
      { key: 'seeds', label: 'Seed company domains', kind: 'list', semantic: 'domains', aliases: ['domains', 'query'], placeholder: 'e.g. stripe.com, adyen.com', hint: 'Comma-separated domains to match against.' },
      { key: 'table_id', label: 'Or use seeds from a table', kind: 'table', hint: 'Optional. Pulls up to 25 seed domains from an existing table.' },
    ],
    requireAny: { keys: ['seeds', 'table_id'], message: 'Enter at least one seed company domain or choose a seed table.' },
  },
  people_lookalikes: {
    fields: [
      { key: 'seeds', label: 'Target job titles', kind: 'list', semantic: 'titles', aliases: ['titles', 'query'], placeholder: 'e.g. VP Sales, Head of Revenue', hint: 'Comma-separated roles to look for.' },
      { key: 'companies', label: 'Target companies (optional)', kind: 'list', semantic: 'domains', half: true, placeholder: 'e.g. ramp.com, linear.app' },
      { key: 'location', label: 'Location (optional)', kind: 'text', semantic: 'location', half: true, placeholder: 'e.g. United Kingdom, Austin' },
    ],
    requireAny: { keys: ['seeds', 'table_id'], message: 'Enter at least one job title to look for.' },
  },
  find_companies: {
    fields: [
      { key: 'query', label: 'Search terms', kind: 'text', required: true, semantic: 'query', placeholder: 'e.g. restaurant POS, B2B payroll software' },
    ],
  },
  ai_companies: {
    fields: [
      { key: 'query', label: 'Search terms', kind: 'text', required: true, semantic: 'query', placeholder: 'e.g. B2B payroll software in the UK' },
    ],
  },
  yc_companies: {
    fields: [
      { key: 'query', label: 'Search terms', kind: 'text', semantic: 'query', placeholder: 'e.g. fintech, developer tools' },
      { key: 'batch', label: 'Batch (optional)', kind: 'text', half: true, placeholder: 'e.g. W24, S24' },
      { key: 'region', label: 'Region (optional)', kind: 'text', semantic: 'location', half: true, placeholder: 'e.g. Europe, United States' },
      {
        key: 'hiring', label: 'Hiring status', kind: 'select',
        options: [
          { value: '', label: 'Any' },
          { value: 'yes', label: 'Hiring only' },
          { value: 'no', label: 'Not hiring' },
        ],
      },
    ],
    requireAny: { keys: ['query', 'batch', 'region', 'hiring', 'status'], message: 'Enter search terms or choose at least one filter.' },
  },
  apollo_companies: {
    fields: [
      { key: 'keywords', label: 'Keywords', kind: 'text', semantic: 'query', placeholder: 'e.g. logistics, B2B SaaS' },
      { key: 'locations', label: 'Locations', kind: 'text', semantic: 'location', half: true, placeholder: 'e.g. Germany, United Kingdom' },
      { key: 'employees', label: 'Employee ranges', kind: 'text', half: true, placeholder: 'e.g. 11-50, 51-200' },
    ],
    requireAny: { keys: ['keywords', 'locations', 'employees'], message: 'Enter keywords, a location, or an employee range.' },
  },
  apollo_people: {
    fields: [
      { key: 'titles', label: 'Job titles', kind: 'text', semantic: 'titles', half: true, placeholder: 'e.g. Head of Sales, VP Engineering' },
      { key: 'domains', label: 'Company domains', kind: 'text', semantic: 'domains', half: true, placeholder: 'e.g. ramp.com, linear.app' },
      { key: 'locations', label: 'Locations (optional)', kind: 'text', semantic: 'location', half: true, placeholder: 'e.g. London, New York' },
      { key: 'seniorities', label: 'Seniorities (optional)', kind: 'text', half: true, placeholder: 'e.g. vp, director, c_suite' },
    ],
    requireAny: { keys: ['titles', 'domains', 'locations', 'seniorities'], message: 'Enter at least one filter (titles, domains, locations, or seniorities).' },
  },
  github_people: {
    fields: [
      { key: 'org', label: 'GitHub org', kind: 'text', semantic: 'query', half: true, placeholder: 'e.g. vercel' },
      { key: 'domain', label: 'Or company domain', kind: 'text', semantic: 'domains', half: true, placeholder: 'e.g. vercel.com' },
    ],
    requireAny: { keys: ['org', 'domain', 'query'], message: 'Enter a GitHub org name or a company domain.' },
  },
  jobs: {
    fields: [
      { key: 'domains', label: 'Company domains', kind: 'text', required: true, semantic: 'domains', aliases: ['query'], placeholder: 'e.g. ramp.com, linear.app', hint: 'Comma-separated domains whose public job boards to check.' },
      { key: 'keywords', label: 'Role keywords (optional)', kind: 'text', semantic: 'query', placeholder: 'e.g. sales, account executive' },
    ],
  },
  hacker_news: {
    fields: [
      {
        key: 'mode', label: 'Feed', kind: 'select', half: true,
        options: [
          { value: 'launches', label: 'Show HN / Launch HN' },
          { value: 'hiring', label: 'Who is hiring' },
          { value: 'intent', label: 'People asking for a tool' },
        ],
      },
      {
        key: 'days', label: 'Lookback (days)', kind: 'number', half: true, min: 1, max: 365, placeholder: '30',
        showWhen: (p) => p.mode !== 'hiring',
      },
      {
        key: 'months', label: 'Threads (months)', kind: 'number', half: true, min: 1, max: 12, placeholder: '1',
        showWhen: (p) => p.mode === 'hiring',
      },
      { key: 'keywords', label: 'Keywords (optional)', kind: 'text', semantic: 'query', aliases: ['query'], placeholder: 'e.g. crm, billing, analytics' },
    ],
  },
  hubspot_contacts: {
    fields: [],
    emptyNote: 'Imports contacts from your connected HubSpot account. No extra search terms are needed.',
  },
  hubspot_companies: {
    fields: [],
    emptyNote: 'Imports companies from your connected HubSpot account. No extra search terms are needed.',
  },
};

const FALLBACK_SCHEMA: SourceSchema = {
  fields: [
    { key: 'query', label: 'Search terms', kind: 'text', semantic: 'query', placeholder: 'Enter search terms' },
  ],
};

export function getSourceSchema(source: string): SourceSchema {
  return SOURCE_SCHEMAS[source] ?? FALLBACK_SCHEMA;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function isPopulated(v: unknown): boolean {
  if (v == null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'boolean') return true;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as Record<string, unknown>).length > 0;
  return false;
}

function splitList(raw: string): string[] {
  return raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
}

/** Read a field's display value from params (checking aliases if the canonical key is unset). */
export function readFieldValue(params: Record<string, unknown>, field: SourceFieldSpec): string {
  const keys = [field.key, ...(field.aliases ?? [])];
  for (const k of keys) {
    const v = params[k];
    if (v == null || v === '') continue;
    if (field.kind === 'list') {
      if (Array.isArray(v)) {
        return v
          .map((item) => (typeof item === 'string' ? item : isPlainObject(item) && typeof item.title === 'string' ? item.title : ''))
          .filter(Boolean)
          .join(', ');
      }
      return String(v);
    }
    return String(v);
  }
  if (field.key === 'mode' && field.kind === 'select') return 'launches';
  return '';
}

/** True when a `list` field currently holds structured objects (e.g. people_lookalikes seed objects) best edited in Advanced JSON. */
export function hasStructuredListValue(params: Record<string, unknown>, field: SourceFieldSpec): boolean {
  if (field.kind !== 'list') return false;
  const v = params[field.key];
  return Array.isArray(v) && v.some((item) => typeof item !== 'string');
}

/** Update one plain field inside params while keeping unrelated/advanced keys intact. */
export function updateFieldInParams(
  params: Record<string, unknown>,
  field: SourceFieldSpec,
  rawValue: string,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...params };
  // Remove legacy alias keys once the canonical key is edited via the plain form.
  for (const alias of field.aliases ?? []) delete next[alias];

  const trimmed = rawValue.trim();
  if (!trimmed) {
    delete next[field.key];
    return next;
  }

  if (field.kind === 'number' || field.kind === 'table') {
    const n = Number(trimmed);
    if (Number.isFinite(n)) next[field.key] = n;
    else next[field.key] = trimmed;
  } else if (field.kind === 'list') {
    const items = splitList(rawValue);
    if (items.length) next[field.key] = items;
    else delete next[field.key];
  } else {
    next[field.key] = rawValue;
  }

  // When switching Hacker News feed, clean up the opposite lookback field so params stay tidy.
  if (field.key === 'mode') {
    if (trimmed === 'hiring') delete next.days;
    else delete next.months;
  }
  return next;
}

/** Trim string fields before sending to the API. */
export function cleanParamsForSubmit(params: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') {
      const t = v.trim();
      if (t) out[k] = t;
    } else if (Array.isArray(v)) {
      const cleaned = v.map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => (typeof x === 'string' ? x.length > 0 : x != null));
      if (cleaned.length) out[k] = cleaned;
    } else {
      out[k] = v;
    }
  }
  return out;
}

/** Return keys in params that are not handled by the source's plain fields (e.g. bbox, min_score). */
export function getExtraAdvancedKeys(source: string, params: Record<string, unknown>): string[] {
  const schema = getSourceSchema(source);
  const handled = new Set<string>();
  for (const f of schema.fields) {
    handled.add(f.key);
    for (const a of f.aliases ?? []) handled.add(a);
  }
  return Object.keys(params).filter((k) => !handled.has(k) && isPopulated(params[k]));
}

export interface ValidationResult {
  fieldErrors: Record<string, string>;
  formError?: string;
}

export function validateSourceParams(source: string, params: Record<string, unknown>): ValidationResult {
  const schema = getSourceSchema(source);
  const fieldErrors: Record<string, string> = {};

  for (const field of schema.fields) {
    if (field.showWhen && !field.showWhen(params)) continue;
    const val = readFieldValue(params, field).trim();

    if (field.required) {
      // Local businesses can use bbox or center in Advanced JSON instead of a text location.
      const hasGeoOverride = source === 'google_maps' && field.key === 'location' && (isPopulated(params.bbox) || isPopulated(params.center));
      if (!val && !hasGeoOverride) {
        fieldErrors[field.key] = `Enter ${field.label.toLowerCase()}.`;
        continue;
      }
    }

    if (field.kind === 'number' && val) {
      const n = Number(val);
      if (!Number.isFinite(n)) {
        fieldErrors[field.key] = 'Enter a valid number.';
      } else if (field.min != null && n < field.min) {
        fieldErrors[field.key] = `Must be at least ${field.min}.`;
      } else if (field.max != null && n > field.max) {
        fieldErrors[field.key] = `Must be ${field.max} or less.`;
      }
    }
  }

  let formError: string | undefined;
  if (schema.requireAny) {
    const anyFilled = schema.requireAny.keys.some((k) => {
      const field = schema.fields.find((f) => f.key === k);
      if (field) return readFieldValue(params, field).trim().length > 0;
      return isPopulated(params[k]);
    });
    if (!anyFilled) {
      formError = schema.requireAny.message;
      const firstKey = schema.fields[0]?.key;
      if (firstKey && !fieldErrors[firstKey]) fieldErrors[firstKey] = schema.requireAny.message;
    }
  }

  return { fieldErrors, formError };
}

/**
 * When the user changes Source, preserve their previous source draft and carry over
 * compatible values (search terms, location, domains, titles) so nothing is silently lost.
 */
export function transferParamsOnSourceChange(
  fromSource: string,
  toSource: string,
  fromParams: Record<string, unknown>,
  savedTargetParams?: Record<string, unknown>,
): { nextParams: Record<string, unknown>; unmappedKeys: string[] } {
  const fromSchema = getSourceSchema(fromSource);
  const toSchema = getSourceSchema(toSource);

  // If the user already typed values for the target source earlier, restore them intact.
  const baseTarget: Record<string, unknown> = savedTargetParams ? { ...savedTargetParams } : {};
  const mappedSourceKeys = new Set<string>();

  // Extract semantic values from the source we are leaving.
  const semanticValues: Partial<Record<'query' | 'location' | 'domains' | 'titles', { value: string; sourceKeys: string[] }>> = {};
  for (const f of fromSchema.fields) {
    if (!f.semantic) continue;
    const val = readFieldValue(fromParams, f).trim();
    if (!val) continue;
    if (!semanticValues[f.semantic]) {
      semanticValues[f.semantic] = { value: val, sourceKeys: [f.key, ...(f.aliases ?? [])] };
    }
  }

  // Fallback cross-group mappings (e.g. query <-> titles when switching between company and people sources).
  const pickSemantic = (s: NonNullable<SourceFieldSpec['semantic']>) => {
    if (semanticValues[s]) return semanticValues[s];
    if (s === 'titles' && semanticValues.query) return semanticValues.query;
    if (s === 'query' && semanticValues.titles) return semanticValues.titles;
    return undefined;
  };

  let nextParams = { ...baseTarget };
  for (const tf of toSchema.fields) {
    const existing = readFieldValue(nextParams, tf).trim();
    if (existing) {
      // Target already has a value; if source had the exact same key, consider it mapped.
      if (isPopulated(fromParams[tf.key])) mappedSourceKeys.add(tf.key);
      continue;
    }
    if (isPopulated(fromParams[tf.key])) {
      nextParams[tf.key] = fromParams[tf.key];
      mappedSourceKeys.add(tf.key);
      continue;
    }
    if (tf.semantic) {
      const candidate = pickSemantic(tf.semantic);
      if (candidate) {
        nextParams = updateFieldInParams(nextParams, tf, candidate.value);
        for (const k of candidate.sourceKeys) mappedSourceKeys.add(k);
      }
    }
  }

  // Report any populated keys from the previous source that do not apply to the new source.
  const unmappedKeys: string[] = [];
  for (const [k, v] of Object.entries(fromParams)) {
    if (!isPopulated(v)) continue;
    if (mappedSourceKeys.has(k)) continue;
    if (k === 'mode' && fromSource === 'hacker_news' && v === 'launches') continue;
    const fieldLabel = fromSchema.fields.find((f) => f.key === k || f.aliases?.includes(k))?.label ?? k;
    if (!unmappedKeys.includes(fieldLabel)) unmappedKeys.push(fieldLabel);
  }

  return { nextParams, unmappedKeys };
}

/** Best-effort plain-text prefill from Home's Find box (no AI required). */
export function parsePrefillQuery(raw: string): { name: string; source: string; params: Record<string, unknown> } {
  const text = raw.trim();
  if (!text) return { name: '', source: 'google_maps', params: {} };

  const name = text.length > 60 ? `${text.slice(0, 57).trimEnd()}…` : text;

  // "Companies like linear.app" / "similar to stripe.com, adyen.com"
  const lookalikeMatch = text.match(/^(?:companies|businesses|startups)?\s*(?:like|similar to)\s+(.+)$/i);
  if (lookalikeMatch) {
    const seeds = splitList(lookalikeMatch[1]!).filter((s) => s.includes('.'));
    if (seeds.length) return { name, source: 'company_lookalikes', params: { seeds } };
  }

  // "Tech companies that raised money this week (US, UK, France)"
  if (/\b(?:raised\s+money|recently\s+funded|funding\s+rounds?)\b/i.test(text)) {
    const params: Record<string, unknown> = {};
    const sectors = ['fintech', 'healthtech', 'health', 'energy', 'consumer', 'tech'] as const;
    const hitSector = sectors.find((s) => new RegExp(`\\b${s}\\b`, 'i').test(text));
    if (hitSector) params.sector = hitSector === 'healthtech' ? 'health' : hitSector;
    if (/\bthis\s+week\b/i.test(text)) params.days = 7;
    else if (/\bthis\s+month\b/i.test(text)) params.days = 30;
    const countryMap: [RegExp, string][] = [
      [/\b(?:us|usa|united states)\b/i, 'us'],
      [/\b(?:uk|united kingdom|britain|england)\b/i, 'uk'],
      [/\b(?:fr|france)\b/i, 'fr'],
      [/\b(?:es|spain)\b/i, 'es'],
      [/\b(?:ch|switzerland)\b/i, 'ch'],
      [/\b(?:no|norway)\b/i, 'no'],
    ];
    const countries = countryMap.filter(([re]) => re.test(text)).map(([, code]) => code);
    if (countries.length) params.countries = countries.join(', ');
    return { name, source: 'funding_rounds', params };
  }

  // "<business> in/near/around <location> [within N km]"
  let working = text;
  let radiusKm: number | undefined;
  const radiusMatch = working.match(/\b(?:within\s+)?(\d+(?:\.\d+)?)\s*km\b/i);
  if (radiusMatch) {
    const n = Number(radiusMatch[1]);
    if (Number.isFinite(n) && n >= 1 && n <= 200) {
      radiusKm = n;
      working = working.replace(radiusMatch[0], '').replace(/\s{2,}/g, ' ').trim();
    }
  }
  const locMatch = working.match(/^(.+?)\s+(?:in|near|around)\s+(.+)$/i);
  if (locMatch) {
    const query = locMatch[1]!.trim();
    const location = locMatch[2]!.replace(/[.,;:]+$/, '').trim();
    if (query && location) {
      return {
        name,
        source: 'google_maps',
        params: { query, location, ...(radiusKm != null ? { radius_km: radiusKm } : {}) },
      };
    }
  }

  return { name, source: 'google_maps', params: { query: text } };
}

/** Human-readable one-line summary of a search's saved params (never raw JSON). */
export function summarizeParams(source: string, params: Record<string, unknown>): string {
  const schema = getSourceSchema(source);
  const parts: string[] = [];

  if (source === 'google_maps') {
    const q = readFieldValue(params, schema.fields[0]!).trim();
    const loc = readFieldValue(params, schema.fields[1]!).trim();
    const rad = readFieldValue(params, schema.fields[2]!).trim();
    if (q) parts.push(q);
    if (loc) parts.push(loc);
    else if (isPopulated(params.bbox)) parts.push('custom map area');
    if (rad) parts.push(`${rad} km`);
  } else if (source === 'hubspot_contacts' || source === 'hubspot_companies') {
    return 'Connected HubSpot account';
  } else {
    for (const f of schema.fields) {
      if (f.showWhen && !f.showWhen(params)) continue;
      const v = readFieldValue(params, f).trim();
      if (!v) continue;
      if (f.kind === 'select') {
        const opt = f.options?.find((o) => o.value === v);
        if (opt && v) parts.push(opt.label);
      } else if (f.key === 'days') {
        parts.push(`last ${v}d`);
      } else if (f.key === 'months') {
        parts.push(`${v} mo`);
      } else if (f.key === 'table_id') {
        parts.push(`table #${v}`);
      } else {
        parts.push(v);
      }
    }
  }

  const extras = getExtraAdvancedKeys(source, params).filter((k) => !(source === 'google_maps' && k === 'bbox'));
  if (extras.length) parts.push(`+${extras.length} advanced`);
  return parts.join(' · ');
}

/** Compute the expected next scheduled run timestamp (matching server `nextRunAt`). */
export function computeNextRunIso(schedule: string, existingNextRunAt?: string | null, scheduleChanged?: boolean): string | null {
  if (schedule === 'off') return null;
  if (existingNextRunAt && !scheduleChanged) return existingNextRunAt;
  const delta = SCHEDULE_MS[schedule];
  if (!delta) return null;
  return new Date(Date.now() + delta).toISOString();
}

/** One-sentence preview of schedule/next run, source, destination, and exclusions. */
export function buildSearchPreview(opts: {
  source: string;
  sourceLabel: string;
  params: Record<string, unknown>;
  schedule: string;
  nextRunAt?: string | null;
  scheduleChanged?: boolean;
  runNow: boolean;
  isEditing: boolean;
  tableName?: string | null;
  searchName: string;
  applyExclusions: boolean;
  alertKind: string;
}): string {
  const shortSource = opts.sourceLabel.replace(/\s*\([^)]*\)\s*$/, '').trim() || opts.source;
  const paramSummary = summarizeParams(opts.source, opts.params);
  const what = paramSummary ? `${shortSource} (${paramSummary})` : shortSource;

  const schedulePhrase = (SCHEDULE_LABELS[opts.schedule] ?? opts.schedule).toLowerCase();
  const nextIso = computeNextRunIso(opts.schedule, opts.nextRunAt, opts.scheduleChanged);
  const nextFormatted = nextIso ? fmtDateTime(nextIso) : null;

  let timing: string;
  if (opts.schedule === 'off') {
    timing = !opts.isEditing && opts.runNow
      ? 'Runs once right away, then manually only'
      : 'Runs manually only';
  } else if (!opts.isEditing && opts.runNow) {
    timing = nextFormatted
      ? `Runs right away and then ${schedulePhrase} (next run ${nextFormatted})`
      : `Runs right away and then ${schedulePhrase}`;
  } else {
    timing = nextFormatted
      ? `Runs ${schedulePhrase} (next run ${nextFormatted})`
      : `Runs ${schedulePhrase}`;
  }

  const destName = opts.tableName
    ? `table “${opts.tableName}”`
    : opts.searchName.trim()
      ? `a new table “${opts.searchName.trim()}”`
      : 'a new table named after this search';

  const exclClause = opts.applyExclusions
    ? 'with search exclusions applied'
    : 'without search exclusions';

  const alertClause = opts.alertKind === 'slack'
    ? ' and Slack alerts on new rows'
    : opts.alertKind === 'webhook'
      ? ' and webhook alerts on new rows'
      : '';

  return `${timing}, searching ${what} and adding new matches to ${destName} ${exclClause}${alertClause}.`;
}
