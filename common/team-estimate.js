// A Leader may estimate total wall-clock seconds from request.startedAt.
// Estimates are optional metadata (never authority or acceptance evidence).
export const maximumTeamEstimateSeconds = 24 * 60 * 60;
export function sanitizeTeamEstimate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.hasOwn(value,'lowSeconds') || !Object.hasOwn(value,'highSeconds')) return null;
  const {lowSeconds,highSeconds} = value;
  if (!Number.isSafeInteger(lowSeconds) || !Number.isSafeInteger(highSeconds) ||
      lowSeconds < 1 || highSeconds < lowSeconds || highSeconds > maximumTeamEstimateSeconds) return null;
  return {lowSeconds,highSeconds};
}
