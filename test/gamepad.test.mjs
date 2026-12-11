// test/gamepad.test.mjs -- the controller's hand and words (the rest of it
// needs a browser).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hand, CROSS_PER_S, RUN_UP } from '../game/src/input/hand.mjs';
import { familyOf } from '../game/src/input/gamepad.mjs';
import { HINTS, CHECKLIST, forPad } from '../game/src/hints.mjs';
import { speedFactor } from '../game/src/sim/grid.mjs';

const DT = 1 / 60;
const push = (h, s, x, y, field = 750) => { let d = 0; for (let k = 0; k < s * 60; k++) { const [a, b] = h.step(DT, x, y, field); d = Math.hypot(a, b) / DT; } return d; };

test('hand: a full push crosses with the field, a long stroke picks up, and turning back loses it', () => {
  const h = new Hand();
  const early = push(h, 0.15, 1, 0), late = push(h, 1, 1, 0);
  assert.ok(early < CROSS_PER_S * 750 * 1.2);
  assert.ok(Math.abs(late - CROSS_PER_S * 750 * (1 + RUN_UP)) < 5);
  push(h, 0.2, -1, 0);
  assert.ok(h.run < 0.5);
  assert.deepEqual([push(new Hand(), 1, 0, 0)], [0]);
});

test('hand: the whole speed bonus only comes with a long full push', () => {
  assert.ok(speedFactor(push(new Hand(), 1.5, 0.7, 0)) < 1.1);
  assert.ok(speedFactor(push(new Hand(), 0.2, 1, 0)) < 1.2);
  assert.equal(speedFactor(push(new Hand(), 1.5, 1, 0)), 1.2);
});

test('hand: it stops almost at once', () => {
  const h = new Hand();
  push(h, 1, 1, 0);
  let d = 0;
  for (let k = 0; k < 30; k++) d += h.step(DT, 0, 0, 750)[0];
  assert.ok(d < 20, `${d} px`);
  assert.equal(h.vx, 0);
});

test('pad words: no taps, drags or fingers left', () => {
  for (const h of HINTS) for (const t of [h.text, h.howto]) assert.doesNotMatch(forPad(t), /\b[Tt]ap\b|finger/, t);
  for (const h of HINTS) assert.doesNotMatch(forPad(h.howto), /\bDrag\b/);
  for (const t of Object.values(CHECKLIST)) assert.doesNotMatch(forPad(t), /\b[Tt]ap\b|finger|\bDrag\b/, t);
});

test('pad names: Xbox wireless controllers are Xbox', () => {
  assert.equal(familyOf('Xbox Wireless Controller (Vendor: 045e)'), 'xbox');
  assert.equal(familyOf('DualSense Wireless Controller (Vendor: 054c)'), 'ps');
  assert.equal(familyOf('Wireless Controller'), 'ps');
  assert.equal(familyOf('Pro Controller (Vendor: 057e)'), 'nintendo');
});
