/**
 * Demo installs carry a flag in their database, so a demo data folder stays a demo however it is
 * started: mail never leaves the process and the made-up *.test domains pass the DNS checks.
 */
import type { Db } from '../db/db.ts';
import { setHealthResolver } from '../engine/health.ts';
import { setRecipientResolver } from '../engine/recipientDomain.ts';
import { setDemoResolver, type Resolver } from '../lib/dns.ts';
import { getSetting, setSetting } from '../settings.ts';

export const DEMO_LOGIN = { email: 'demo@kinetic.test', password: 'demo-password' };

export const isDemo = (db: Db): boolean => getSetting(db, 'demo_mode') === '1';

export function markDemo(db: Db) {
  setSetting(db, 'demo_mode', '1');
}

/** Answers DNS questions about the demo's domains without asking a real name server. */
export function useDemoDns() {
  const missing = () => Promise.reject(Object.assign(new Error('not listed'), { code: 'ENOTFOUND' }));
  const resolveMx = async (domain: string) => [{ exchange: `mx.${domain}`, priority: 10 }];
  setRecipientResolver({ resolveMx, resolve4: async () => ['192.0.2.1'], resolve6: async () => [] });
  const domains: Resolver = {
    resolveMx,
    resolveTxt: async (name) => {
      if (name.startsWith('_dmarc.')) return [['v=DMARC1; p=quarantine']];
      if (name.includes('._domainkey.')) return name.startsWith('default.') ? [['v=DKIM1; k=rsa; p=demo']] : missing();
      return [['v=spf1 mx -all']];
    },
  };
  setDemoResolver(domains);
  setHealthResolver({ ...domains, resolve4: missing }); // on no blocklist
}
