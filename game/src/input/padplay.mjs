// input/padplay.mjs -- the whole game on a controller.
//
// On the field the stick moves a hand, and holding cross (or R1, R2) touches
// the grass, as holding a mouse button does: it goes through PointerInput as
// a mouse press, so strokes, hellos, moves and grumpy bugs all work by the
// same rules. Everywhere else the stick or d-pad moves a bright highlight
// between the screen's own buttons, and cross presses it.

import { getState } from '../state.mjs';
import { go } from '../nav.mjs';
import { audio } from '../audio.mjs';
import { isModalOpen, modalKind, escapeModal, toast } from '../ui/modal.mjs';
import { el } from '../ui/dom.mjs';
import { pad, padOn, setPadOn, onPadChange, padButton, paintButtons, withButtons } from './gamepad.mjs';
import { Hand } from './hand.mjs';
import { TAP_MAX_S } from './tap.mjs';

const CONFIRM = 0, BACK = 1, SQUARE = 2, TRIANGLE = 3, L1 = 4, R1 = 5, R2 = 7, CREATE = 8, OPTIONS = 9;
const TOUCH = [CONFIRM, R1, R2];
const MOVES = { [SQUARE]: 'ring', [TRIANGLE]: 'line', [L1]: 'clear' };
const MOVE_BTN = { ring: 'left', line: 'top', clear: 'l1' };
const CARD_WAIT_MS = 400;     // a card that opened by itself takes no press yet (the last was for the grass)
const SLOW_BY_FRIEND = 0.5;   // the hand, off the grass, over a friend: easy to stop on

let game = null;

// ---- where the player is ------------------------------------------------------

let osk = null;               // the on-screen keyboard: { box, input, caps }
const shown = (e) => !!(e && e.isConnected && e.getClientRects().length);
const FIELD_STATES = ['playing', 'paused', 'level-won', 'hint'];

function scopeNow() {
  if (osk && !shown(osk.input)) closeOsk();
  if (osk) return { name: 'osk', root: osk.box };
  if (isModalOpen()) return { name: `modal:${modalKind()}`, root: document.querySelector('.modal-layer .modal-card') };
  const s = getState();
  if (FIELD_STATES.includes(s)) {
    if (game.cards.kind) return { name: `card:${game.cards.kind}`, root: game.cards.layer.querySelector('.card') };
    return { name: 'field', root: game.root };
  }
  return { name: s, root: document.querySelector('#app .screen:not(.leaving)') };
}

// ---- the highlight --------------------------------------------------------------

let cur = null, mem = null;        // the highlighted thing, and its sign, to find it after a redraw
const memory = new Map();          // what was highlighted on each screen
const stops = (s) => [...s.root.querySelectorAll('button, input, a[href]')]
  .filter((e) => !e.disabled && !e.readOnly && shown(e) && getComputedStyle(e).visibility !== 'hidden');
const signOf = (e) => e.dataset.testid || e.dataset.k || e.id || e.textContent;

function light(e) {
  if (cur && cur !== e) cur.classList.remove('pad-focus');
  cur = e;
  if (!e) return;
  e.classList.add('pad-focus');
  mem = signOf(e);
  // The page's focus too (a Bug Garden friend waits for it), but never a text
  // box's: that would bring up a phone's keyboard.
  if (e.matches('input[type=text]')) document.activeElement?.blur?.(); else if (!osk) e.focus({ preventScroll: true });
  e.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function unlight() { if (cur) cur.classList.remove('pad-focus'); cur = null; }

function focused(s) {
  if (cur && shown(cur) && !cur.disabled && s.root.contains(cur)) return cur;
  unlight();
  const all = stops(s);
  if (!all.length) return null;
  const is = (q) => all.find((x) => x.matches(q) && x.type !== 'text');
  light((mem && all.find((x) => signOf(x) === mem)) || is('[data-k=q]') || is('[data-autofocus]') || is('.primary')
    || is('button:not(.btn-back)') || all[0]);
  return cur;
}

// The nearest thing that way: straight ahead first, then off to the side.
function nextTo(s, from, dir) {
  const a = from.getBoundingClientRect(), h = dir === 'left' || dir === 'right', sg = dir === 'right' || dir === 'down' ? 1 : -1;
  const lo = (r) => (h ? r.left : r.top), hi = (r) => (h ? r.right : r.bottom), mid = (r) => (lo(r) + hi(r)) / 2;
  const clo = (r) => (h ? r.top : r.left), chi = (r) => (h ? r.bottom : r.right);
  const ahead = [];
  for (const e of stops(s)) {
    if (e === from) continue;
    const r = e.getBoundingClientRect();
    if ((mid(r) - mid(a)) * sg <= 4) continue;
    const edge = sg > 0 ? lo(r) - hi(a) : lo(a) - hi(r);
    const size = Math.min(hi(a) - lo(a), hi(r) - lo(r));
    if (edge < -size * 0.6) continue;   // beside it, not past it
    const gap = Math.max(0, clo(r) - chi(a), clo(a) - chi(r));
    ahead.push({ e, edge: Math.max(0, edge), gap, off: Math.abs((clo(r) + chi(r)) / 2 - (clo(a) + chi(a)) / 2) });
  }
  // With nothing straight ahead (Back, in a corner), simply the nearest that way.
  const straight = ahead.some((o) => o.gap === 0);
  if (!straight && h && s.name === 'settings') return null;   // (a list: left and right stay in their row)
  const side = straight ? 2.5 : 0.3;
  let best = null, bs = Infinity;
  for (const o of ahead) {
    const score = o.edge + o.gap * side + o.off * 0.15 + (o.e.matches('.title-link') ? 900 : 0);
    if (score < bs) { bs = score; best = o.e; }
  }
  return best;
}

function scroll(s, from, dy) {
  for (let e = from || s.root; e && e !== document.body; e = e.parentElement) {
    if (e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(e).overflowY)) { e.scrollBy(0, dy); return; }
  }
}

