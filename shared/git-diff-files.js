// Git -z output preserves spaces, tabs, newlines and Unicode in file names.
export function gitDiffFiles(names, statistics) {
  const stats = new Map(), numbers = statistics.split('\0');
  for (let index = 0; index < numbers.length;) {
    const record = numbers[index++];
    if (!record) continue;
    const first = record.indexOf('\t'), second = record.indexOf('\t', first + 1);
    const added = record.slice(0, first), removed = record.slice(first + 1, second);
    let path = record.slice(second + 1);
    if (!path) { index++; path = numbers[index++]; }
    stats.set(path, { additions: added === '-' ? null : Number(added), deletions: removed === '-' ? null : Number(removed), binary: added === '-' || removed === '-' });
  }
  const files = [], fields = names.split('\0');
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    if (!status) continue;
    const oldPath = fields[index++], path = /^[RC]/.test(status) ? fields[index++] : oldPath;
    files.push({ path, status: status[0], ...(oldPath !== path ? { oldPath } : {}), ...stats.get(path) });
  }
  return files;
}
