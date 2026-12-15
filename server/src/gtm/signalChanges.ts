/** Pure helpers for deciding whether a cell change is meaningful signal or noise. */
import { headline, sameHeadline, type CellChange } from './engine/store.ts';

const MAX_DEPTH = 8;
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const boardPart = (v: unknown): string | null => (v == null ? '' : typeof v === 'string' ? v.trim().toLowerCase() : null);

function unwrapValue(v: unknown): unknown {
  let cur = v;
  for (let i = 0; i < MAX_DEPTH; i++) {
    const next = headline(cur);
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

function unwrapData(v: unknown): Record<string, unknown> | null {
  let cur = v;
  for (let i = 0; i < MAX_DEPTH && isObj(cur); i++) {
    if (isObj(cur.data)) return cur.data;
    if (!('value' in cur) || cur.value === cur) break;
    cur = cur.value;
  }
  return null;
}

function safeSameHeadline(a: unknown, b: unknown): boolean {
  try { return sameHeadline(a, b); } catch { return Object.is(unwrapValue(a), unwrapValue(b)); }
}

function techSet(v: unknown): Set<string> | null {
  const x = unwrapValue(v);
  if (x == null || x === '') return new Set();
  if (!Array.isArray(x)) return null;
  return new Set(x.filter((i): i is string => typeof i === 'string').map((i) => clean(i).toLowerCase()).filter(Boolean));
}

function hiringCount(v: unknown): number | null {
  const x = unwrapValue(v);
  if (typeof x === 'number') return Number.isSafeInteger(x) && x >= 0 ? x : null;
  const s = typeof x === 'string' ? x.trim() : '';
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function sameBoard(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const aa = boardPart(a.ats), ba = boardPart(b.ats);
  const ab = boardPart(a.board ?? a.slug), bb = boardPart(b.board ?? b.slug);
  return aa !== null && ba !== null && ab !== null && bb !== null && aa === ba && ab === bb;
}

function completeTitles(data: Record<string, unknown>, count: number): string[] | null {
  if (data.truncated === true || !Array.isArray(data.jobs)) return null;
  const expected = typeof data.matching === 'number' && Number.isSafeInteger(data.matching) && data.matching >= 0 ? Math.max(count, data.matching) : count;
  if (data.jobs.length < expected) return null;
  const titles = data.jobs
    .map((j) => (isObj(j) && typeof j.title === 'string' ? clean(j.title) : ''))
    .filter(Boolean);
  return count > 0 && !titles.length ? null : titles;
}

/** Newly listed display-case job titles vs the previous hiring snapshot on the same ATS board. */
export function newRoles(c: CellChange): string[] {
  if (!c || typeof c !== 'object' || Array.isArray(c) || c.kind !== 'hiring') return [];
  const fromCount = hiringCount(c.from), toCount = hiringCount(c.to);
  if (fromCount === null || toCount === null || toCount === 0) return [];
  const fromData = unwrapData(c.from), toData = unwrapData(c.to);
  if (!fromData || !toData || !sameBoard(fromData, toData)) return [];
  const prev = completeTitles(fromData, fromCount), next = completeTitles(toData, toCount);
  if (!prev || !next) return [];
  const known = new Set(prev.map((t) => t.toLowerCase()));
  const seen = new Set<string>();
  return next.filter((t) => { const k = t.toLowerCase(); if (known.has(k) || seen.has(k)) return false; seen.add(k); return true; });
}

/** Whether a cell change represents a meaningful signal update rather than noise. */
export function meaningfulChange(c: CellChange): boolean {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
  if (c.kind === 'tech_stack') {
    const a = techSet(c.from), b = techSet(c.to);
    return a && b ? a.size !== b.size || [...a].some((x) => !b.has(x)) : !safeSameHeadline(c.from, c.to);
  }
  if (c.kind === 'hiring') {
    const fromCount = hiringCount(c.from), toCount = hiringCount(c.to);
    return fromCount !== null && toCount !== null && (fromCount !== toCount || newRoles(c).length > 0);
  }
  return !safeSameHeadline(c.from, c.to);
}
