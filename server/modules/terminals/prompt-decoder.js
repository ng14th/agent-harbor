// A terminal paste is one prompt, including newlines inside its bracketed frame.
export function createPromptDecoder({ submit, echo, interrupt, end }) {
  const start = '\x1b[200~', finish = '\x1b[201~';
  let buffer = '', prompt = '', paste = false, skipLF = false, discard = false;
  function append(text) {
    if (discard) return;
    if (prompt.length + text.length > 32_000) { prompt = ''; discard = true; echo('\r\nPrompt vượt 32.000 ký tự.\r\n'); return; }
    prompt += text; echo(text.replace(/\x1b/g, '␛').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'));
  }
  return chunk => {
    buffer += chunk;
    while (buffer) {
      if (paste) {
        const index = buffer.indexOf(finish);
        if (index < 0) { const count = Math.max(0, buffer.length - finish.length + 1); append(buffer.slice(0, count)); buffer = buffer.slice(count); return; }
        append(buffer.slice(0, index)); buffer = buffer.slice(index + finish.length); paste = false; continue;
      }
      if (buffer.startsWith(start)) { buffer = buffer.slice(start.length); paste = true; skipLF = false; continue; }
      if (start.startsWith(buffer)) return;
      if (buffer[0] === '\x1b') {
        if (buffer.length === 1) return;
        if (buffer[1] !== '[') { buffer = buffer.slice(1); continue; }
        const escape = buffer.match(/^\x1b\[[0-9;?]*[A-Za-z~]/);
        if (!escape && /^\x1b\[[0-9;?]*$/.test(buffer) && buffer.length < 32) return;
        buffer = buffer.slice(escape?.[0].length || 1); continue;
      }
      const char = String.fromCodePoint(buffer.codePointAt(0)); buffer = buffer.slice(char.length);
      if (char === '\n' && skipLF) { skipLF = false; continue; }
      skipLF = char === '\r';
      if (char === '\r' || char === '\n') { const value = prompt; prompt = ''; echo('\r\n'); if (!discard) submit(value); discard = false; }
      else if (char === '\x03') { prompt = ''; discard = false; interrupt(); }
      else if (char === '\x04' && !prompt) end();
      else if (char === '\x7f' || char === '\b') { if (prompt) { prompt = [...prompt].slice(0, -1).join(''); echo('\b \b'); } }
      else if (char >= ' ' || char === '\t') append(char);
    }
  };
}
