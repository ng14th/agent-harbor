// CLI programs may send colors chosen for a dark terminal, even in light mode.
const luminance = rgb => rgb.reduce((sum, value, index) => {
  const channel = value / 255;
  return sum + (channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index];
}, 0);

function lightColor(rgb, background) {
  rgb = rgb.map(value => Math.min(255, value));
  if (background) return rgb.map(value => Math.round(230 + value * 25 / 255));
  // Remove the white mixed into CLI pastels before darkening, preserving vivid hues.
  const minimum = Math.min(...rgb), chroma = Math.max(...rgb) - minimum;
  if (chroma >= 24) rgb = rgb.map(value => Math.round(38 + (value - minimum) * 217 / chroma));
  while (luminance(rgb) > .095) rgb = rgb.map(value => Math.floor(value * .9));
  return rgb;
}

function indexedColor(index) {
  if (index < 16) return [[36,50,71],[153,27,27],[22,101,52],[133,77,14],[30,64,175],[134,25,143],[21,94,117],[71,85,105]][index % 8];
  if (index >= 232) return Array(3).fill(8 + (index - 232) * 10);
  const value = index - 16, channel = n => n ? 55 + n * 40 : 0;
  return [channel(Math.floor(value / 36)), channel(Math.floor(value / 6) % 6), channel(value % 6)];
}

export function createTerminalOutput(light) {
  let pending = '';
  return data => {
    if (!light) return data;
    let value = pending + data; pending = '';
    const incomplete = value.match(/\x1b(?:\[[\d;:]*)?$/);
    if (incomplete) { pending = incomplete[0]; value = value.slice(0, -pending.length); }
    return value.replace(/\x1b\[([\d;]*)m/g, (sequence, parameters) => {
      const input = parameters.split(';').map(Number), output = [];
      for (let i = 0; i < input.length; i++) {
        const code = input[i];
        let rgb, background = code === 48;
        if ((code === 38 || code === 48) && input[i + 1] === 2 && input.length > i + 4) {
          rgb = input.slice(i + 2, i + 5); i += 4;
        } else if ((code === 38 || code === 48) && input[i + 1] === 5 && input[i + 2] <= 255) {
          rgb = indexedColor(input[i + 2]); i += 2;
        } else if (code >= 40 && code <= 47 || code >= 100 && code <= 107) {
          background = true; rgb = indexedColor(code >= 100 ? code - 100 + 8 : code - 40);
        }
        if (rgb) output.push(background ? 48 : 38, 2, ...lightColor(rgb, background));
        else if (code === 7) output.push(48, 2, 230, 236, 243);
        else if (code === 27) output.push(49);
        // Dim text halves xterm's contrast target and fades logs on white.
        else if (code !== 2) output.push(code);
      }
      return output.length ? '\x1b[' + output.join(';') + 'm' : '';
    });
  };
}
