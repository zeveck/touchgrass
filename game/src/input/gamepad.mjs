// input/gamepad.mjs -- controllers: reading one, whether it's what the player
// is using, its buttons' names and shapes, and words that name them. What
// each button does is in padplay.mjs; how the stick moves the hand, hand.mjs.
//
// Standard layout: 0 bottom face button (cross / A), 1 right (circle / B),
// 2 left (square / X), 3 top (triangle / Y), 4 to 7 L1 R1 L2 R2, 8 Create,
// 9 Options, 12 to 15 the d-pad.

const DPAD = { 12: 'up', 13: 'down', 14: 'left', 15: 'right' };
const PUSH = 0.5, LET_GO = 0.35;        // menus: how far counts as pushed, and as let go
const REPEAT_WAIT = 350, REPEAT = 120;  // ms, moving through menus with a direction held
export const DEAD = 0.25, FULL = 0.95;  // the hand: still below, full speed above

const browser = typeof window !== 'undefined' && typeof document !== 'undefined';

function stickDir(x, y, was) {
  const ax = Math.abs(x), ay = Math.abs(y), len = Math.hypot(x, y);
  if (len < (was ? LET_GO : PUSH)) return null;
  const d = ax > ay ? (x > 0 ? 'right' : 'left') : (y > 0 ? 'down' : 'up');
  // Near a diagonal, keep the direction already pushed: one push is one move.
  if (was && d !== was && (len < PUSH || Math.max(ax, ay) < 1.7 * Math.min(ax, ay))) return was;
  return d;
}

// L2 and R2 are analog: a finger resting on one isn't a press.
const isDown = (b, i, was) => (i === 6 || i === 7 ? (b.value ?? (b.pressed ? 1 : 0)) >= (was ? 0.2 : 0.4) : b.pressed);

export function familyOf(id) {
  // Xbox first: "Xbox Wireless Controller" also has PlayStation's "wireless
  // controller" in it.
  return /045e|xbox|xinput/i.test(id) ? 'xbox'
    : /057e|pro controller|joy-con/i.test(id) ? 'nintendo'
      : /054c|dualsense|dualshock|playstation|wireless controller/i.test(id) ? 'ps' : 'xbox';
}

// The controller in use: the last one with a button down or a stick moved, not the first listed. Some
// computers list one controller twice, and only one of the two ever changes.
let padIndex = null;
const lastAxes = {};
function activePad() {
  let pads = [];
  try { pads = [...(navigator.getGamepads?.() || [])].filter((p) => p?.connected); } catch { /* not allowed here */ }
  // A stick counts when it moves, not where it rests (one can rest off-center).
  const used = pads.find((p) => p.buttons.some((b) => b.pressed)
    || p.axes.some((a, i) => Math.abs(a - (lastAxes[p.index]?.[i] ?? a)) > 0.5));
  for (const p of pads) if (!lastAxes[p.index] || p === used) lastAxes[p.index] = [...p.axes];
  if (used) padIndex = used.index;
  return pads.find((p) => p.index === padIndex) || pads[0] || null;
}

export const pad = {
  id: '', family: 'xbox', standard: true, connected: false, seen: false,
  x: 0, y: 0,            // the left stick (or d-pad), dead zone taken out, length 0..1
  held: [], stick: null, nextRepeat: 0, waitLetGo: false,

  // Once a frame. What's new: buttons pressed, a direction to move the
  // highlight, whether it was used at all, and whether it has just gone.
  poll(ms) {
    const out = { pressed: [], dir: null, used: false, lost: false };
    const p = activePad();
    if (!p) {
      out.lost = this.connected;
      this.connected = false; this.held = []; this.stick = null; this.x = this.y = 0;
      return out;
    }
    const fresh = !this.connected;
    this.connected = this.seen = true;
    if (p.id !== this.id) { this.id = p.id; this.family = familyOf(p.id); }
    this.standard = p.mapping === 'standard';
    const held = Array.from(p.buttons, (b, i) => isDown(b, i, this.held[i]));
    let x = p.axes[0] || 0, y = p.axes[1] || 0;
    const stick = stickDir(x, y, fresh ? null : this.stick);
    const len = Math.hypot(x, y);
    if (len < DEAD) x = y = 0;
    else { const k = Math.min(1, (len - DEAD) / (FULL - DEAD)) / len; x *= k; y *= k; }
    const dx = (held[15] ? 1 : 0) - (held[14] ? 1 : 0), dy = (held[13] ? 1 : 0) - (held[12] ? 1 : 0);
    if (dx || dy) { const m = Math.hypot(dx, dy); x = dx / m; y = dy / m; }
    this.x = x; this.y = y;
    const di = [12, 13, 14, 15].find((i) => held[i]);
    const down = di ? DPAD[di] : stick;
    if (!down) this.waitLetGo = false;
    if (fresh) {
      // The press that shows the browser a controller only says "I'm here":
      // it presses nothing.
      out.used = held.some(Boolean);
      this.waitLetGo = !!down;
    } else {
      let dir = null;
      held.forEach((h, i) => {
        if (!h || this.held[i]) return;
        out.used = true;
        if (DPAD[i]) dir = DPAD[i]; else out.pressed.push(i);
      });
      if (!dir && stick && stick !== this.stick) dir = stick;
      if (x || y) out.used = true;
      if (dir) this.nextRepeat = ms + REPEAT_WAIT;
      else if (down && ms >= this.nextRepeat) { dir = down; this.nextRepeat = ms + REPEAT; }
      if (!this.waitLetGo) out.dir = dir;
    }
    this.held = held; this.stick = stick;
    return out;
  },
};

