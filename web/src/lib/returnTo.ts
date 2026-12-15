/** Accept only safe relative in-app paths (reject external URLs, protocol-relative paths, backslashes, control chars). */
export function safeReturnTo(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  try {
    const base = window.location.origin;
    const parsed = new URL(trimmed, base);
    if (parsed.origin !== base || parsed.pathname.startsWith('//')) return null;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

export function returnLabel(path: string): string {
  const pathname = path.split(/[?#]/)[0] ?? '/';
  if (pathname === '/' || pathname === '/dashboard') return 'Back to Home';
  if (pathname.startsWith('/campaigns/')) return pathname.endsWith('/placement') ? 'Back to placement test' : 'Back to campaign';
  if (pathname === '/campaigns') return 'Back to Campaigns';
  if (pathname.startsWith('/agent')) return 'Back to Agent';
  if (pathname.startsWith('/visitors')) return 'Back to Visitors';
  if (pathname.startsWith('/inbox')) return 'Back to Master Inbox';
  if (pathname.startsWith('/settings')) return 'Back to Settings';
  if (pathname.startsWith('/tables/')) return 'Back to table';
  if (pathname.startsWith('/sender-emails')) return 'Back to Sender Emails';
  if (pathname.startsWith('/help')) return 'Back to Help';
  if (pathname.startsWith('/integrations')) return 'Back to Integrations';
  if (pathname.startsWith('/warmup')) return 'Back to Warmup';
  if (pathname.startsWith('/reddit')) return 'Back to Reddit';
  return 'Back';
}
