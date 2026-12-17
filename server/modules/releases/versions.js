import { existsSync } from 'node:fs';
import { appVersion, releaseVersion, isNewerVersion, updateCommand } from '../../../shared/app-version.js';

const source = 'https://raw.githubusercontent.com/ng14th/agent-harbor/main/package.json';
const cacheMs = 5 * 60_000;

export function createVersionStatus({ fetchRelease = fetch, now = Date.now } = {}) {
  let latestVersion = null, checkedAt = null, pending;
  const container = process.env.DOCKER_LOCAL_SETUP === '1';
  const checkout = existsSync(new URL('../../../.git', import.meta.url));
  return async () => {
    if (!pending && (checkedAt === null || now() - checkedAt >= cacheMs)) {
      pending = (async () => {
        const response = await fetchRelease(source, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error('Release check unavailable');
        const latest = releaseVersion((await response.json()).version);
        if (latest) latestVersion = latest;
      })().catch(() => {}).finally(() => { checkedAt = now(); pending = null; });
    }
    if (pending) await pending;
    return {
      version: appVersion, latestVersion, updateAvailable: isNewerVersion(latestVersion, appVersion),
      updateCommand: container ? 'git pull --ff-only && docker compose up -d --build' : checkout ? updateCommand : null,
      releasesUrl: 'https://github.com/ng14th/agent-harbor#installation',
    };
  };
}
