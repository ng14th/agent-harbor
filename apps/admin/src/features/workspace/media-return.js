const key = 'harbor:media-return';
const workspaceKey = 'harborMediaWorkspace';
const workspaceHash = '#harbor-workspace=';

function workspaceUrl(target, location) {
  if (!location?.href) return undefined;
  const url = new URL(location.href);
  if (url.pathname !== '/' || (url.hash && !url.hash.startsWith(workspaceHash))) return undefined;
  url.hash = target ? workspaceHash + encodeURIComponent(JSON.stringify([target.kind, target.serverId, target.id])) : '';
  return url.href;
}
const ttl = 20 * 60_000;
const kinds = ['terminal', 'team'];
const tabs = ['images', 'videos', 'audio', 'other', 'all'];

function storageNames() {
  return globalThis.navigator?.standalone || globalThis.matchMedia?.('(display-mode: standalone)').matches
    ? ['sessionStorage', 'localStorage'] : ['sessionStorage'];
}

export function rememberMediaWorkspace({ id, kind, serverId }, history = globalThis.history, storage = globalThis.sessionStorage, location = globalThis.location) {
  const target = { id, kind, serverId };
  if (!validWorkspace(target)) return;
  try { history.replaceState({ ...history.state, [workspaceKey]: target }, '', workspaceUrl(target, location)); } catch {}
  try { storage?.setItem(workspaceKey, JSON.stringify(target)); } catch {}
}

const validWorkspace = state => state && [state.id, state.serverId].every(value =>
  typeof value === 'string' && value.length > 0 && value.length <= 160) && kinds.includes(state.kind);

export function readMediaWorkspace(history = globalThis.history, storage = globalThis.sessionStorage, location = globalThis.location) {
  const entry = history?.state?.[workspaceKey];
  if (validWorkspace(entry)) return { ...entry, mode: 'session' };
  try {
    if (location?.hash?.startsWith(workspaceHash)) {
      const [kind, serverId, id] = JSON.parse(decodeURIComponent(location.hash.slice(workspaceHash.length)));
      const target = { kind, serverId, id };
      if (validWorkspace(target)) return { ...target, mode: 'session' };
    }
  } catch {}
  // Some web views reconstruct a history entry on return from the native viewer.
  try {
    const saved = JSON.parse(storage?.getItem(workspaceKey));
    if (validWorkspace(saved)) return { ...saved, mode: 'session' };
  } catch {}
  return null;
}

export function clearMediaWorkspace(history = globalThis.history, storage = globalThis.sessionStorage, location = globalThis.location) {
  try { storage?.removeItem(workspaceKey); } catch {}
  if (!history?.state?.[workspaceKey] && !location?.hash?.startsWith(workspaceHash)) return;
  const { [workspaceKey]: _, ...state } = history.state || {};
  try { history.replaceState(state, '', workspaceUrl(null, location)); } catch {}
}

export function saveMediaReturn(state) {
  for (const name of storageNames()) {
    try { globalThis[name].setItem(key, JSON.stringify({ ...state, expires: Date.now() + ttl })); } catch {}
  }
}

export function readMediaReturn() {
  for (const name of storageNames()) {
    try {
      const state = JSON.parse(globalThis[name].getItem(key));
      if (!state) continue;
      if (Number.isFinite(state.expires) && state.expires > Date.now() &&
          typeof state.serverId === 'string' && typeof state.id === 'string' &&
          kinds.includes(state.kind) && tabs.includes(state.tab)) return state;
      globalThis[name].removeItem(key);
    } catch {}
  }
  return null;
}

export function mediaSessionHref({ id, kind, serverId }, location = globalThis.location) {
  if (!location || !id || !serverId || !kinds.includes(kind)) return '';
  const url = new URL('/', location.href);
  url.searchParams.set('harborSession', id);
  url.searchParams.set('harborKind', kind);
  url.searchParams.set('harborServer', serverId);
  return url.href;
}

export function clearMediaReturn() {
  for (const name of storageNames()) {
    try { globalThis[name].removeItem(key); } catch {}
  }
}
