/**
 * A failure budget for the login endpoint.
 *
 * Without it, the login form is an unlimited password oracle: a self-hosted
 * Kinetic opened to the internet (or to a LAN) can be brute-forced one guess
 * per request, forever. This caps failed attempts per source address, so one
 * laptop behind a NAT cannot spray a whole workspace, and per account.
 *
 * A script can use a new address for every guess, and the limit for an account
 * must not become a way to lock its owner out. So only places the account does
 * not know share that limit: a network or browser where the user signed in
 * before (login_known) goes on.
 *
 * State is in-memory on purpose: a restart clearing the budget is fine (the
 * attacker restarts the app to log in, the admin does not), and it keeps the
 * hot path free of writes. Same rule as the per-IP backstops in the other
 * products; a distributed loginGuard is the phase-2 note if this ever needs
 * to survive restarts.
 */
export interface LoginGuard {
  /** Seconds until `key` may try again, or 0 when the attempt may run. */
  check(key: string, nowMs: number): number;
  /** Record a failed attempt. Returns the retry-after seconds if this one locked the key. */
  failure(key: string, nowMs: number): number;
  /** A success clears the budget. */
  clear(key: string): void;
}

export interface LoginGuardOptions {
  maxFailures?: number;
  windowMs?: number;
}

export function createLoginGuard(opts: LoginGuardOptions = {}): LoginGuard {
  const max = opts.maxFailures ?? 5;
  const windowMs = opts.windowMs ?? 15 * 60_000;
  const state = new Map<string, { fails: number; first: number }>();

  return {
    check(key, nowMs) {
      const s = state.get(key);
      if (!s) return 0;
      if (nowMs - s.first > windowMs) { state.delete(key); return 0; }
      return s.fails >= max ? Math.ceil((s.first + windowMs - nowMs) / 1000) : 0;
    },
    failure(key, nowMs) {
      const s = state.get(key);
      if (!s || nowMs - s.first > windowMs) {
        // Made-up emails must not fill the memory.
        if (state.size > 10_000) for (const [k, v] of state) if (nowMs - v.first > windowMs) state.delete(k);
        state.set(key, { fails: 1, first: nowMs });
        return 0;
      }
      s.fails++;
      return s.fails >= max ? Math.ceil((s.first + windowMs - nowMs) / 1000) : 0;
    },
    clear(key) {
      state.delete(key);
    },
  };
}

/** One home or server holds a whole IPv6 /64, so its addresses count as one. */
export function networkOf(ip: string): string {
  if (!ip.includes(':') || ip.toLowerCase().startsWith('::ffff:')) return ip.replace(/^::ffff:/i, '');
  const [head, tail] = ip.split('%')[0]!.split('::');
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const groups = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t];
  return `${groups.slice(0, 4).join(':')}::/64`;
}
