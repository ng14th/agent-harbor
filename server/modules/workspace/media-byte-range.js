export function unsignedDecimal(value) {
  return typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : NaN;
}

// A/V clients normally request a single interval. Refuse ambiguous or
// multipart requests instead of doing unbounded work for unauthenticated bytes.
export function mediaByteRange(header, size) {
  if (header === undefined) return { start: 0, end: size - 1 };
  const match = typeof header === 'string' && /^bytes=(\d{0,10})-(\d{0,10})$/.exec(header);
  if (!match || size === 0 || (!match[1] && !match[2])) return null;
  const [, left, right] = match;
  if (!left) {
    const suffix = unsignedDecimal(right);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : null;
  }
  const start = unsignedDecimal(left);
  const end = right ? Math.min(unsignedDecimal(right), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}
