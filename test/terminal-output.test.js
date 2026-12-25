import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerminalOutput } from '../apps/admin/src/features/terminals/terminal-output.js';

test('light terminal makes CLI pastel text readable and dark highlights light', () => {
  const output = createTerminalOutput(true);
  const text = output('\x1b[1;38;2;180;255;200mgreen\x1b[48;2;40;40;40mhighlight\x1b[0m');
  const foreground = text.match(/38;2;(\d+);(\d+);(\d+)/).slice(1).map(Number);
  assert.ok(foreground.every(value => value < 140));
  const background = text.match(/48;2;(\d+);(\d+);(\d+)/).slice(1).map(Number);
  assert.ok(background.every(value => value >= 230));
  assert.match(text, /\x1b\[1;38/);
  assert.match(text, /\x1b\[0m$/);
  assert.equal(text.replace(/\x1b\[[\d;]*m/g, ''), 'greenhighlight');
});

test('light terminal handles split color packets, indexed backgrounds and inverse highlights', () => {
  const output = createTerminalOutput(true);
  assert.equal(output('before\x1b[48;2;'), 'before');
  assert.match(output('32;32;32mafter'), /^\x1b\[48;2;23\d;23\d;23\dmafter$/);
  assert.match(output('\x1b[38;5;231mwhite'), /38;2;(?:\d{1,2}|1[0-3]\d);/);
  assert.match(output('\x1b[40mblack background'), /48;2;23\d;23\d;23\d/);
  assert.equal(output('\x1b[7mselected\x1b[27m'), '\x1b[48;2;230;236;243mselected\x1b[49m');
  assert.equal(output('\x1b[2J\x1b[Hplain\r\n'), '\x1b[2J\x1b[Hplain\r\n');
  assert.match(output('\x1b[38;2;999;999;999m'), /^\x1b\[38;2;\d{1,3};\d{1,3};\d{1,3}m$/);
});

test('dark terminal preserves original protocol and colors byte for byte', () => {
  const output = createTerminalOutput(false), data = '\x1b[2;48;2;40;40;40m\x1b[7moriginal\x1b[0m';
  assert.equal(output(data), data);
  assert.equal(output('\x1b[38;2;'), '\x1b[38;2;');
});

test('light terminal removes dim from logs and recaps while preserving bold, italic and resets', () => {
  const output = createTerminalOutput(true);
  assert.equal(output('\x1b[2mlog output\x1b[22m'), 'log output\x1b[22m');
  assert.equal(output('\x1b[1m\x1b[2mheading'), '\x1b[1mheading');
  assert.equal(output('\x1b[2;3mRecap\x1b[m'), '\x1b[3mRecap\x1b[0m');
  assert.equal(output('\x1b[1;2mheading\x1b[0m'), '\x1b[1mheading\x1b[0m');
  assert.equal(output('\x1b['), '');
  assert.equal(output('2mcontinued'), 'continued');
});

test('gray and pastel CLI text reaches at least 7:1 contrast on white', () => {
  const output = createTerminalOutput(true);
  for (const color of ['38;2;156;163;175', '38;2;180;255;200', '38;2;170;180;255', '38;5;245']) {
    const converted = output('\x1b[2;' + color + 'mtext');
    const channels = converted.match(/38;2;(\d+);(\d+);(\d+)/).slice(1).map(Number);
    const linear = channels.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    const luminance = .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    assert.ok(1.05 / (luminance + .05) >= 7, color + ' must remain readable');
    assert.match(converted, /^\x1b\[38;2;/);
  }
});

test('light terminal keeps syntax colors saturated and distinct instead of turning pastels gray', () => {
  const output = createTerminalOutput(true), colors = [];
  for (const rgb of [[147,197,253], [180,255,200], [194,167,231], [255,133,133], [128,212,216], [255,204,153], [255,170,210]]) {
    const converted = output('\x1b[38;2;' + rgb.join(';') + 'mtext');
    const channels = converted.match(/38;2;(\d+);(\d+);(\d+)/).slice(1).map(Number);
    const maximum = Math.max(...channels), minimum = Math.min(...channels);
    assert.ok((maximum - minimum) / maximum >= .8, rgb + ' must keep a clear hue');
    const originalHue = rgb.map(value => (value - Math.min(...rgb)) / (Math.max(...rgb) - Math.min(...rgb)));
    const hue = channels.map(value => (value - minimum) / (maximum - minimum));
    assert.ok(hue.every((value, index) => Math.abs(value - originalHue[index]) < .05), 'syntax hue must be preserved');
    colors.push(channels.join(','));
  }
  assert.equal(new Set(colors).size, colors.length);
  const gray = output('\x1b[38;2;160;160;160mnote').match(/38;2;(\d+);(\d+);(\d+)/).slice(1).map(Number);
  assert.equal(gray[0], gray[1]); assert.equal(gray[1], gray[2]);
});
