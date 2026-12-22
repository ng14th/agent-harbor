import { realpathSync } from 'node:fs';
import { inspectSharedCodex, prepareSharedCodex } from './shared-codex.js';
import { copyResources } from './resource-copy.js';
export { sharedProviderFields } from './account-resources.js';

export function inspectSharedProvider(provider, source) {
  if (provider === 'codex') return inspectSharedCodex(source);
  if (source) realpathSync(source);
  return { args: [], instructions: '' };
}

export function prepareSharedProvider(provider, source, profile, options) {
  if (provider === 'codex') return prepareSharedCodex(source, profile, options);
  copyResources(provider, profile, source, options);
  return { args: [], instructions: '' };
}
