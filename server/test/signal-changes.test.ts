import { describe, expect, it } from 'vitest';
import type { CellChange } from '../src/gtm/engine/store.ts';
import { meaningfulChange, newRoles } from '../src/gtm/signalChanges.ts';

const change = (kind: string | undefined, from: unknown, to: unknown, type: CellChange['type'] = 'signal'): CellChange =>
  ({ name: kind ?? 'Cell', type, kind, from, to });

const board = (
  value: unknown,
  jobs: unknown[] = [],
  extra: Record<string, unknown> = {},
) => ({ value, data: { ats: 'greenhouse', board: 'acme', ...extra, jobs } });

describe('meaningfulChange defaults', () => {
  it('delegates to sameHeadline for other signals and non-signal columns', () => {
    expect(meaningfulChange(change('news', { value: 'Same', data: { count: 1 } }, { value: 'Same', data: { count: 2 } }))).toBe(false);
    expect(meaningfulChange(change('news', { value: 'Old' }, { value: 'New' }))).toBe(true);
    expect(meaningfulChange(change('website_change', { value: null }, { value: '' }))).toBe(false);
    expect(meaningfulChange(change(undefined, 'a', 'a', 'enrich'))).toBe(false);
    expect(meaningfulChange(change(undefined, 'a', 'b', 'enrich'))).toBe(true);
  });
});

describe('tech_stack changes', () => {
  it('compares normalized sets ignoring order, casing, whitespace and duplicates', () => {
    expect(meaningfulChange(change('tech_stack', { value: ['React', 'Stripe', 'HubSpot'] }, { value: ['hubspot', '  stripe ', 'REACT', 'react'] }))).toBe(false);
    expect(meaningfulChange(change('tech_stack', ['Google  Analytics', 'Next.js'], ['next.js', 'Google Analytics']))).toBe(false);
    expect(meaningfulChange(change('tech_stack', { value: null }, { value: [] }))).toBe(false);
    expect(meaningfulChange(change('tech_stack', { value: ['React', null, 42] }, { value: ['react', '   '] }))).toBe(false);
  });

  it('detects added or removed technologies', () => {
    expect(meaningfulChange(change('tech_stack', { value: ['React', 'Stripe'] }, { value: ['React', 'Stripe', 'PostHog'] }))).toBe(true);
    expect(meaningfulChange(change('tech_stack', { value: ['React', 'Stripe'] }, { value: ['React'] }))).toBe(true);
    expect(meaningfulChange(change('tech_stack', { value: [] }, { value: ['Stripe'] }))).toBe(true);
    expect(meaningfulChange(change('tech_stack', { value: ['Stripe'] }, { value: null }))).toBe(true);
  });

  it('falls back safely for non-array values', () => {
    expect(meaningfulChange(change('tech_stack', { value: 'Stripe' }, { value: 'Stripe' }))).toBe(false);
    expect(meaningfulChange(change('tech_stack', { value: 'Stripe' }, { value: 'Paddle' }))).toBe(true);
  });
});