function move(s, dir) {
  const was = cur && shown(cur) && s.root.contains(cur);
  const f = focused(s);
  if (!f || !was) return;     // (it just appeared: that was the move)
  if (f.type === 'range' && (dir === 'left' || dir === 'right')) {
    f.value = String(+f.value + (dir === 'right' ? 5 : -5));
    f.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  const n = nextTo(s, f, dir);
  if (n) light(n);
  else if (dir === 'up' || dir === 'down') scroll(s, f, dir === 'up' ? -140 : 140);
}

function press(e) {
  if (!e) return;
  if (e.type === 'text') openOsk(e);
  else if (e.type !== 'range') e.click();
}

// ---- an on-screen keyboard, for the name -------------------------------------------

function openOsk(input) {
  const box = el('div', 'pad-osk');
  box.append(el('div', 'osk-text'));
  const key = (label, fn, b) => {
    const k = el('button', b ? 'wide' : '', b ? null : label);
    k.type = 'button';
    if (b) k.append(padButton(b), label); else k.dataset.k = label;
    k.addEventListener('click', fn);
    return k;
  };
  const row = (...keys) => { const r = el('div', 'osk-row'); r.append(...keys); box.append(r); };
  for (const line of ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm-\'!']) row(...[...line].map((c) => key(c, () => type(c))));
  row(key('Shift', shift, 'l1'), key('Space', () => type(' '), 'top'), key('Delete', erase, 'left'), key('Done', closeOsk, 'options'));
  osk = { box, input, caps: !input.value };
  document.body.append(box);
  showOsk();
}
function showOsk() {
  osk.box.querySelector('.osk-text').textContent = osk.input.value || ' ';
  for (const k of osk.box.querySelectorAll('[data-k]')) k.textContent = osk.caps ? k.dataset.k.toUpperCase() : k.dataset.k;
}
function type(c) {
  const { input } = osk;
  if (input.maxLength > 0 && input.value.length >= input.maxLength) return;
  input.value += osk.caps ? c.toUpperCase() : c;
  osk.caps = false;
  showOsk();
}
function erase() { osk.input.value = osk.input.value.slice(0, -1); if (!osk.input.value) osk.caps = true; showOsk(); }
function shift() { osk.caps = !osk.caps; showOsk(); }
function closeOsk() {
  if (!osk) return;
  const { box, input } = osk;
  osk = null;
  box.remove();
  if (input.isConnected) input.dispatchEvent(new Event('change', { bubbles: true }));
}

// ---- menus -----------------------------------------------------------------------

function back(s) {
  if (s.name.startsWith('modal:')) escapeModal();
  else if (s.name === 'card:pause') game.resume();
  else if (s.name === 'card:howto') game._showPauseCard();
  else if (s.name === 'card:hint' || s.name === 'card:checklist') game.cards.dismissHint?.();
  else if (s.name === 'garden') go('garden', 'btn-garden-back');
  else if (s.name === 'settings') go('settings', 'btn-settings-back');
  else if (s.name === 'map') go('map', 'btn-map-back');
  else if (s.name === 'challenge') go('challenge', 'btn-challenge-notnow');
  else if (s.name === 'ending') go('ending', 'btn-ending-map');
  else return;
  audio.play('tap');
}

