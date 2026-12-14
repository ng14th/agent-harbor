const normalizeName = value => value.trim().toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

export function matchesAgentName(name, query) {
  return normalizeName(name).includes(normalizeName(query));
}
