import { describe, expect, it } from 'vitest';
import type { CellChange } from '../src/gtm/engine/store.ts';
import { signalIntent, type SignalIntent } from '../src/gtm/intent.ts';

const NOW = new Date('2026-10-24T12:00:00Z');
const sig = (kind: string, from: unknown, to: unknown, name = kind): CellChange => ({ name, type: 'signal', kind, from, to });

function assertSafe(res: SignalIntent | undefined) {
  expect(res).toBeDefined();
  const r = res!;
  expect(r.evidence.length).toBeGreaterThan(0);
  expect(r.evidence.length).toBeLessThanOrEqual(180);
  expect(r.why.length).toBeGreaterThan(0);
  expect(r.why.length).toBeLessThanOrEqual(180);
  expect(r.next.length).toBeGreaterThan(0);
  expect(r.next.length).toBeLessThanOrEqual(160);
  for (const field of [r.evidence, r.why, r.next, r.opener ?? '']) {
    expect(field).not.toMatch(/[<>]|[\u0000-\u001F\u007F\u202A-\u202E]/);
  }
  if (r.level === 'watch') expect(r.opener).toBeUndefined();
  if (r.opener) {
    expect(r.opener.length).toBeLessThanOrEqual(220);
    expect(r.opener.endsWith('?')).toBe(true);
    expect(r.opener).not.toMatch(/\b(budget|intent|migrat|switch(ed|ing)|tracked|browsing|visited our)\b/i);
  }
  if (r.url) expect(r.url).toMatch(/^https?:\/\//);
  return r;
}

describe('signalIntent', () => {
  it('returns undefined for unsupported or non-signal changes', () => {
    expect(signalIntent({ name: 'Notes', type: 'text', from: 'a', to: 'b' }, NOW)).toBeUndefined();
    expect(signalIntent(sig('unknown_kind', 'a', 'b'), NOW)).toBeUndefined();
    expect(signalIntent(sig('outreach_status', 'contacted', 'replied'), NOW)).toBeUndefined();
    expect(signalIntent(sig('github', '2026-10-01T00:00:00Z', '2026-10-24T00:00:00Z'), NOW)).toBeUndefined();
  });

  describe('tech_stack', () => {
    it('ignores ordering and casing when the tool set did not change', () => {
      const c = sig('tech_stack', { value: ['HubSpot', 'WordPress'], data: { reachable: true } }, { value: ['wordpress', 'hubspot'], data: { reachable: true } });
      expect(signalIntent(c, NOW)).toBeUndefined();
    });

    it('requires verification for CRM, booking, marketing, analytics, commerce, and chat tools', () => {
      const cases: [string, string, string][] = [
        ['Salesforce', 'crm', 'CRM'],
        ['Calendly', 'booking', 'booking'],
        ['HubSpot', 'marketing automation', 'marketing'],
        ['Mixpanel', 'analytics', 'analytics'],
        ['Shopify', 'ecommerce', 'checkout'],
        ['Intercom', 'chat', 'chat'],
      ];
      for (const [tool, cat, label] of cases) {
        const res = assertSafe(signalIntent(sig(
          'tech_stack',
          { value: ['WordPress'], data: { reachable: true, byCategory: { cms: ['WordPress'] } } },
          { value: ['WordPress', tool], data: { reachable: true, byCategory: { cms: ['WordPress'], [cat]: [tool] } } },
        ), NOW));
        expect(res.level).toBe('research');
        expect(res.evidence).toContain(label);
        expect(res.evidence).toContain(tool);
        expect(res.opener).toContain(tool);
      }
    });

    it('never makes migration claims when one tool drops and another appears', () => {
      const res = assertSafe(signalIntent(sig(
        'tech_stack',
        { value: ['Salesforce', 'WordPress'], data: { reachable: true } },
        { value: ['HubSpot', 'WordPress'], data: { reachable: true, byCategory: { 'marketing automation': ['HubSpot'] } } },
      ), NOW));
      expect(res.level).toBe('research');
      expect(res.evidence).toContain('HubSpot');
      expect(res.evidence).not.toContain('Salesforce');
      expect(res.why).not.toMatch(/migrat|replac|switch/i);
      expect(res.opener).not.toContain('Salesforce');
    });

    it('treats removals, generic CMS/libraries/email MX, version bumps, and unreachable scans as watch with no opener', () => {
      const cases = [
        sig('tech_stack', { value: ['WordPress', 'HubSpot'], data: { reachable: true } }, { value: ['WordPress'], data: { reachable: true } }),
        sig('tech_stack', { value: ['WordPress'], data: { reachable: true } }, { value: ['WordPress', 'jQuery', 'Cloudflare'], data: { reachable: true, byCategory: { 'JavaScript libraries': ['jQuery'], cdn: ['Cloudflare'] } } }),
        sig('tech_stack', { value: ['WordPress'], data: { reachable: true } }, { value: ['WordPress', 'Google Workspace'], data: { reachable: true, byCategory: { email: ['Google Workspace'] } } }),
        sig('tech_stack', { value: ['HubSpot 1.0', 'WordPress 6.4'], data: { reachable: true } }, { value: ['HubSpot 2.0', 'WordPress 6.5'], data: { reachable: true } }),
        sig('tech_stack', { value: ['WordPress'], data: { reachable: true } }, { value: ['HubSpot'], data: { reachable: false } }),
        sig('tech_stack', { value: [], data: { reachable: false } }, { value: ['HubSpot'], data: { reachable: true } }),
      ];
      for (const c of cases) {
        const res = assertSafe(signalIntent(c, NOW));
        expect(res.level).toBe('watch');
        expect(res.opener).toBeUndefined();
      }
    });
  });

  describe('hiring', () => {
    it('detects newly listed roles by title even when count is unchanged and tailors outreach by role', () => {
      const sales = assertSafe(signalIntent(sig(
        'hiring',
        { value: 2, data: { jobs: [{ title: 'Office Manager' }, { title: 'Support Lead' }] } },
        { value: 2, data: { jobs: [{ title: 'Office Manager' }, { title: 'Account Executive', department: 'Sales', url: 'https://jobs.lever.co/acme/1' }] } },
      ), NOW));
      expect(sales.level).toBe('act');
      expect(sales.evidence).toContain('Account Executive');
      expect(sales.opener).toMatch(/Account Executive.*handling new leads/i);
      expect(sales.url).toBe('https://jobs.lever.co/acme/1');

      const eng = assertSafe(signalIntent(sig(
        'hiring',
        { value: 1, data: { jobs: [{ title: 'Account Executive' }] } },
        { value: 2, data: { jobs: [{ title: 'Account Executive' }, { title: 'Senior DevOps Engineer', department: 'Engineering' }] } },
      ), NOW));
      expect(eng.level).toBe('act');
      expect(eng.opener).toMatch(/Senior DevOps Engineer.*(onboarding|delivery)/i);
    });

    it('returns undefined when job titles only reorder or change casing', () => {
      const c = sig(
        'hiring',
        { value: 2, data: { jobs: [{ title: 'Account Executive' }, { title: 'SDR' }] } },
        { value: 2, data: { jobs: [{ title: 'sdr' }, { title: 'account executive' }] } },
      );
      expect(signalIntent(c, NOW)).toBeUndefined();
    });

    it('marks hiring declines as watch and avoids fabricating roles when titles are missing', () => {
      const drop = assertSafe(signalIntent(sig(
        'hiring',
        { value: 4, data: { jobs: [{ title: 'AE' }, { title: 'SDR' }] } },
        { value: 1, data: { jobs: [{ title: 'AE' }] } },
      ), NOW));
      expect(drop.level).toBe('watch');

      const noTitles = assertSafe(signalIntent(sig('hiring', { value: 1 }, { value: 3 }), NOW));
      expect(noTitles.level).toBe('research');
      expect(noTitles.opener).toBeUndefined();
      expect(noTitles.evidence).toMatch(/Open roles increased/i);

      const priorMissing = assertSafe(signalIntent(sig(
        'hiring',
        { value: 2 },
        { value: 3, data: { jobs: [{ title: 'Account Executive' }, { title: 'Designer' }] } },
      ), NOW));
      expect(priorMissing.level).toBe('research');
      expect(priorMissing.opener).toBeUndefined();
    });
  });

  describe('website_audit', () => {
    it('flags newly added online booking and newly detected ad pixels for verification', () => {
      const booking = assertSafe(signalIntent(sig(
        'website_audit',
        { value: 'No online booking; no ad pixels', data: { booking: [], ads: [], url: 'https://salon.example' } },
        { value: 'Online booking via Fresha; no ad pixels', data: { booking: ['Fresha'], ads: [], url: 'https://salon.example', changes: ['added booking (Fresha)'] } },
      ), NOW));
      expect(booking.level).toBe('research');
      expect(booking.opener).toContain('Fresha');
      expect(booking.url).toBe('https://salon.example/');

      const ads = assertSafe(signalIntent(sig(
        'website_audit',
        { value: 'No online booking; no ad pixels', data: { booking: [], ads: [] } },
        { value: 'No online booking; running ads (Meta Pixel)', data: { booking: [], ads: ['Meta Pixel'], url: 'https://clinic.example', changes: ['started Meta Pixel ads'] } },
      ), NOW));
      expect(ads.level).toBe('research');
      expect(ads.opener).toContain('Meta Pixel');
    });

    it('marks agency updates as research and removals or unreachable pages as watch', () => {
      const agency = assertSafe(signalIntent(sig(
        'website_audit',
        { value: 'Site by Old Co; no online booking; no ad pixels', data: { agency: { name: 'Old Co' }, booking: [], ads: [] } },
        { value: 'Site by Bright Studio; no online booking; no ad pixels', data: { agency: { name: 'Bright Studio' }, booking: [], ads: [] } },
      ), NOW));
      expect(agency.level).toBe('research');

      const removed = assertSafe(signalIntent(sig(
        'website_audit',
        { value: 'Online booking via Calendly; running ads (Meta Pixel)', data: { booking: ['Calendly'], ads: ['Meta Pixel'] } },
        { value: 'No online booking; no ad pixels', data: { booking: [], ads: [], changes: ['removed booking (Calendly)', 'stopped Meta Pixel ads'] } },
      ), NOW));
      expect(removed.level).toBe('watch');

      const failed = assertSafe(signalIntent(sig(
        'website_audit',
        { value: 'No online booking; no ad pixels', data: { booking: [], ads: [] } },
        { value: null, data: { note: 'acme.example did not load (HTTP 503)' } },
      ), NOW));
      expect(failed.level).toBe('watch');
    });
  });

  describe('website_change', () => {
    it('distinguishes pricing and service changes from routine property listings', () => {
      const pricing = assertSafe(signalIntent(sig(
        'website_change',
        { value: 'aaa1' },
        { value: 'bbb2', data: { url: 'https://acme.example/pricing', status: 200, added: ['Pro tier is now $99 per month with annual billing available.'] } },
      ), NOW));
      expect(pricing.level).toBe('research');
      expect(pricing.evidence).toContain('per month');

      const loc = assertSafe(signalIntent(sig(
        'website_change',
        { value: 'aaa1' },
        { value: 'ccc3', data: { url: 'https://forkin.example', status: 200, added: ['Now letting in Arklow and Gorey for the first time.'] } },
      ), NOW));
      expect(loc.level).toBe('watch');
      expect(loc.opener).toBeUndefined();

      const svc = assertSafe(signalIntent(sig(
        'website_change',
        { value: 'aaa1' },
        { value: 'ddd4', data: { url: 'https://clinic.example/services', status: 200, added: ['We now offer same-day dental implant consultations.'] } },
      ), NOW));
      expect(svc.level).toBe('research');
      expect(svc.evidence).toContain('same-day dental');
    });

    it('downgrades cookie boilerplate and bot walls to watch without openers', () => {
      const cookie = assertSafe(signalIntent(sig(
        'website_change',
        { value: 'aaa1' },
        { value: 'eee5', data: { status: 200, added: ['We use cookies and updated our privacy policy. Accept all cookies to continue.'] } },
      ), NOW));
      expect(cookie.level).toBe('watch');

      const blocked = assertSafe(signalIntent(sig(
        'website_change',
        { value: 'aaa1' },
        { value: 'fff6', data: { status: 403, title: 'Just a moment...', added: ['Checking your browser before accessing the site.'] } },
      ), NOW));
      expect(blocked.level).toBe('watch');
    });
  });

  describe('website_visits', () => {
    it('returns internal research hints without openers for repeated commercial visits', () => {
      const res = assertSafe(signalIntent(sig(
        'website_visits',
        { value: 1, data: { visits30d: 1 } },
        { value: 3, data: { visits30d: 3, pageviews30d: 6, lastVisit: '2026-10-23T18:00:00Z', pages: [{ path: '/pricing', views: 3 }, { path: '/demo', views: 1 }], matchedBy: 'person' } },
      ), NOW));
      expect(res.level).toBe('research');
      expect(res.opener).toBeUndefined();
      expect(res.evidence).toContain('Internal hint:');
      expect(res.evidence).toContain('/pricing');
      expect(res.why).toContain('without mentioning site tracking');
    });

    it('marks single, blog-only, or stale visits as watch and ignores non-increases', () => {
      const single = assertSafe(signalIntent(sig(
        'website_visits',
        { value: 0 },
        { value: 1, data: { visits30d: 1, lastVisit: '2026-10-23T18:00:00Z', pages: [{ path: '/pricing', views: 1 }] } },
      ), NOW));
      expect(single.level).toBe('watch');

      const blogOnly = assertSafe(signalIntent(sig(
        'website_visits',
        { value: 1 },
        { value: 3, data: { visits30d: 3, lastVisit: '2026-10-23T18:00:00Z', pages: [{ path: '/blog/post', views: 4 }] } },
      ), NOW));
      expect(blogOnly.level).toBe('watch');

      expect(signalIntent(sig('website_visits', { value: 3 }, { value: 2 }), NOW)).toBeUndefined();
    });
  });

  describe('contracts, filings, and news', () => {
    it('handles government contract awards, null amounts, and negative de-obligations', () => {
      const award = assertSafe(signalIntent(sig(
        'gov_contracts',
        { value: null },
        { value: 'AWARD-99', data: { latest: { id: 'AWARD-99', amount: 450_000, agency: 'General Services Administration', start: '2026-10-01', description: 'Cloud modernization support', url: 'https://www.usaspending.gov/award/CONT_AWD_99' } } },
      ), NOW));
      expect(award.level).toBe('research');
      expect(award.evidence).toContain('$450k');
      expect(award.url).toBe('https://www.usaspending.gov/award/CONT_AWD_99');

      const nullAmt = assertSafe(signalIntent(sig(
        'gov_contracts',
        { value: 'OLD-1' },
        { value: 'AWARD-100', data: { latest: { id: 'AWARD-100', amount: null, agency: 'Department of Energy', start: '2026-10-10' } } },
      ), NOW));
      expect(nullAmt.level).toBe('research');
      expect(nullAmt.evidence).not.toContain('$');

      const deob = assertSafe(signalIntent(sig(
        'gov_contracts',
        { value: 'OLD-1' },
        { value: 'MOD-2', data: { latest: { id: 'MOD-2', amount: -50_000, agency: 'DoD', start: '2026-10-10' } } },
      ), NOW));
      expect(deob.level).toBe('watch');
    });

    it('handles SEC Form D, 8-K, and UK filings appropriately', () => {
      const formD = assertSafe(signalIntent(sig(
        'funding_sec',
        { value: null },
        { value: '2026-10-10', data: { filings: [{ company: 'Acme Labs Inc.', form: 'D', filed: '2026-10-10', url: 'https://www.sec.gov/Archives/edgar/data/1/a/formd.xml' }] } },
      ), NOW));
      expect(formD.level).toBe('research');
      expect(formD.opener).toBeUndefined();

      const eightK = assertSafe(signalIntent(sig(
        'sec_filings',
        { value: '2026-08-01 8-K: Earnings' },
        { value: '2026-10-15 8-K: Acquisition/disposition completed', data: { filings: [{ filed: '2026-10-15', events: ['Acquisition/disposition completed'], url: 'https://www.sec.gov/Archives/edgar/data/1/2/doc.htm' }] } },
      ), NOW));
      expect(eightK.level).toBe('research');

      const layoffs = assertSafe(signalIntent(sig(
        'sec_filings',
        { value: '2026-08-01 8-K: Earnings' },
        { value: '2026-10-15 8-K: Restructuring / layoffs', data: { filings: [{ filed: '2026-10-15', events: ['Restructuring / layoffs'] }] } },
      ), NOW));
      expect(layoffs.level).toBe('watch');

      const ukOfficer = assertSafe(signalIntent(sig(
        'uk_filings',
        { value: '2026-06-01 confirmation-statement: confirmation statement' },
        { value: '2026-10-12 officers: appoint person director', data: { number: '12345678', filings: [{ date: '2026-10-12', category: 'officers', description: 'appoint person director' }] } },
      ), NOW));
      expect(ukOfficer.level).toBe('research');
      expect(ukOfficer.url).toBe('https://find-and-update.company-information.service.gov.uk/company/12345678/filing-history');
    });

    it('handles fresh milestone news, GDELT compact dates, stale news, and negative press', () => {
      const fresh = assertSafe(signalIntent(sig(
        'gdelt',
        { value: 'Old story' },
        { value: 'Acme launches new Dublin office', data: { articles: [{ seendate: '20261022T090000Z', url: 'https://news.example/acme-dublin' }] } },
      ), NOW));
      expect(fresh.level).toBe('research');
      expect(fresh.url).toBe('https://news.example/acme-dublin');

      const stale = assertSafe(signalIntent(sig(
        'news',
        { value: 'Old story' },
        { value: 'Acme launches new product', data: { latestDate: '2026-09-01T10:00:00Z', url: 'https://news.example/old' } },
      ), NOW));
      expect(stale.level).toBe('watch');

      const crisis = assertSafe(signalIntent(sig(
        'news',
        { value: 'Old story' },
        { value: 'Acme reports data breach and layoffs', data: { latestDate: '2026-10-23T10:00:00Z' } },
      ), NOW));
      expect(crisis.level).toBe('watch');
    });
  });

  describe('hostile input sanitization and safe URLs', () => {
    it('strips HTML, scripts, bidi/control chars, rejects unsafe URLs, and caps all fields', () => {
      const longTitle = `<script>alert(1)</script><img src=x onerror=alert(1)>VP\r\n\t\u202e of Sales ${'Enterprise '.repeat(30)}`;
      const res = assertSafe(signalIntent(sig(
        'hiring',
        { value: 0, data: { jobs: [] } },
        { value: 1, data: { jobs: [{ title: longTitle, url: 'javascript:alert(1)' }] } },
      ), NOW));
      expect(res.level).toBe('act');
      expect(res.evidence).not.toContain('alert(1)');
      expect(res.evidence).not.toContain('script');
      expect(res.url).toBeUndefined();

      const badUrls = ['data:text/html,<h1>x</h1>', 'file:///etc/passwd', 'ftp://acme.example/a', 'https://user:pass@acme.example/x', 'https://acme.example/\r\nX-Inject: 1'];
      for (const bad of badUrls) {
        const r = assertSafe(signalIntent(sig(
          'news',
          { value: 'Old' },
          { value: 'Acme wins regional award', data: { latestDate: '2026-10-23T10:00:00Z', url: bad } },
        ), NOW));
        expect(r.url).toBeUndefined();
      }
    });
  });
});
