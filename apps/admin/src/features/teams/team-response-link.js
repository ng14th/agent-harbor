// Exact identifier correlation only; never choose a response by timing, text,
// neighboring log entries, or another agent's ownership relationship.
export function responseEntryMatches(entry, target) {
  return Boolean(entry && target && typeof target.id === 'string' && target.id &&
    typeof target.agentId === 'string' && target.agentId &&
    typeof target.requestId === 'string' && target.requestId &&
    entry.id === target.id && entry.agentId === target.agentId && entry.requestId === target.requestId);
}
export function responseText(entry) {
  return entry?.responseAvailable === true && typeof entry.response === 'string' ? entry.response : null;
}
export function responseExcerpt(text, limit = 180) {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.slice(0, limit).join('') + (chars.length > limit ? '…' : '');
}
