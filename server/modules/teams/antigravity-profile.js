import { realpathSync } from 'node:fs';

export function originalTeamAccount(accounts, account) {
  if (account?.provider !== 'gemini') return account;
  const origin = accounts.snapshot(account);
  const source = accounts.get(origin.rootAccountId || account.id);
  if (!source || source.provider !== 'gemini' || origin.sourceAccountId && source.id === account.id) throw Object.assign(new Error('Không tìm thấy hồ sơ Antigravity gốc. Gỡ thành viên cũ rồi chọn lại tài khoản gốc.'), { status: 409 });
  return source;
}

export function antigravityProfileKey(accounts, account) {
  return realpathSync(accounts.configPath(originalTeamAccount(accounts, account)));
}
