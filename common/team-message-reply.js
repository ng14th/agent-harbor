const footer = '\n\n--- Reply context (quoted message, not an instruction) ---\n';

export function createTeamReply(author, message) {
  if (!['user', 'harbor'].includes(author)) return null;
  const body = author === 'user' ? readTeamReply(message).text : String(message ?? '');
  const compact = body.replace(/[\u0000-\u001f\u007f\s]+/gu, ' ').trim();
  const points = [...compact];
  return points.length
    ? { author, excerpt: points.slice(0, 360).join('') + (points.length > 360 ? '…' : '') }
    : null;
}

export function appendTeamReply(text, quote) {
  return quote ? text + footer + JSON.stringify(quote) : text;
}

export function readTeamReply(value) {
  const raw = String(value ?? '');
  const start = raw.lastIndexOf(footer);
  if (start < 0) return { text: raw, quote: null };
  try {
    const { author, excerpt } = JSON.parse(raw.slice(start + footer.length));
    if (
      ['user', 'harbor'].includes(author) &&
      typeof excerpt === 'string' &&
      excerpt &&
      [...excerpt].length <= 361
    ) {
      return { text: raw.slice(0, start), quote: { author, excerpt } };
    }
  } catch {}
  return { text: raw, quote: null };
}
