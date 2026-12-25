export function antigravityQuotaGroup(model) {
  if (typeof model !== 'string') return null;
  if (/^(gemini|orchestrator)(?:\b|[-_])/i.test(model)) return 'Gemini Models';
  if (/^(claude|gpt)(?:\b|[-_])/i.test(model)) return 'Claude and GPT models';
  return null;
}

export function antigravityQuotaBucket(id) {
  const match = /^(gemini|3p)-(5h|weekly)$/.exec(id);
  return match ? { group: match[1] === 'gemini' ? 'Gemini Models' : 'Claude and GPT models', label: match[2] === '5h' ? '5 giờ' : '7 ngày' } : { label: id };
}
