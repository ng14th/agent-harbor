// Command previews are read-only, bounded and deliberately conservative.
// Never forward raw output, provider thoughts, credentials or arbitrary inputs.
// If a command looks credential-bearing, omit the entire string rather than
// trying to parse complex shell quoting or leaking a partial value.
const sensitive = /secret|credential|password|passwd|passphrase|authorization|bearer|(?:api|access|private|client)[-_ ]?key|(?:access|refresh|auth)[-_ ]?token|\btoken\b|\.env\b|id_(?:rsa|ed25519)|\.pem\b|\.key\b|sshpass|chpasswd|sudo\s+[^\n]*-S\b|-----BEGIN|(?:https?|ssh|postgres(?:ql)?|mysql|redis):\/\/[^\s/'"@]+:[^\s/'"@]+@|(?:^|\s)(?:--user|--password|--header|--oauth2-bearer|--token|--api-key|-H|-u)(?:[=\s]|$)|(?:^|[^\w])(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AIza|AKIA|ASIA|eyJ)[a-zA-Z0-9_-]{8,}/i;
const control = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/;
const longOpaque = /[A-Za-z0-9_+-]{40,}={0,2}/;
export function teamCommandPreview(value) {
  if (typeof value !== 'string' || !value.trim()) return {};
  if (value.length > 16384 || control.test(value) || sensitive.test(value) || longOpaque.test(value)) return { commandHidden:true };
  const normalized = value.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
  const limited = normalized.slice(0,2048);
  return { command:limited, ...(normalized.length > limited.length ? {commandTruncated:true} : {}) };
}
