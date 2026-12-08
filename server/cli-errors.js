const detailText = value => {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return ['message', 'additionalDetails', 'code', 'httpStatusCode', 'requestId', 'codexErrorInfo'].flatMap(key => {
    const part = value[key];
    if (part == null) return [];
    return `${key}: ${typeof part === 'object' ? JSON.stringify(part) : part}`;
  }).join('\n');
};

export function cliError(summary, details, secrets = []) {
  let text = [summary, ...details.map(detailText)].filter(Boolean).join('\n');
  text = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 6) text = text.split(secret).join('[REDACTED]');
  text = text.replace(/(Bearer\s+)[^\s"',;]+/gi, '$1[REDACTED]')
    .replace(/\bsk-[a-zA-Z0-9_-]+/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|secret)["']?\s*[:=]\s*["']?)[^\s"',;}]+/gi, '$1[REDACTED]');
  return new Error(text.length > 8000 ? text.slice(0, 8000) + '\n[Chi tiết lỗi đã được rút gọn]' : text);
}