function menuButton(s, i, t) {
  if (s.name === 'osk') {
    if (i === CONFIRM) press(focused(s));
    else if (i === BACK || i === OPTIONS) closeOsk();
    else if (i === SQUARE) erase();
    else if (i === TRIANGLE) type(' ');
    else if (i === L1 || i === R1) shift();
    return;
  }
  if (t - openedAt < CARD_WAIT_MS && /^card:(complete|hint|checklist)/.test(s.name)) return;
  if (i === CONFIRM) press(focused(s));
  else if (i === BACK) back(s);
  else if (i === CREATE) audio.toggleMute();
  else if (i === OPTIONS) {
    if (s.name === 'card:hint' || s.name === 'card:checklist') game.pauseFromHint();
    else if (s.name === 'card:pause' || s.name === 'card:howto') back(s);
  }
}

// ---- the field --------------------------------------------------------------------

const hand = new Hand();
let at = { u: 0.5, v: 0.5 };      // where the hand is, as a share of the field's box
let world = null;                 // the field it's on
let still = 0;                    // until when (ms) the hand waits: a press on a friend
let cursor = null;                // { el, ring, tip, tipKey }

const box = () => {
  const L = game.layout, b = L.bounds, c = L.cell;
  return { x: L.field.x + b.x0 * c, y: L.field.y + b.y0 * c, w: (b.x1 - b.x0) * c, h: (b.y1 - b.y0) * c };
};
const friendAt = (x, y) => world.friendAt(x - game.layout.field.x, y - game.layout.field.y);

function fieldTick(r, dt, t, wasOn) {
  if (world !== game.world) { world = game.world; at = { u: 0.5, v: 0.5 }; hand.stop(); }
  if (!world || getState() !== 'playing' || world.won) { hideHand(); return; }
  const input = game.input, b = box();
  let x = b.x + at.u * b.w, y = b.y + at.v * b.h;
  for (const i of r.pressed) {
    if (i === OPTIONS) { game.pause(); hideHand(); return; }
    if (i === CREATE) audio.toggleMute();
    else if (MOVES[i]) game.pressMove(MOVES[i]);
    else if (i === BACK) { if (game.armed) { game.disarm(); audio.play('click', { rate: 0.85 }); } }
    // (The press that takes over from the mouse only shows the hand.)
    else if (TOUCH.includes(i) && wasOn && !input.padDown) {
      // On a friend, the hand waits while it could be a hello: a thumb still
      // on the stick doesn't turn it into a sweep.
      still = friendAt(x, y) ? t + TAP_MAX_S * 1000 : 0;
      input.padPress(x, y);
    }
  }
  if (!TOUCH.some((i) => pad.held[i])) { input.padRelease(); still = 0; }
  if (t < still) hand.stop();
  else {
    const slow = !input.padDown && friendAt(x, y) ? SLOW_BY_FRIEND : 1;
    const [dx, dy] = hand.step(dt, pad.x, pad.y, Math.min(b.w, b.h), slow);
    if (dx || dy) {
      x = Math.max(b.x, Math.min(b.x + b.w, x + dx));
      y = Math.max(b.y, Math.min(b.y + b.h, y + dy));
      at = { u: (x - b.x) / b.w, v: (y - b.y) / b.h };
      input.padMove(x, y);
    }
  }
  input.mouse = { x, y };          // over the field: an armed move doesn't time out
  showHand(x, y, input.padDown);
}

function showHand(x, y, down) {
  if (!cursor) {
    const e = el('div', 'pad-hand');
    e.setAttribute('aria-hidden', 'true');
    const ring = el('i', 'pad-ring'), img = el('img'), tip = el('span', 'pad-tip');
    img.src = 'assets/ui/hand.png';
    img.alt = '';
    e.append(ring, img, tip);
    game.root.append(e);
    cursor = { el: e, ring, tip, tipKey: null };
  }
  const R = world.brushRadiusPx('mouse');
  const c = cursor;
  c.el.hidden = false;
  c.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  c.el.style.setProperty('--r', `${R.toFixed(1)}px`);
  c.el.classList.toggle('down', down);
  c.el.classList.toggle('low', y < 120);
  const friend = !down && friendAt(x, y);
  c.el.classList.toggle('hello', !!friend);
  const key = friend ? 'hello' : game.n === 1 && world.firstStrokeAt === null ? 'sweep' : '';
  const sign = key + pad.family;
  if (c.tipKey !== sign) {
    c.tipKey = sign;
    c.tip.hidden = !key;
    c.tip.replaceChildren(...withButtons(key === 'hello' ? '{bottom} Say hello' : 'Hold {bottom} and move the left stick'));
  }
  // The tip stays on the screen.
  if (key) {
    const half = c.tip.offsetWidth / 2 + 8;
    c.tip.style.left = `${(Math.max(half, Math.min(innerWidth - half, x)) - x).toFixed(1)}px`;
  }
}
function hideHand() { if (cursor) cursor.el.hidden = true; hand.stop(); }

