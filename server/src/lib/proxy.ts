/**
 * Which proxies may tell Kinetic the address of a visitor (TRUST_PROXY).
 *
 * A reverse proxy or tunnel passes the address on in a header, but anyone can send that header.
 * It counts only when the connection comes from a proxy on this list. Otherwise a script could
 * use a made-up address for every password guess and never reach the limit for one place.
 */
import { BlockList, isIP } from 'node:net';

export type ProxyTrust = (address: string) => boolean;

const LOOPBACK = ['127.0.0.0/8', '::1/128'];
const NAMES: Record<string, string[]> = {
  loopback: LOOPBACK,
  // This computer, Docker and the local network.
  private: [...LOOPBACK, '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', 'fc00::/7', 'fe80::/10'],
};

/** "none", "all", or a list of "loopback", "private", addresses and ranges such as 203.0.113.0/24. */
export function parseTrustProxy(setting: string): ProxyTrust {
  const entries = setting.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (entries.length === 1 && entries[0] === 'all') return () => true;
  if (entries.length === 1 && entries[0] === 'none') return () => false;

  const list = new BlockList();
  for (const entry of entries.flatMap((e) => NAMES[e] ?? [e])) {
    const [address = '', bits, more] = entry.split('/');
    const family = isIP(address);
    const max = family === 6 ? 128 : 32;
    const prefix = bits === undefined ? max : /^\d{1,3}$/.test(bits) ? Number(bits) : NaN;
    if (!family || more !== undefined || !(prefix >= 1 && prefix <= max)) {
      throw new Error(`TRUST_PROXY: "${entry}" is not an address or a range. Use loopback, private, none, all, or a list such as "loopback, 203.0.113.0/24".`);
    }
    list.addSubnet(address, prefix, family === 6 ? 'ipv6' : 'ipv4');
  }
  return (address) => {
    const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').split('%')[0]!;
    const family = isIP(plain);
    return family !== 0 && list.check(plain, family === 6 ? 'ipv6' : 'ipv4');
  };
}
