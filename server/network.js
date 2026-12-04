import { BlockList, isIP } from 'node:net';

export function createClientGate(cidrs) {
  if (cidrs == null) return () => true;
  if (!Array.isArray(cidrs) || !cidrs.length) throw new Error('ALLOWED_CLIENT_CIDRS không được rỗng.');
  const allowed = new BlockList();
  for (const cidr of cidrs) {
    const [address, prefix, extra] = cidr.trim().split('/');
    const version = isIP(address);
    if (!version || extra || !/^\d+$/.test(prefix || '') || Number(prefix) > (version === 4 ? 32 : 128)) throw new Error('ALLOWED_CLIENT_CIDRS có CIDR không hợp lệ.');
    allowed.addSubnet(address, Number(prefix), version === 4 ? 'ipv4' : 'ipv6');
  }
  return address => {
    if (typeof address !== 'string') return false;
    const normalized = address.replace(/^::ffff:/i, '');
    const version = isIP(normalized);
    return Boolean(version && allowed.check(normalized, version === 4 ? 'ipv4' : 'ipv6'));
  };
}