// ---- button names on the screen's own buttons --------------------------------------

const CORNERS = [['.hud-pause', 'options'], ['.hud-mute', 'create'], ['.btn-back', 'right'],
  ...Object.entries(MOVE_BTN).map(([k, b]) => [`.move-btn[data-move=${k}]`, b])];
function dress() {
  paintButtons();
  for (const [q, b] of CORNERS) for (const e of document.querySelectorAll(q)) {
    if (e.querySelector(':scope > .pad-b')) continue;
    if (getComputedStyle(e).position === 'static') e.classList.add('pad-host');
    e.append(padButton(b, 'corner'));
  }
}

// ---- once a frame -----------------------------------------------------------------

let lastScope = '', openedAt = 0, lastT = 0, dressAt = 0, createDown = false;

function scopeChanged(s, t) {
  // A stick still held from the last screen moves nothing here until it's let go.
  pad.waitLetGo = true;
  openedAt = t;
  if (cur) memory.set(lastScope, mem);
  unlight();
  // Back from Settings, the Bug Garden or a card: where it was. Any other
  // screen starts on its main button.
  const from = lastScope;
  mem = /^(settings|garden|modal:|osk|card:howto)/.test(from) && !/^(modal:|osk)/.test(s.name) ? memory.get(s.name) || null : null;
  lastScope = s.name;
}

function lostNote(gone) {
  document.querySelector('.pad-lost')?.remove();
  if (!gone) return;
  const title = document.querySelector('.card-pause .card-title');
  if (title) {
    const p = el('p', 'pad-lost', 'Controller disconnected');
    p.setAttribute('role', 'alert');
    title.after(p);
  } else toast('Controller disconnected', 3200);
}

function tick(t) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, Math.max(0, (t - lastT) / 1000));
  lastT = t;
  const r = pad.poll(t);
  if (r.lost && padOn()) {
    game.pause();
    setPadOn(false);
    lostNote(true);
  }
  if (!pad.connected) { createDown = false; return; }
  lostNote(false);
  document.querySelector('.title-pad')?.remove();
  const wasOn = padOn();
  if (r.used) {
    setPadOn(true);
    if (r.pressed.length) audio.wake();
  }
  if (!padOn()) { createDown = false; return; }
  // Create acts as it's let go: held for a second, it reports a bug instead (vendor/report.js)
  if (r.pressed.includes(CREATE)) { r.pressed = r.pressed.filter((i) => i !== CREATE); createDown = true; }
  if (window.gameReport?.isOpen?.()) { createDown = false; if (r.pressed.includes(BACK)) window.gameReport.close(); return; }
  if (createDown && !pad.held[CREATE]) { createDown = false; r.pressed.push(CREATE); }
  if (t > dressAt) { dressAt = t + 150; dress(); }
  let s = scopeNow();
  if (!s.root) return;
  if (s.name !== lastScope) scopeChanged(s, t);
  if (s.name === 'field') { unlight(); fieldTick(r, dt, t, wasOn); return; }
  hideHand();
  for (const i of r.pressed) {
    // (A press that takes over from the mouse only shows the highlight.)
    if (wasOn || i !== CONFIRM) menuButton(s, i, t);
    s = scopeNow();
    if (!s.root || s.name !== lastScope) return;
  }
  // (A card that starts in its text box: no phone's keyboard, no second highlight.)
  if (document.activeElement?.matches('input[type=text]')) document.activeElement.blur();
  if (r.dir) move(s, r.dir);
  focused(s);
}

// getGame(): the Game, once there is one. Started before the game's own loop,
// so each frame's stick is in that frame's stroke.
export function startPad(getGame) {
  onPadChange((v) => {
    if (v) return;
    closeOsk();
    unlight();
    hideHand();
    game.input.padRelease();
    game.input.mouse = null;
    game._hoverEnd();
  });
  addEventListener('keydown', () => lostNote(false), true);
  requestAnimationFrame(function first(t) {
    game = getGame();
    tick(t);
  });
}

