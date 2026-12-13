import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRc3Report } from '../src/app/rc3hid.js';

function report({ rx = 0, ry = 0, ly = 0, lx = 0, dial = 0, buttons = 0 }, prefix = 0) {
  const b = new DataView(new ArrayBuffer(13 + prefix));
  const o = prefix;
  b.setUint8(o, buttons & 0xff); b.setUint8(o + 1, (buttons >> 8) & 0xff); b.setUint8(o + 2, (buttons >> 16) & 0xff);
  [rx, ry, ly, lx, dial].forEach((v, k) => b.setInt16(o + 3 + 2 * k, v, true));
  return b;
}

test('RC3: sticks em -660..660 viram -1..1 na ordem roll, pitch, throttle, yaw, dial', () => {
  const s = parseRc3Report(report({ rx: 660, ry: -330, ly: 660, lx: -660, dial: 0 }));
  assert.deepEqual(s.axes, [1, -0.5, 1, -1, 0]);
});

test('RC3: 24 botões em bits', () => {
  const s = parseRc3Report(report({ buttons: 0b1000_0000_0000_0001_0000_0101 }));
  assert.equal(s.buttons.length, 24);
  assert.deepEqual([0, 1, 2, 8, 23].map((i) => s.buttons[i]), [1, 0, 1, 1, 1]);
});

test('RC3: tolera report ID no início e rejeita pacote curto', () => {
  const s = parseRc3Report(report({ rx: 330 }, 1));
  assert.equal(s.axes[0], 0.5);
  assert.equal(parseRc3Report(new DataView(new ArrayBuffer(8))), null);
});
