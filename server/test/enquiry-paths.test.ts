import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../src/db/db.ts';
import { Settings } from '../src/gtm/settings.ts';
import { setHttpFetch } from '../src/gtm/lib/http.ts';
import { signalKind } from '../src/gtm/providers/signals.ts';
import { classifyEnquiryLabel, enquiryPaths, extractEnquiryPaths } from '../src/gtm/providers/enquiryPaths.ts';
import { Store } from '../src/gtm/engine/store.ts';
import { Bus } from '../src/gtm/events.ts';
import { Engine } from '../src/gtm/engine/runner.ts';
import { gtmTestSetup, workspace } from './gtm-helpers.ts';

gtmTestSetup();
afterEach(() => setHttpFetch((...a) => globalThis.fetch(...a)));

const FILLER = '<p>Trusted local property advisors serving Wicklow and South Dublin with residential sales, lettings, and property management for over twenty-five years.</p><p>Visit our offices or browse our current listings across coastal and rural areas.</p>';
const htmlPage = (body: string, title = 'Acme Estates') => `<!doctype html><html><head><title>${title}</title></head><body>${body}${FILLER}</body></html>`;

describe('Enquiry options signal', () => {
  const ctx = (prev?: unknown) => ({ settings: new Settings(new Db(':memory:')), log: () => {}, prev });

  function serve(pages: Record<string, Response | (() => Response) | Error>, seen: string[] = []) {
    setHttpFetch((async (u: unknown) => {
      const url = String(u);
      seen.push(url);
      const entry = pages[url];
      if (entry instanceof Error) throw entry;
      if (typeof entry === 'function') return entry();
      return entry ?? new Response('Not found', { status: 404 });
    }) as typeof fetch);
  }

  it('registers enquiry_paths with expected metadata and no required keys', () => {
    const kind = signalKind('enquiry_paths');
    expect(kind.id).toBe('enquiry_paths');
    expect(kind.label).toBe('Enquiry options');
    expect(kind.inputs).toEqual(['domain', 'target']);
    expect(kind.requires).toEqual([]);
  });

  it('extracts conservative distinct enquiry labels sorted from visible anchors, buttons and accessible names', () => {
    const html = `<!doctype html><html><head><title>Book a demo | Pricing</title></head><body>
      <header>
        <nav>
          <a href="/pricing">Plans &amp; Pricing &rarr;</a>
          <a href="/valuation">Request a free valuation &rarr;</a>
          <a href="/demo"><span>Book</span><span>a demo</span></a>
        </nav>
      </header>
      <main>
        <button type="button" aria-label="Book a viewing"><svg><title>House</title><path d="M0 0"/></svg></button>
        <a href="/trial"><img src="/cta.png" alt="Start your 14-day free trial"></a>
        <input type="submit" value="Request a quote" />
        <div role="button" tabindex="0">Book an appointment</div>
        <span role="link" title="Talk to sales">Enterprise</span>
        <button>Request a callback</button>
        <a href="/enquire">Enquire now</a>
        <a href="/demo-2">Schedule a live demo</a>
      </main>
    </body></html>`;
    expect(extractEnquiryPaths(html)).toEqual([
      'Book a demo',
      'Book a viewing',
      'Book an appointment',
      'Contact sales',
      'Free trial',
      'Make an enquiry',
      'Pricing',
      'Request a callback',
      'Request a quote',
      'Request a valuation',
    ]);
  });

  it('ignores hidden elements, non-rendered blocks, form values, body copy, footer prose and noise links', () => {
    const html = `<!doctype html><html><head><title>Free trial &amp; Pricing</title></head><body>
      <!-- <a href="/valuation">Request a valuation</a> -->
      <script>const cta = '<a href="/demo">Book a demo</a>';</script>
      <style>/* <button>Request a quote</button> */</style>
      <noscript><a href="/pricing">Pricing</a></noscript>
      <template><button>Book a viewing</button></template>
      <div hidden><a href="/demo">Book a demo</a></div>
      <div aria-hidden="true"><button>Request a quote</button></div>
      <div style="display: none"><a href="/pricing">Pricing</a></div>
      <div style="visibility: hidden"><input type="submit" value="Book an appointment"></div>
      <button disabled>Free trial</button>
      <div role="button" aria-disabled="true">Request a callback</div>
      <input type="hidden" value="Request a valuation" />
      <input type="text" value="Book a demo" />
      <a href="/about">About us <span style="display:none">Book a demo</span></a>
      <a name="top">Request a valuation</a>
      <p>You can request a valuation, book a viewing, start a free trial, or ask for pricing anytime.</p>
      <a href="/blog/valuation-guide">Property valuation guide</a>
      <a href="/blog/tips">5 tips before your home valuation</a>
      <a href="/faq/pricing">Pricing FAQ</a>
      <a href="/terms">Free trial terms</a>
      <a href="/cancel">Cancel appointment</a>
      <a href="/sales">Sales</a>
      <a href="/floor-plans">Floor plans</a>
      <a href="/contact">Contact us</a>
      <a href="/video">Watch a demo</a>
      <a href="/blog/card" class="card"><h3>Market update</h3><p>Read our latest report on how to prepare your property before you request a valuation or book a viewing with our Wicklow team.</p></a>
      <footer><p>&copy; 2026 Acme Estates. Transparent pricing and free quotes for every seller.</p><a href="/privacy">Privacy policy</a></footer>
    </body></html>`;
    expect(extractEnquiryPaths(html)).toEqual([]);
    expect(classifyEnquiryLabel('Book a valuation appointment')).toBe('Request a valuation');
    expect(classifyEnquiryLabel('Free 14-day trial')).toBe('Free trial');
    expect(classifyEnquiryLabel('Book online')).toBe('Book an appointment');
  });

  it('fetches only one page via siteVariants or explicit target and returns only value and data.url', async () => {
    const seen: string[] = [];
    serve({
      'https://acme.ie/': new Error('ECONNREFUSED'),
      'https://www.acme.ie/': () => new Response(
        htmlPage('<a href="/valuation?token=secret123&email=lead@example.com">Request a valuation</a><form><input name="email" value="private@example.com"></form>'),
        { headers: { 'content-type': 'text/html' } },
      ),
    }, seen);

    const hit = await signalKind('enquiry_paths').run({ domain: 'acme.ie' }, ctx());
    expect(seen).toEqual(['https://acme.ie/', 'https://www.acme.ie/']);
    expect(hit).toEqual({ value: ['Request a valuation'], data: { url: 'https://www.acme.ie/' } });
    expect(Object.keys(hit!.data!)).toEqual(['url']);
    const serialized = JSON.stringify(hit);
    expect(serialized).not.toContain('secret123');
    expect(serialized).not.toContain('private@example.com');
    expect(serialized).not.toContain('/valuation');
    expect(serialized).not.toContain('<a');

    const targetSeen: string[] = [];
    serve({
      'https://acme.ie/sell': () => new Response(
        htmlPage('<a href="/book-viewing">Book a viewing</a>'),
        { headers: { 'content-type': 'text/html' } },
      ),
    }, targetSeen);
    const targetHit = await enquiryPaths({ domain: 'acme.ie', target: 'https://acme.ie/sell' }, ctx());
    expect(targetSeen).toEqual(['https://acme.ie/sell']);
    expect(targetHit).toEqual({ value: ['Book a viewing'], data: { url: 'https://acme.ie/sell' } });

    expect(await enquiryPaths({}, ctx())).toBeNull();
  });

  it('treats random copy, footer edits and wording variants of the same option as unchanged', async () => {
    serve({
      'https://acme.ie/': () => new Response(
        htmlPage('<nav><a href="/pricing">Pricing</a><a href="/demo">Book a demo</a></nav><footer>&copy; 2025 Acme Ltd.</footer>'),
        { headers: { 'content-type': 'text/html' } },
      ),
    });
    const first = await enquiryPaths({ domain: 'acme.ie' }, ctx());

    serve({
      'https://acme.ie/': () => new Response(
        htmlPage('<main><p>Spring update! Call us for a free quote or valuation today.</p><button>Request a live demo</button><a href="/plans">View pricing</a></main><footer>&copy; 2026 Acme Ltd. Book a viewing by phone.</footer>'),
        { headers: { 'content-type': 'text/html' } },
      ),
    });
    const second = await enquiryPaths({ domain: 'acme.ie' }, ctx(first));
    expect(first).toEqual({ value: ['Book a demo', 'Pricing'], data: { url: 'https://acme.ie/' } });
    expect(second).toEqual(first);
  });

  it('preserves the last good reading on blocked/error pages and skips baseline when first run is blocked', async () => {
    serve({ 'https://acme.ie/': () => new Response('Forbidden', { status: 403 }) });
    expect(await enquiryPaths({ domain: 'acme.ie' }, ctx())).toBeNull();

    serve({ 'https://acme.ie/': () => new Response(htmlPage('<a href="/demo">Book a demo</a>', 'Just a moment...')) });
    expect(await enquiryPaths({ domain: 'acme.ie' }, ctx())).toBeNull();

    serve({ 'https://acme.ie/': () => new Response('<html><body>Loading</body></html>') });
    expect(await enquiryPaths({ domain: 'acme.ie' }, ctx())).toBeNull();

    const prev = { value: ['Book a demo', 'Pricing'], data: { url: 'https://acme.ie/' } };
    serve({ 'https://acme.ie/': () => new Response('Service unavailable', { status: 503 }) });
    expect(await enquiryPaths({ domain: 'acme.ie' }, ctx(prev))).toEqual(prev);

    // Engine stores an empty array reading as `{ value: null, data: { url } }`.
    const emptyPrev = { value: null, data: { url: 'https://acme.ie/' } };
    serve({ 'https://acme.ie/': () => new Response('Forbidden', { status: 403 }) });
    expect(await enquiryPaths({ domain: 'acme.ie' }, ctx(emptyPrev))).toEqual({ value: [], data: { url: 'https://acme.ie/' } });
  });

  it('works in the table engine: first real run is baseline, copy/blocked runs are unchanged, new option triggers a change', async () => {
    const db = new Db(':memory:');
    const store = new Store(db);
    const engine = new Engine(store, new Settings(db), new Bus());
    const changes: { from: unknown; to: unknown }[] = [];
    engine.onSignalChange = (e) => changes.push({ from: e.from, to: e.to });

    const tableId = store.createTable(workspace(db), 'Accounts');
    store.createColumn(tableId, { name: 'Domain', type: 'text' });
    const colId = store.createColumn(tableId, {
      name: 'Enquiry options',
      type: 'signal',
      config: { kind: 'enquiry_paths', inputs: { domain: '{{Domain}}' } },
    });
    const [rowId] = store.addRows(tableId, [{ Domain: 'acme.ie' }]);

    const runAndSettle = async () => {
      engine.run(tableId, { force: true });
      for (let i = 0; i < 100; i++) {
        const s = engine.stats(tableId);
        if (!s.pending && !s.running) return;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error('engine did not settle');
    };

    // 1. Blocked first run does not establish a baseline.
    serve({ 'https://acme.ie/': () => new Response('Forbidden', { status: 403 }) });
    await runAndSettle();
    expect(store.cell(rowId, colId)?.value).toBeNull();
    expect(changes).toEqual([]);

    // 2. First good run establishes baseline without firing a change event.
    serve({ 'https://acme.ie/': () => new Response(htmlPage('<a href="/pricing">Pricing</a>')) });
    await runAndSettle();
    expect(store.cell(rowId, colId)?.value).toEqual({ value: ['Pricing'], data: { url: 'https://acme.ie/' } });
    expect(changes).toEqual([]);

    // 3. Copy/footer edits keep the same value and fire no change.
    serve({ 'https://acme.ie/': () => new Response(htmlPage('<a href="/pricing">See pricing</a><footer>Updated copy 2026: free quote and valuation!</footer>')) });
    await runAndSettle();
    expect(store.cell(rowId, colId)?.value).toEqual({ value: ['Pricing'], data: { url: 'https://acme.ie/' } });
    expect(changes).toEqual([]);

    // 4. Temporary bot wall preserves the last good reading and fires no change.
    serve({ 'https://acme.ie/': () => new Response(htmlPage('<p>Blocked</p>', 'Just a moment...')) });
    await runAndSettle();
    expect(store.cell(rowId, colId)?.value).toEqual({ value: ['Pricing'], data: { url: 'https://acme.ie/' } });
    expect(changes).toEqual([]);

    // 5. Newly visible enquiry button fires a single change event.
    serve({ 'https://acme.ie/': () => new Response(htmlPage('<a href="/pricing">Pricing</a><a href="/valuation">Request a valuation</a>')) });
    await runAndSettle();
    expect(store.cell(rowId, colId)?.value).toEqual({ value: ['Pricing', 'Request a valuation'], data: { url: 'https://acme.ie/' } });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toEqual({
      from: { value: ['Pricing'], data: { url: 'https://acme.ie/' } },
      to: { value: ['Pricing', 'Request a valuation'], data: { url: 'https://acme.ie/' } },
    });
  });
});
