import { headline, type CellChange } from './engine/store.ts';
import { signalIntent, type SignalIntent } from './intent.ts';
import { meaningfulChange } from './signalChanges.ts';

const fortnight = 14 * 86_400_000;

export function sourceUrl(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 2000) return;
  try {
    const url = new URL(raw);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* No usable public source. */ }
}

function enquiryIntent(c: CellChange): SignalIntent | undefined {
  const values = (v: unknown) => {
    const options = headline(v);
    return Array.isArray(options) ? options.filter((x): x is string => typeof x === 'string') : [];
  };
  const old = values(c.from);
  const added = values(c.to).filter((label) => !old.includes(label));
  if (!added.length) return {
    level: 'watch', evidence: 'An enquiry option was no longer visible.',
    why: 'Navigation or page layout may have changed.', next: 'Check the page again before drawing a conclusion.',
  };
  const option = added[0]!.slice(0, 60).replace(/[\r\n<>]/g, ' ');
  const pricing = /pricing/i.test(option);
  const viewing = /viewing|appointment|demo/i.test(option);
  const offer = pricing ? 'a short comparison of how visitors get from pricing to a sales conversation'
    : viewing ? 'a sample confirmation and reminder sequence for people who book'
    : /trial/i.test(option) ? 'a short onboarding sequence for new trial users'
    : 'a sample follow-up that acknowledges the request and suggests the next step';
  return {
    level: pricing ? 'research' : 'act',
    evidence: `“${option}” appeared on the monitored page.`,
    why: pricing ? 'Buyers can now find a pricing link here. The underlying offer may be unchanged.'
      : 'This is a specific place to check how enquiries get from the website to the team.',
    next: 'Check the link and the steps that follow. Ask the person responsible for inbound enquiries.',
    opener: `I noticed the “${option}” option on your site. Would it help if I sent over ${offer}?`,
    url: sourceUrl((c.to as { data?: { url?: string } } | null)?.data?.url),
  };
}

/** Feed, digest and push alerts share the same evidence and timing rules. */
export function assessChange(c: CellChange, now: Date, changedAt?: string): SignalIntent | undefined {
  if (c.type !== 'signal' || !meaningfulChange(c)) return;
  const suggestion = c.kind === 'enquiry_paths' ? enquiryIntent(c) : signalIntent(c, now);
  if (!suggestion) return;
  if (changedAt && suggestion.level !== 'watch') {
    const age = now.getTime() - Date.parse(changedAt);
    if (!Number.isFinite(age) || age < -86_400_000 || age > fortnight) {
      return {
        level: 'watch', evidence: suggestion.evidence, url: sourceUrl(suggestion.url),
        why: 'This observation may be out of date.', next: 'Check for newer evidence before reaching out.',
      };
    }
  }
  return { ...suggestion, url: sourceUrl(suggestion.url) };
}
