// Dialogs, the on-screen keyboard and sounds.
// iPadOS hides its own keyboard while a Bluetooth scanner is connected, so the app brings its own.
import { h } from './util.js';
const touch = matchMedia('(pointer: coarse)').matches;
const layer = document.getElementById('layer'), root = document.getElementById('app');
let current = null;
export const dialogOpen = () => !!current;

export function dialog({ title, body, actions = [], tone = '', onclose }) {
  closeDialog();
  const before = document.activeElement;
  const box = h('section.dialog', { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dlg-title', tabIndex: -1, class: tone },
    h('h2', { id: 'dlg-title' }, title), h('div.dialog-body', {}, body),
    h('p.form-error', { role: 'alert' }),
    h('div.actions', {}, actions.map(a => h('button', { class: a.main ? 'main' : a.danger ? 'danger' : 'plain', onclick: async e => {
      const b = e.currentTarget; if (b.disabled) return; b.disabled = true;
      try { if (!a.run || await a.run() !== false) { if (current === me) closeDialog(); } }
      catch (x) { fail(x.message || 'That did not save. Try again.'); }
      finally { b.disabled = false; }
    } }, a.label))));
  const me = { before, onclose }; current = me;
  layer.replaceChildren(box); layer.hidden = false; root.inert = true;
  (box.querySelector('[data-first]') ?? box).focus({ preventScroll: true });
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('input')) { e.preventDefault(); box.querySelector('.actions .main')?.click(); } });
  return box;
}
export function closeDialog() {
  if (!current) return;
  const c = current; current = null; hideKeys();
  layer.hidden = true; layer.replaceChildren(); root.inert = false;
  c.onclose?.(); if (c.before?.isConnected) c.before.focus({ preventScroll: true });
}
export const fail = m => { const p = layer.querySelector('.form-error'); if (p) p.textContent = m; return false; };

export function field(label, props = {}) {
  const input = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, type: 'text', ...props });
  input.setAttribute('autocorrect', 'off');
  if (touch && ['text', 'password'].includes(input.type)) {
    input.setAttribute('inputmode', 'none');
    input.addEventListener('focus', () => showKeys(input));
    input.addEventListener('blur', hideKeys);
  }
  return { input, el: h('label.field', {}, h('span', {}, label), input) };
}
export function choice(label, options, value) {
  const select = h('select', {}, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
  return { input: select, el: h('label.field', {}, h('span', {}, label), select) };
}
const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl-', 'zxcvbnm./'];
let keys, upper = false;
function showKeys(input) {
  hideKeys(); upper = !input.value;
  const put = t => { const s = input.selectionStart ?? input.value.length, e = input.selectionEnd ?? s;
    if (t === null) input.setRangeText('', s === e ? Math.max(0, s - 1) : s, e, 'end');
    else if (input.maxLength < 0 || input.value.length < input.maxLength) input.setRangeText(t, s, e, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true })); };
  const press = (label, run, cls = '', aria) => h('button', { class: cls, 'aria-label': aria, onpointerdown: e => { e.preventDefault(); run(); } }, label);
  const draw = () => keys.replaceChildren(...ROWS.map(r => h('div', {}, [...r].map(c => press(upper ? c.toUpperCase() : c, () => { put(upper ? c.toUpperCase() : c); if (upper) { upper = false; draw(); } })))),
    h('div', {}, press(upper ? 'abc' : 'ABC', () => { upper = !upper; draw(); }, 'wide'), press('Space', () => put(' '), 'space'), press('Delete', () => put(null), 'wide'), press('Hide', () => input.blur(), 'wide')));
  keys = h('div.keys', { 'aria-label': 'Keyboard' }); draw(); document.body.append(keys); document.body.classList.add('typing');
}
function hideKeys() { keys?.remove(); keys = null; document.body.classList.remove('typing'); }

let audio;
export function wakeSound() { try { audio ??= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {} }
export function beep(kind) {
  if (!audio) return;
  const notes = { ok: [[880, 0, .09]], ask: [[587, 0, .1], [587, .16, .1]], bad: [[196, 0, .22], [165, .26, .32]] }[kind];
  for (const [f, at, len] of notes) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.type = kind === 'bad' ? 'square' : 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(kind === 'bad' ? .12 : .25, t); g.gain.exponentialRampToValueAtTime(.001, t + len);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + len);
  }
}
