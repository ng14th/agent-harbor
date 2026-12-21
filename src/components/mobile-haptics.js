// Real vibration is optional; unsupported browsers keep the normal visual feedback.
export function pulseMobile(ms = 10) {
  try { globalThis.navigator?.vibrate?.(ms); }
  catch { /* Device settings or browser policy may disallow feedback. */ }
}
