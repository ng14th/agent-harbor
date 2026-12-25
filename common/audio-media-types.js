export const audioMediaTypes = Object.freeze({
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
});

export function audioMediaMime(path) {
  if (typeof path !== 'string') return null;
  const extension = path.match(/\.[a-z0-9]+$/i)?.[0].toLowerCase();
  return audioMediaTypes[extension] || null;
}
