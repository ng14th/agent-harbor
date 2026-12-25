import { requestNeedsUserAcceptance } from './team-request-review.js';
import { sessionMediaSource } from './session-media-links.js';

export function requestOwnedMedia(
  request,
  requests,
  items,
  formats = ['image', 'legacy-image', 'video', 'audio', 'pdf', 'web'],
) {
  if (!request?.id || (request.status !== 'completed' && !requestNeedsUserAcceptance(request))) return [];
  const start = Date.parse(request.startedAt),
    finish = Date.parse(request.finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish < start) return [];
  const acceptedFormats = new Set(formats);
  const seen = new Set();
  return (Array.isArray(items) ? items : [])
    .filter((file) => {
      if (
        file.origin !== 'agent' ||
        !acceptedFormats.has(file.format) ||
        !Number.isFinite(file.updatedAt) ||
        file.updatedAt < start ||
        file.updatedAt > finish ||
        (Number.isFinite(file.size) && file.size <= 0) ||
        typeof file.key !== 'string' ||
        !(file.key.startsWith('output:') || /^harbor-image:[a-f0-9-]{36}$/.test(file.key)) ||
        !sessionMediaSource(file.key) ||
        seen.has(file.key)
      )
        return false;
      // If any other request's time window overlaps the file, don't attach it
      // to either request. Workspace-discovered paths and user uploads are excluded.
      if (
        (requests || []).some((other) => {
          if (other.id === request.id) return false;
          const a = Date.parse(other.startedAt),
            b = Date.parse(other.finishedAt);
          return Number.isFinite(a) && file.updatedAt >= a && (!Number.isFinite(b) || file.updatedAt <= b);
        })
      )
        return false;
      seen.add(file.key);
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 12);
}