describe('hiring changes and newRoles', () => {
  it('detects count changes between valid readings including zero', () => {
    const up = change('hiring', board(0, []), board(2, [{ title: 'Account Executive' }, { title: 'Staff Engineer' }]));
    expect(meaningfulChange(up)).toBe(true);
    expect(newRoles(up)).toEqual(['Account Executive', 'Staff Engineer']);

    const down = change('hiring', board(2, [{ title: 'A' }, { title: 'B' }]), board(0, []));
    expect(meaningfulChange(down)).toBe(true);
    expect(newRoles(down)).toEqual([]);
  });

  it('ignores temporary missing readings including nested null values', () => {
    const valid = board(2, [{ title: 'Account Executive' }, { title: 'Product Designer' }]);
    const missingCases: CellChange[] = [
      change('hiring', null, valid),
      change('hiring', valid, null),
      change('hiring', undefined, valid),
      change('hiring', { value: null, data: { note: 'No board found' } }, valid),
      change('hiring', valid, { value: null, data: { note: 'No board found' } }),
      change('hiring', { value: { value: null } }, valid),
      change('hiring', valid, { value: { value: null } }),
      change('hiring', { value: null }, { value: null }),
    ];
    for (const c of missingCases) {
      expect(meaningfulChange(c)).toBe(false);
      expect(newRoles(c)).toEqual([]);
    }
  });

  it('detects newly listed roles on same count and preserves display case', () => {
    const c = change(
      'hiring',
      board(3, [{ title: 'Account Executive' }, { title: 'Product Designer' }, { title: 'SDR' }]),
      board(3, [{ title: 'product designer' }, { title: '  Staff   Backend Engineer ' }, { title: 'staff backend engineer' }]),
    );
    expect(meaningfulChange(c)).toBe(true);
    expect(newRoles(c)).toEqual(['Staff Backend Engineer']);
  });

  it('ignores order, casing, whitespace and metadata-only changes on same count', () => {
    const c = change(
      'hiring',
      board(2, [
        { title: 'Senior Engineer', location: 'Dublin', department: 'Eng', url: 'https://a/1', posted: '2026-10-01' },
        { title: 'Account Executive', location: 'London', department: 'Sales' },
      ], { total: 10, departments: { Eng: 1, Sales: 1 } }),
      board(2, [
        { title: 'account  executive', location: 'Remote', department: 'GTM', url: 'https://a/2', posted: '2026-10-20' },
        { title: 'SENIOR ENGINEER', location: 'Cork', department: 'R&D' },
      ], { total: 12, departments: { GTM: 1, 'R&D': 1 } }),
    );
    expect(meaningfulChange(c)).toBe(false);
    expect(newRoles(c)).toEqual([]);
  });

  it('does not trigger on same count when no new role title was added', () => {
    const c = change(
      'hiring',
      board(2, [{ title: 'Account Executive' }, { title: 'SDR' }]),
      board(2, [{ title: 'Account Executive', location: 'NYC' }, { title: 'account executive', location: 'SF' }]),
    );
    expect(meaningfulChange(c)).toBe(false);
    expect(newRoles(c)).toEqual([]);
  });

  it('refuses to compare truncated job samples', () => {
    const eight = (last: string) => Array.from({ length: 8 }, (_, i) => ({ title: i === 7 ? last : `Role ${i + 1}` }));
    const sameCountSlim = change('hiring', board(12, eight('Role 8')), board(12, eight('Role 9')));
    expect(meaningfulChange(sameCountSlim)).toBe(false);
    expect(newRoles(sameCountSlim)).toEqual([]);

    const matchingMismatch = change('hiring', board(2, [{ title: 'A' }, { title: 'B' }], { matching: 5 }), board(2, [{ title: 'A' }, { title: 'C' }], { matching: 5 }));
    expect(meaningfulChange(matchingMismatch)).toBe(false);
    expect(newRoles(matchingMismatch)).toEqual([]);

    const flagged = change('hiring', board(2, [{ title: 'A' }, { title: 'B' }], { truncated: true }), board(2, [{ title: 'A' }, { title: 'C' }]));
    expect(meaningfulChange(flagged)).toBe(false);
    expect(newRoles(flagged)).toEqual([]);

    // Count change is still meaningful even when job list is truncated, while newRoles stays empty.
    const grewSlim = change('hiring', board(10, eight('Role 8')), board(12, eight('Role 9')));
    expect(meaningfulChange(grewSlim)).toBe(true);
    expect(newRoles(grewSlim)).toEqual([]);

    // Keyword-filtered complete sample (matching === jobs.length < total) is allowed.
    const filtered = change(
      'hiring',
      board(2, [{ title: 'AE' }, { title: 'SDR' }], { total: 40, matching: 2 }),
      board(2, [{ title: 'AE' }, { title: 'Enterprise AE' }], { total: 42, matching: 2 }),
    );
    expect(meaningfulChange(filtered)).toBe(true);
    expect(newRoles(filtered)).toEqual(['Enterprise AE']);
  });

  it('refuses to compare roles across board identity changes', () => {
    const diffAts = change(
      'hiring',
      board(2, [{ title: 'A' }, { title: 'B' }], { ats: 'greenhouse', board: 'acme' }),
      board(2, [{ title: 'A' }, { title: 'C' }], { ats: 'lever', board: 'acme' }),
    );
    const diffSlug = change(
      'hiring',
      board(2, [{ title: 'A' }, { title: 'B' }], { ats: 'greenhouse', board: 'acme' }),
      board(2, [{ title: 'A' }, { title: 'C' }], { ats: 'greenhouse', board: 'acme-eu' }),
    );
    const partialId = change(
      'hiring',
      board(2, [{ title: 'A' }, { title: 'B' }], { ats: 'greenhouse', board: 'acme' }),
      { value: 2, data: { jobs: [{ title: 'A' }, { title: 'C' }] } },
    );
    for (const c of [diffAts, diffSlug, partialId]) {
      expect(meaningfulChange(c)).toBe(false);
      expect(newRoles(c)).toEqual([]);
    }

    // Case-insensitive board identity match still compares normally.
    const sameCaseInsensitive = change(
      'hiring',
      board(2, [{ title: 'A' }, { title: 'B' }], { ats: 'Greenhouse', board: 'Acme' }),
      board(2, [{ title: 'A' }, { title: 'VP Sales' }], { ats: 'greenhouse', board: 'acme' }),
    );
    expect(meaningfulChange(sameCaseInsensitive)).toBe(true);
    expect(newRoles(sameCaseInsensitive)).toEqual(['VP Sales']);
  });

  it('ignores blank or non-real job titles and non-hiring cells', () => {
    const blankOnly = change(
      'hiring',
      board(2, [{ title: 'Engineer' }, { title: 'Designer' }]),
      board(2, [{ title: 'Engineer' }, { title: '   ' }]),
    );
    expect(meaningfulChange(blankOnly)).toBe(false);
    expect(newRoles(blankOnly)).toEqual([]);

    const mixed = change(
      'hiring',
      board(1, [{ title: 'Engineer' }]),
      board(3, [{ title: 'Engineer' }, { title: 'VP Engineering' }, { title: '' }]),
    );
    expect(newRoles(mixed)).toEqual(['VP Engineering']);

    expect(newRoles(change('tech_stack', ['React'], ['React', 'Stripe']))).toEqual([]);
  });
});

