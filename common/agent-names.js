export function defaultAgentName(account) {
  if (!account.system || !/^mac-(codex|claude|gemini)$/.test(account.id)) return account.name;
  return ['Mặc định trên Mac', 'Default on Mac'].includes(account.name) ? 'Default on Mac' : 'Default on host';
}

export function teamAgentName(member) {
  if (member.name !== member.id) return member.name;
  const legacy = /^(\d+)-m-c-nh-tr-n-(mac|m-y-ch)$/.exec(member.name);
  return legacy ? `${legacy[1]}-default-on-${legacy[2] === 'mac' ? 'mac' : 'host'}` : member.name;
}