// A little rumble, where the player's hands are on a controller.
export function rumble(ms, strength = 0.35) {
  try {
    activePad()?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength })?.catch?.(() => {});
  } catch { /* not supported */ }
}

// ---- what the player touched last ---------------------------------------------

let on = false;
const changed = new Set();
export const padOn = () => on;
export function onPadChange(cb) { changed.add(cb); return () => changed.delete(cb); }
export function setPadOn(v) {
  if (on === v) return;
  on = v;
  document.body.classList.toggle('pad-on', v);
  for (const e of said) { if (e.isConnected) write(e); else said.delete(e); }
  for (const cb of changed) { try { cb(v); } catch (e) { console.error(e); } }
}

if (browser) {
  let moved = 0;
  addEventListener('keydown', (e) => { if (e.isTrusted) setPadOn(false); }, true);
  addEventListener('pointerdown', (e) => { if (e.isTrusted) setPadOn(false); }, true);
  // A mouse picked up again (a nudge of the table isn't).
  addEventListener('pointermove', (e) => {
    if (!on || !e.isTrusted) { moved = 0; return; }
    moved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
    if (moved > 12) setPadOn(false);
  }, true);
}

// ---- button names and shapes --------------------------------------------------

const NAMES = {
  ps: { l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2', create: 'Create', options: 'Options' },
  xbox: { bottom: 'A', right: 'B', left: 'X', top: 'Y', l1: 'LB', r1: 'RB', l2: 'LT', r2: 'RT', create: 'View', options: 'Menu' },
  nintendo: { bottom: 'B', right: 'A', left: 'Y', top: 'X', l1: 'L', r1: 'R', l2: 'ZL', r2: 'ZR', create: '−', options: '+' },
};
// PlayStation's symbols are drawn as shapes: fonts often lack them.
const shape = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`;
const SHAPES = {
  bottom: shape('<path d="M5 5l10 10M15 5l-10 10"/>'),
  right: shape('<circle cx="10" cy="10" r="5.8"/>'),
  left: shape('<path d="M4.8 4.8h10.4v10.4H4.8z"/>'),
  top: shape('<path d="M10 3.8l6.4 11H3.6z"/>'),
};
const SAY = { bottom: 'Cross', right: 'Circle', left: 'Square', top: 'Triangle' };

// A button among words, or on the corner of something: <i class="pad-b">.
export function padButton(b, cls = '') {
  const i = document.createElement('i');
  i.className = `pad-b${cls ? ` ${cls}` : ''}`;
  i.dataset.b = b;
  paint(i);
  return i;
}
function paint(i) {
  const b = i.dataset.b;
  const n = NAMES[pad.family][b];
  i.dataset.f = pad.family;
  i.setAttribute('role', 'img');
  i.setAttribute('aria-label', n || SAY[b] || b);
  i.classList.toggle('wide', !!n && n.length > 1);
  if (n) i.textContent = n; else i.innerHTML = SHAPES[b] || '';
}
// Another controller: every button on the page takes its names.
export function paintButtons() {
  for (const i of document.querySelectorAll('.pad-b')) if (i.dataset.f !== pad.family) paint(i);
}
// Words with {bottom}-style buttons in them, as nodes.
export function withButtons(text) {
  return String(text).split(/(\{[a-z0-9]+\})/).filter(Boolean)
    .map((s) => (/^\{.*\}$/.test(s) ? padButton(s.slice(1, -1)) : document.createTextNode(s)));
}

// Words that depend on the player's hands: the usual ones, or the
// controller's, changing whenever the player changes.
const said = new Set();
function write(e) {
  const { usual, padText } = e._said;
  if (on) e.replaceChildren(...withButtons(padText));
  else e.textContent = usual;
}
export function say(e, usual, padText) {
  e._said = { usual, padText };
  said.add(e);
  write(e);
  return e;
}
