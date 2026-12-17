// Only used with the streaming-enabled Go transport. JSON is decoded *after* finding a
// complete line; a binary payload can contain LF, NUL or arbitrary UTF-8 bytes.
export function previewFrameDecoder(dispatch, invalid, allowsWindow = () => false) {
  let parts = [], size = 0, header = null, failed = false;
  function fail() { failed = true; invalid(); }
  return chunk => {
    let offset = 0;
    while (!failed && offset < chunk.length) {
      const end = header ? offset + header.length - size : chunk.indexOf(10, offset);
      const complete = end >= 0 && end <= chunk.length;
      const part = chunk.subarray(offset, complete ? end : chunk.length);
      size += part.length;
      if (size > 32 * 1024 * 1024) return fail();
      parts.push(part);
      if (!complete) return;
      const bytes = parts.length === 1 ? parts[0] : Buffer.concat(parts, size);
      parts = []; size = 0;
      if (header) {
        dispatch({ event: 'ssh-message', connection: header.connection, message: { id: header.id, result: bytes } });
        header = null;
        offset = end;
      } else {
        let message;
        try { message = JSON.parse(bytes.toString('utf8')); } catch { return fail(); }
        if (message?.event === 'ssh-preview-bytes') {
          if (!Number.isSafeInteger(message.length) || message.length < 1 || message.length > (allowsWindow() ? 256 : 64) * 1024 ||
              typeof message.connection !== 'string' || typeof message.id !== 'string' || !/^[0-9]{1,16}$/.test(message.id)) return fail();
          header = message;
        } else dispatch(message);
        offset = end + 1;
      }
    }
  };
}