describe('invalid input handling', () => {
  it('handles malformed, non-object, bad numeric and circular inputs safely', () => {
    for (const bad of [null, undefined, 'x', 42, []] as unknown as CellChange[]) {
      expect(meaningfulChange(bad)).toBe(false);
      expect(newRoles(bad)).toEqual([]);
    }

    for (const badVal of [NaN, Infinity, -1, 2.5, 'abc', '', true, {}]) {
      const c = change('hiring', { value: badVal }, board(2, [{ title: 'A' }, { title: 'B' }]));
      expect(meaningfulChange(c)).toBe(false);
      expect(newRoles(c)).toEqual([]);
    }

    const badData = change('hiring', { value: 2, data: 'nope' }, { value: 2, data: { ats: 123, jobs: 'nope' } });
    expect(meaningfulChange(badData)).toBe(false);
    expect(newRoles(badData)).toEqual([]);

    const titlelessPrev = change('hiring', board(2, [null, { title: 99 }]), board(2, [{ title: 'A' }, { title: 'B' }]));
    expect(meaningfulChange(titlelessPrev)).toBe(false);
    expect(newRoles(titlelessPrev)).toEqual([]);

    const cycle: Record<string, unknown> = {};
    cycle.value = cycle;
    expect(meaningfulChange(change('hiring', cycle, board(1, [{ title: 'A' }])))).toBe(false);
    expect(newRoles(change('hiring', cycle, board(1, [{ title: 'A' }])))).toEqual([]);
    expect(meaningfulChange(change('news', cycle, cycle))).toBe(false);
  });
});
