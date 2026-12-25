import pkg from '../package.json' with { type: 'json' };

export const appVersion = pkg.version;
export const updateCommand = 'agent-harbor update';

export function releaseVersion(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) return null;
  return value.split('.').every(part => Number.isSafeInteger(Number(part))) ? value : null;
}

export function isNewerVersion(candidate, current) {
  if (!releaseVersion(candidate) || !releaseVersion(current)) return false;
  const left = candidate.split('.').map(Number), right = current.split('.').map(Number);
  for (let index = 0; index < 3; index++) if (left[index] !== right[index]) return left[index] > right[index];
  return false;
}
