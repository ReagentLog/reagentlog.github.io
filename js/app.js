import * as db from './db.js';
import { ANALYZERS } from './products.js';
import { parseBarcode } from './parse.js';
import { counts, monthFile } from './export.js';
import { listen } from './scanner.js';
import { h, dayOf, monthOf, us, time, stamp, monthName, longDay, daysUntil } from './util.js';
import { dialog, closeDialog, dialogOpen, fail, field, choice, beep, wakeSound } from './ui.js';

export const VERSION = '1.1.0';
const IDLE = 5 * 60e3, WARN_LAST = 30e3;   // sign out after 5 minutes without a tap or scan
const SOON = 30;                            // warn this many days before a lot expires
const TWICE = 10e3;                         // same barcode again within 10 seconds: ask first
const TRIES = 5, LOCK = 5 * 60e3;           // wrong PINs allowed, then how long the name is locked
const root = document.getElementById('app');

let me = null, lastTouch = 0, tab = 'scan', analyzer = 'c702', line = 'A';
let notice = null, lastEntry = null, lastScan = null;
let day = dayOf(), month = monthOf(), find = { month: monthOf(), analyzer: '', line: '', tech: '', text: '' }, adminTab = 'staff';
const admin = () => me?.role === 'admin';
const other = l => l === 'A' ? 'B' : 'A';
const lotKey = (name, lot) => `${name.toUpperCase()}|${lot.toUpperCase()}`;
const audit = (st, action, detail, by = me?.initials ?? '') => st('audit').add({ ts: Date.now(), month: monthOf(), by, action, detail });
const log = (action, detail, by) => db.save(['audit'], st => { audit(st, action, detail, by); });
const okPin = p => /^\d{4,6}$/.test(p) && !/^(\d)\1+$/.test(p) && !'0123456789876543210'.includes(p);
const PIN_RULE = 'Use 4 to 6 digits. Avoid easy ones like 1234 or 1111.';

/* ---------- Signing in and out ---------- */
function signIn(s) { me = s; lastTouch = Date.now(); tab = 'scan'; day = dayOf(); month = find.month = monthOf(); notice = null; lastEntry = lastScan = null; wakeSound(); render(); }
function signOut(why = '') { closeDialog(); me = null; notice = null; lastEntry = lastScan = null; loginNote = why; render(); if (waitingUpdate) waitingUpdate.postMessage('update'); }
function idleCheck() {
  const left = IDLE - (Date.now() - lastTouch), bar = document.getElementById('idle');
  if (!me) { bar.hidden = true; return true; }
  if (left <= 0) { bar.hidden = true; signOut('Signed out after 5 minutes without a scan or tap.'); return true; }
  bar.hidden = left > WARN_LAST;
  if (!bar.hidden) bar.textContent = `Signing out in ${Math.ceil(left / 1000)} seconds. Tap anywhere to stay.`;
  return false;
}
let loginNote = '', picked = null;

async function loginView() {
  const staff = (await db.all('staff')).filter(s => s.active).sort((a, b) => a.name.localeCompare(b.name));
  if (!staff.some(s => s.role === 'admin' && s.pin)) return setupView();
  if (picked && !staff.some(s => s.id === picked)) picked = null;
  const who = staff.find(s => s.id === picked);
  if (who) return pinView(who);
  return h('main.login', {}, h('h1', {}, 'Who is logging reagents?'),
    h('p.login-note', { role: 'status' }, loginNote || 'Tap your name, then enter your PIN.'),
    h('div.names', {}, staff.map(s => h('button', { onclick: () => { picked = s.id; loginNote = ''; wakeSound(); render(); } }, h('b', {}, s.initials), h('span', {}, s.name)))));
}
function pinView(who) {
  let pin = '', busy = false;
  const dots = h('div.dots', { 'aria-live': 'polite' }), msg = h('p.form-error', { role: 'alert' });
  const draw = () => { dots.replaceChildren(...Array.from({ length: Math.max(4, pin.length) }, (_, i) => h('i', { class: i < pin.length ? 'on' : '' }))); dots.setAttribute('aria-label', `${pin.length} digits entered`); };
  const add = d => { if (busy) return; msg.textContent = ''; if (d === null) pin = pin.slice(0, -1); else if (pin.length < 6) pin += d; draw(); };
  const go = async () => {
    if (busy) return; busy = true;
    try {
      const s = await db.get('staff', who.id);
      if (!s.pin) { msg.textContent = 'You have no PIN yet. Ask an admin to set one for you.'; return; }
      if (s.lockedUntil > Date.now()) { msg.textContent = `Too many wrong PINs. Try again in ${Math.ceil((s.lockedUntil - Date.now()) / 60e3)} min, or ask an admin to reset it.`; return; }
      if (await db.pinMatches(pin, s)) {
        s.tries = 0; s.lockedUntil = 0;
        await db.save(['staff', 'audit'], st => { st('staff').put(s); audit(st, 'Signed in', s.name, s.initials); });
        picked = null; signIn(s); if (s.mustChange) changePin(true);
        return;
      }
      s.tries = (s.tries || 0) + 1;
      const locked = s.tries >= TRIES;
      if (locked) { s.lockedUntil = Date.now() + LOCK; s.tries = 0; }
      await db.save(['staff', 'audit'], st => { st('staff').put(s); audit(st, 'Wrong PIN', locked ? `${s.name}, locked for 5 minutes` : s.name, s.initials); });
      msg.textContent = locked ? 'Too many wrong PINs. Locked for 5 minutes.' : 'That PIN is not right. Try again.';
    } finally { busy = false; pin = ''; if (msg.isConnected) draw(); }
  };
  draw();
  const pad = h('div.pad', {}, [...'123456789'].map(d => h('button', { onclick: () => add(d) }, d)),
    h('button', { onclick: () => add(null), 'aria-label': 'Delete last digit' }, 'Delete'), h('button', { onclick: () => add('0') }, '0'), h('button.main', { onclick: go }, 'Sign in'));
  pinKeys = e => { if (/^\d$/.test(e.key)) { add(e.key); e.preventDefault(); } else if (e.key === 'Backspace') add(null); else if (e.key === 'Enter') { e.preventDefault(); go(); } };
  return h('main.pin', {}, h('h1', {}, who.name), h('p', {}, 'Enter your PIN'), dots, msg, pad, h('button.plain', { onclick: () => { picked = null; render(); } }, 'Not you? Go back'));
}
let pinKeys = null;
document.addEventListener('keydown', e => { if (!me && picked && pinKeys && !matchMedia('(pointer: coarse)').matches) pinKeys(e); });

function pinFields() {
  const a = field('PIN', { type: 'password', maxLength: 6, 'data-first': '' }), b = field('PIN again', { type: 'password', maxLength: 6 });
  return { els: [a.el, b.el, h('p.hint', {}, PIN_RULE)], read: () => !okPin(a.input.value) ? fail(PIN_RULE) : a.input.value !== b.input.value ? fail('The two PINs are different.') : a.input.value };
}
function changePin(must = false) {
  const p = pinFields(), id = me.id;
  dialog({ title: must ? 'Choose your own PIN' : 'Change your PIN', body: [must && h('p', {}, 'You signed in with a temporary PIN.'), p.els], actions: [!must && { label: 'Cancel' }, { label: 'Save PIN', main: true, run: async () => {
    const v = p.read(); if (!v) return false;
    const pin = await db.hashPin(v), s = await db.get('staff', id);
    Object.assign(s, { pin, mustChange: false });
    await db.save(['staff', 'audit'], st => { st('staff').put(s); audit(st, 'Changed own PIN', s.name, s.initials); }); me = s;
  } }].filter(Boolean) });
}
function personFields(s = {}) {
  const name = field('Full name', { value: s.name ?? '', maxLength: 60, 'data-first': '' }), ini = field('Initials for the log', { value: s.initials ?? '', maxLength: 4 });
  const read = async () => {
    const n = name.input.value.trim(), i = ini.input.value.trim().toUpperCase();
    if (n.length < 2) return fail('Enter the full name.');
    if (!/^[A-Z]{2,4}$/.test(i)) return fail('Use 2 to 4 letters for the initials.');
    const taken = (await db.all('staff')).find(x => x.initials === i && x.id !== s.id);
    if (taken) return fail(`${i} already belongs to ${taken.name}. Add a letter so the log stays clear.`);
    return { name: n, initials: i };
  };
  return { els: [name.el, ini.el], read };
}
function setupView() {
  return h('main.login', {}, h('h1', {}, 'Set up this reagent log'), h('p', {}, 'The log is stored on this device only. Start by adding yourself as the first admin.'),
    h('div.row', {}, h('button.main', { onclick: () => {
      const f = personFields(), p = pinFields(); p.els[0].querySelector('input').removeAttribute('data-first');
      dialog({ title: 'Add the first admin', body: [f.els, p.els], actions: [{ label: 'Cancel' }, { label: 'Create log', main: true, run: async () => {
        const v = await f.read(); if (!v) return false; const pin = p.read(); if (!pin) return false;
        const s = { id: crypto.randomUUID(), ...v, role: 'admin', active: true, pin: await db.hashPin(pin) };
        await db.save(['staff', 'audit'], st => { st('staff').add(s); audit(st, 'Log created', `First admin: ${s.name}`, s.initials); });
        closeDialog(); signIn(s);
      } }] });
    } }, 'Start a new log')),
    h('p.hint', {}, 'Moving from another iPad? Create the admin first, then restore your backup under Admin.'));
}

/* ---------- Scanning ---------- */
const say = (tone, title, detail = '', extra = {}) => { notice = { tone, title, detail, ...extra }; beep({ ok: 'ok', warn: 'ask', bad: 'bad' }[tone]); if (me && tab === 'scan' && !dialogOpen()) render(); };
let queue = Promise.resolve();
const onScan = raw => { queue = queue.then(() => handleScan(raw)).catch(e => { console.error(e); say('bad', 'Not saved', 'Something went wrong. Scan it again.'); }); };

async function handleScan(raw) {
  if (idleCheck()) { loginNote = 'Sign in first, then scan again. That scan was not logged.'; beep('bad'); if (!picked) await render(); return; }
  lastTouch = Date.now();
  if (dialogOpen()) { beep('bad'); fail('That scan was not logged. Finish this first, then scan again.'); return; }
  if (tab !== 'scan') { tab = 'scan'; }
  const b = parseBarcode(raw);
  if (b.kind === 'unknown' || b.kind === 'unreadable') return say('bad', 'Barcode not read', 'Not logged. Try the square code on the box, or use "Add without scanning".');
  const found = (await db.all('products')).filter(p => p.active && p.codes.includes(b.code));
  if (!found.length) return newProduct(b);
  if (found.length === 1) return withDate(found[0], b);
  beep('ask'); await render();
  dialog({ title: 'Which instrument is it for?', tone: 'warn', body: [h('p', {}, 'This barcode is used on more than one instrument.'), h('div.picks', {}, found.map(p => h('button', { onclick: () => { closeDialog(); return withDate(p, b); } }, h('b', {}, p.analyzer), h('span', {}, p.name))))], actions: [{ label: 'Do not log it' }] });
}
async function withDate(p, b) {
  let exp = b.exp;
  if (!exp) exp = (await db.get('lots', lotKey(p.name, b.lot)))?.exp;
  if (!exp) { beep('ask'); return askDate(p, b); }
  return checkTwice(p, { lot: b.lot, exp, raw: b.raw, source: 'scan', serial: b.serial });
}
function askDate(p, b) {
  const d = field('Expiration date on the box', { type: 'date', min: '2020-01-01', max: '2045-12-31', 'data-first': '' });
  dialog({ title: `New ${p.name} lot ${b.lot}`, body: [h('p', {}, 'This barcode has no expiration date. Enter it once and the app will remember it for this lot.'), d.el], actions: [{ label: 'Cancel' }, { label: 'Save and log', main: true, run: async () => {
    if (!d.input.value || !d.input.validity.valid) return fail('Enter the date printed on the box.');
    closeDialog(); await checkTwice(p, { lot: b.lot, exp: d.input.value, raw: b.raw, source: 'scan', serial: b.serial, typedDate: true });
  } }] });
}
async function checkTwice(p, x) {
  const same = x.serial ? (await db.by('entries', 'raw', x.raw)).filter(e => !e.void).at(-1) : null;
  const soon = lastScan && lastScan.key === x.raw + line && Date.now() - lastScan.ts < TWICE;
  if (daysUntil(x.exp) >= 0 && (same || soon)) {
    beep('ask'); render();
    dialog({ title: same ? 'This exact container is already logged' : `Add another ${p.name}?`, tone: 'warn',
      body: h('p', {}, same ? `${p.name} ${x.lot} was logged ${stamp(same.ts)} by ${same.initials} on ${same.analyzer} Line ${same.line}.` : `You scanned the same barcode ${Math.max(1, Math.round((Date.now() - lastScan.ts) / 1000))} seconds ago.`),
      actions: [{ label: 'No, skip it' }, { label: same ? 'Log it again' : 'Yes, add another', main: true, run: () => { closeDialog(); return record(p, x); } }] });
    return;
  }
  return record(p, x);
}
async function record(p, x) {
  const left = daysUntil(x.exp);
  if (left < 0) {
    await log('Blocked expired lot', `${p.name} ${x.lot} exp ${us(x.exp)}, ${p.analyzer} Line ${line}`);
    return say('bad', `Expired: do not load ${p.name}`, `Lot ${x.lot} expired ${us(x.exp)}. Not logged.`);
  }
  const now = Date.now(), today = new Date(now);
  const e = { ts: now, day: dayOf(today), month: monthOf(today), analyzer: p.analyzer, line, name: p.name, productId: p.id, lot: x.lot, exp: x.exp, staffId: me.id, initials: me.initials, source: x.source, raw: x.raw ?? '' };
  const key = lotKey(p.name, x.lot);
  await db.save(['entries', 'lots', 'audit'], async (st, wrap) => {
    e.id = await wrap(st('entries').add(e));
    const old = await wrap(st('lots').get(key));
    st('lots').put({ key, name: p.name, lot: x.lot, exp: x.exp, typed: !!(x.typedDate || (x.source === 'hand' && old?.typed !== false)), lastUsed: now });
    if (!old) audit(st, 'New lot', `${p.name} ${x.lot} exp ${us(x.exp)}${x.typedDate || x.source === 'hand' ? ', typed by hand' : ', from barcode'}`);
  });
  lastEntry = e; lastScan = x.source === 'scan' ? { key: x.raw + line, ts: now } : null;
  say(left <= SOON ? 'warn' : 'ok', `${p.name} added to ${p.analyzer} Line ${line}`, `Lot ${x.lot}, exp ${us(x.exp)}${left <= SOON ? `. Expires ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}.` : ''}`, { undo: true, line });
}
async function undo() {
  const e = lastEntry; if (!e) return; lastEntry = lastScan = null;
  await voidEntry(e.id, 'Undo right after logging');
  say('ok', `${e.name} removed from ${e.analyzer} Line ${e.line}`, 'The removed entry stays in the history.', { line: e.line });
}
async function voidEntry(id, reason, replacement) {
  await db.save(['entries', 'audit'], async (st, wrap) => {
    const e = await wrap(st('entries').get(id));
    if (!e || e.void) throw new Error('That entry was already changed.');
    e.void = { ts: Date.now(), by: me.initials, reason }; st('entries').put(e);
    const label = `Entry ${id}: ${e.name} ${e.lot}, ${e.analyzer} Line ${e.line}, logged ${stamp(e.ts)} by ${e.initials}`;
    if (replacement) {
      const { id: _, void: __, ...copy } = e;
      const nid = await wrap(st('entries').add({ ...copy, ...replacement, replaces: id, correctedBy: me.initials }));
      audit(st, 'Corrected entry', `${label}. Moved to ${replacement.analyzer ?? e.analyzer} Line ${replacement.line ?? e.line} as entry ${nid}. Reason: ${reason}`);
    } else audit(st, 'Removed entry', `${label}. Reason: ${reason}`);
  });
}
function entryDialog(e) {
  const facts = h('dl', {}, [['Reagent', e.name], ['Lot', e.lot], ['Expiration', us(e.exp)], ['Loaded on', `${e.analyzer} Line ${e.line}`], ['Logged', `${stamp(e.ts)} by ${e.initials}`], e.correctedBy && ['Corrected by', e.correctedBy], e.void && ['Removed', `${stamp(e.void.ts)} by ${e.void.by}`], e.void && ['Reason', e.void.reason]].filter(Boolean).map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  if (e.void || (e.month !== monthOf() && !admin())) return dialog({ title: `Entry ${e.id}`, body: [facts, !e.void && h('p.hint', {}, 'This month is closed. An admin can correct it.')], actions: [{ label: 'Close', main: true }] });
  const what = choice('What is wrong?', [['', 'Choose one'], ['line', `It went on Line ${other(e.line)}`], ['twice', 'It was logged twice'], ['notused', 'It was not loaded'], ['lot', 'Wrong lot (remove it, then scan the right box)']], '');
  const note = field('Note (optional)', { maxLength: 120 });
  dialog({ title: `Entry ${e.id}`, body: [facts, what.el, note.el], actions: [{ label: 'Close' }, { label: 'Correct entry', main: true, run: async () => {
    const v = what.input.value; if (!v) return fail('Choose what is wrong.');
    const reason = what.input.selectedOptions[0].textContent + (note.input.value.trim() ? `. ${note.input.value.trim()}` : '');
    await voidEntry(e.id, reason, v === 'line' ? { line: other(e.line) } : null);
    if (lastEntry?.id === e.id) lastEntry = null;
    notice = null; render();
  } }] });
}
async function newProduct(b) {
  beep('bad');
  const products = (await db.all('products')).filter(p => p.active).sort((a, b) => a.name.localeCompare(b.name));
  const on = choice('Which instrument is it for?', [['', 'Choose one'], ...ANALYZERS.map(a => [a, a])], '');
  const pick = choice('Which reagent is it?', [], ''), name = field('Short name for the log', { maxLength: 24 });
  pick.el.hidden = name.el.hidden = true;
  on.input.addEventListener('change', () => {
    pick.input.replaceChildren(...[['', 'Choose one'], ['new', 'A reagent not on this list'], ...products.filter(p => p.analyzer === on.input.value).map(p => [p.id, p.name])].map(([v, t]) => h('option', { value: v }, t)));
    pick.el.hidden = !on.input.value; name.el.hidden = true;
  });
  pick.input.addEventListener('change', () => { name.el.hidden = pick.input.value !== 'new'; });
  await render();
  dialog({ title: 'New product number', tone: 'warn', body: [h('p', {}, `The app does not know this box yet. The barcode says lot ${b.lot}${b.exp ? `, exp ${us(b.exp)}` : ''}. Check that this matches the box.`), on.el, pick.el, name.el, h('p.hint', {}, `Product number ${b.code}. You only do this once per product.`)], actions: [{ label: 'Do not log it' }, { label: 'Save and log', main: true, run: async () => {
    let p; const a = on.input.value, v = pick.input.value;
    if (!a) return fail('Choose the instrument.');
    if (!v) return fail('Choose the reagent.');
    if (v === 'new') {
      const n = name.input.value.trim(); if (!n) return fail('Enter a short name.');
      if (products.some(m => m.analyzer === a && m.name.toUpperCase() === n.toUpperCase())) return fail(`${n} is already on the ${a} list. Choose it there.`);
      p = { id: `${a}:${n}`, analyzer: a, name: n, full: n, codes: [b.code], noBarcode: false, active: true, addedBy: me.initials };
    } else { p = products.find(m => m.id === v); p.codes.push(b.code); }
    await db.save(['products', 'audit'], st => { st('products').put(p); audit(st, 'Product number added', `${b.code} is ${p.analyzer} ${p.name}`); });
    closeDialog(); await withDate(p, b);
  } }] });
}
async function byHand() {
  const products = (await db.all('products')).filter(p => p.active).sort((a, b) => a.name.localeCompare(b.name) || ANALYZERS.indexOf(a.analyzer) - ANALYZERS.indexOf(b.analyzer));
  const lots = (await db.all('lots')).filter(l => !l.retired && daysUntil(l.exp) >= 0);
  const plain = products.filter(p => p.noBarcode), box = h('div.hand');
  const back = () => h('button.link', { onclick: start }, 'Choose another reagent');
  const start = () => box.replaceChildren(h('div.picks', {}, [...new Set(plain.map(p => p.name))].map(n => h('button', { onclick: () => pickInstrument(plain.filter(p => p.name === n)) }, n))),
    h('label.field', {}, h('span', {}, 'Damaged label? Choose any reagent'), h('select', { onchange: e => e.target.value && pickLot(products.find(p => p.id === e.target.value)) }, h('option', { value: '' }, 'Choose one'), ANALYZERS.map(a => h('optgroup', { label: a }, products.filter(p => p.analyzer === a && !p.noBarcode).map(p => h('option', { value: p.id }, `${p.name} (${a})`)))))));
  const pickInstrument = list => list.length === 1 ? pickLot(list[0]) : box.replaceChildren(h('h3', {}, `Which instrument is the ${list[0].name} for?`), h('div.picks', {}, list.map(p => h('button', { onclick: () => pickLot(p) }, p.analyzer))), back());
  const use = (p, lot, exp) => { closeDialog(); return record(p, { lot, exp, source: 'hand' }); };
  const pickLot = p => {
    const mine = lots.filter(l => l.name.toUpperCase() === p.name.toUpperCase()).sort((a, b) => a.exp.localeCompare(b.exp));
    const lot = field('Lot number', { maxLength: 15 }), exp = field('Expiration date', { type: 'date', min: '2020-01-01', max: '2045-12-31' });
    box.replaceChildren(h('h3', {}, `${p.name} on ${p.analyzer}`), mine.length ? h('div.picks', {}, mine.map(l => h('button', { onclick: () => use(p, l.lot, l.exp) }, h('b', {}, l.lot), h('span', {}, `exp ${us(l.exp)}`)))) : h('p', {}, 'No lots saved yet. Add the one on the box.'),
      h('details', { open: !mine.length }, h('summary', {}, 'New lot'), lot.el, exp.el, h('button.main', { onclick: async () => {
        const v = lot.input.value.trim().toUpperCase();
        if (!/^[A-Z0-9-]{4,15}$/.test(v)) return fail('Type the lot number: letters and digits only.');
        if (!exp.input.value || !exp.input.validity.valid) return fail('Enter the expiration date.');
        const old = await db.get('lots', lotKey(p.name, v));
        if (old && old.exp !== exp.input.value) return fail(`Lot ${v} is already saved with exp ${us(old.exp)}. Check the box, or ask an admin to fix the saved date.`);
        await use(p, v, exp.input.value);
      } }, 'Save lot and log it')), back());
  };
  start();
  dialog({ title: `Add to Line ${line}`, body: box, actions: [{ label: 'Cancel' }] });
}

/* ---------- Screens ---------- */
const picker = (value, set) => h('div.analyzers', { role: 'group', 'aria-label': 'Analyzer' }, ANALYZERS.map(a => h('button', { 'aria-pressed': String(a === value), onclick: () => { set(a); render(); } }, a)));
const row = (e, where) => h('li', {}, h('button', { class: where ? 'where' : '', onclick: () => entryDialog(e) }, where && h('u', {}, e.analyzer), h('b', {}, e.name), h('span', {}, e.lot), h('span', {}, `exp ${us(e.exp)}`), h('i', {}, e.initials)));

async function scanView() {
  const today = (await db.by('entries', 'day', dayOf())).filter(e => !e.void).reverse();
  const n = notice ?? { tone: 'idle', title: 'Ready to scan', detail: `Scans go to Line ${line}. Tap the other line to switch.` };
  const lane = l => { const list = today.filter(e => e.line === l), on = l === line; return h(`section.lane.lane-${l}`, { class: on ? 'on' : '' },
    h('button.lane-head', { 'aria-pressed': String(on), onclick: () => { line = l; notice = null; render(); } }, h('strong', {}, `Line ${l}`), h('span', {}, on ? 'Scans go here' : 'Tap to scan here'), h('em', {}, `${list.length} today`)),
    list.length ? h('ol', {}, list.map(e => row(e, true))) : h('p.empty', {}, 'Nothing logged yet today.')); };
  return [await banners(),
    h('div.notice', { class: `${n.tone} to-${n.line ?? 'A'}`, role: 'status' }, h('div', {}, h('strong', {}, n.title), h('span', {}, n.detail)), n.undo && lastEntry && h('button', { onclick: undo }, 'Undo')),
    h('div.hand-add', {}, h('p', {}, 'Choose the line, then scan. The barcode picks the instrument.'), h('button.plain', { onclick: byHand }, 'Add without scanning')),
    h('div.lanes', {}, lane('A'), lane('B'))];
}
async function banners() {
  if (!admin()) return null;
  const due = (await monthList()).filter(m => m.month < monthOf() && !m.filed), out = [];
  if (due.length) out.push(h('p.banner', {}, `${monthName(due[0].month)} is finished and not filed yet.`, h('button.link', { onclick: () => { tab = 'admin'; adminTab = 'months'; render(); } }, 'Make the monthly file')));
  const last = (await db.get('meta', 'backup'))?.ts ?? (await db.get('meta', 'started'))?.ts;
  if (last && Date.now() - last > 7 * 864e5) out.push(h('p.banner', {}, 'No backup in the last 7 days. This log exists only on this device.', h('button.link', { onclick: () => { tab = 'admin'; adminTab = 'backup'; render(); } }, 'Make a backup')));
  return out;
}
async function dayView() {
  const list = (await db.by('entries', 'day', day)).filter(e => e.analyzer === analyzer && !e.void);
  const move = n => { const d = new Date(day + 'T12:00'); d.setDate(d.getDate() + n); day = dayOf(d); render(); };
  const table = l => { const x = list.filter(e => e.line === l); return h(`section.lane.lane-${l}`, {}, h('h2', {}, `Line ${l}`, h('em', {}, `${x.length} logged`)), x.length ? h('ol', {}, x.map(e => row(e))) : h('p.empty', {}, 'Nothing logged.')); };
  return [h('div.scan-top', {}, picker(analyzer, a => { analyzer = a; }), h('div.dates', {}, h('button.plain', { onclick: () => move(-1), 'aria-label': 'Day before' }, 'Back'), h('input', { type: 'date', value: day, max: dayOf(), 'aria-label': 'Day', onchange: e => { if (e.target.value) { day = e.target.value; render(); } } }), day < dayOf() && h('button.plain', { onclick: () => move(1), 'aria-label': 'Next day' }, 'Next'))),
    h('h1', {}, `${analyzer} on ${longDay(day)}`), h('div.lanes', {}, table('A'), table('B'))];
}
async function monthList() {
  const m = new Map([[monthOf(), 0]]);
  for (const e of await db.all('entries')) m.set(e.month, (m.get(e.month) ?? 0) + 1);
  const filed = Object.fromEntries((await db.all('months')).map(x => [x.month, x]));
  return [...m].sort((a, b) => b[0].localeCompare(a[0])).map(([mo, rows]) => ({ month: mo, rows, filed: filed[mo] }));
}
const monthSelect = async (value, set, everything) => h('select', { 'aria-label': 'Month', onchange: e => { set(e.target.value); render(); } }, everything && h('option', { value: '', selected: !value }, 'All months'), (await monthList()).map(m => h('option', { value: m.month, selected: m.month === value }, monthName(m.month))));
async function monthView() {
  const [entries, products] = [await db.by('entries', 'month', month), await db.all('products')];
  const c = counts(entries, products, analyzer, month), A = c.lines.A, B = c.lines.B;
  const names = c.names.slice().sort((a, b) => (B.total[b] + A.total[b]) - (B.total[a] + A.total[a]) || a.localeCompare(b));
  return [h('div.scan-top', {}, picker(analyzer, a => { analyzer = a; }), await monthSelect(month, v => { month = v; })), h('h1', {}, `${analyzer} usage in ${monthName(month)}`),
    h('table.count', {}, h('thead', {}, h('tr', {}, ['Reagent', 'Line A', 'Line B', 'Total'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, names.map(n => { const a = A.total[n], b = B.total[n]; return h('tr', { class: a + b ? '' : 'zero' }, h('th', { scope: 'row' }, n), h('td', {}, a), h('td', {}, b), h('td', {}, h('b', {}, a + b))); }))),
    h('p.hint', {}, 'The monthly Excel file also has the count for each day.')];
}
async function historyView() {
  const list = find.month ? await db.by('entries', 'month', find.month) : await db.all('entries');
  const techs = [...new Set([...(await db.all('staff')).map(s => s.initials), ...list.map(e => e.initials)])].sort();
  const out = h('div'), sel = (k, label, opts) => h('select', { 'aria-label': label, onchange: e => { find[k] = e.target.value; draw(); } }, h('option', { value: '' }, label), opts.map(o => h('option', { value: o, selected: find[k] === o }, k === 'line' ? `Line ${o}` : o)));
  const text = field('Reagent or lot', { value: find.text, maxLength: 30, oninput: e => { find.text = e.target.value; draw(); } });
  const draw = () => {
    const q = find.text.trim().toUpperCase();
    const hit = list.filter(e => (!find.analyzer || e.analyzer === find.analyzer) && (!find.line || e.line === find.line) && (!find.tech || e.initials === find.tech) && (!q || e.name.toUpperCase().includes(q) || e.lot.toUpperCase().includes(q))).sort((a, b) => b.ts - a.ts || b.id - a.id);
    out.replaceChildren(h('p.hint', { role: 'status' }, `${hit.length} ${hit.length === 1 ? 'entry' : 'entries'}${hit.length > 300 ? ', showing the newest 300' : ''}`), h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, ['Date and time', 'Tech', 'Analyzer', 'Line', 'Reagent', 'Lot', 'Expiration', ''].map(t => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, hit.slice(0, 300).map(e => h('tr', { class: e.void ? 'void' : '' }, [stamp(e.ts), e.initials, e.analyzer, e.line, e.name, e.lot, us(e.exp)].map(v => h('td', {}, v)), h('td', {}, h('button.link', { onclick: () => entryDialog(e), 'aria-label': `Open entry ${e.id}` }, e.void ? 'Removed' : e.replaces ? 'Corrected' : 'Open'))))))));
  };
  draw();
  return [h('h1', {}, 'Who loaded what, and when'), h('div.filters', {}, await monthSelect(find.month, v => { find.month = v; }, true), sel('analyzer', 'All analyzers', ANALYZERS), sel('line', 'Both lines', ['A', 'B']), sel('tech', 'Everyone', techs), text.el), out];
}
async function lotsView() {
  const lots = (await db.all('lots')).filter(l => !l.retired).sort((a, b) => a.exp.localeCompare(b.exp));
  const soon = lots.filter(l => daysUntil(l.exp) <= SOON).length;
  return [h('h1', {}, 'Lots by expiration'), h('p', {}, lots.length ? `${soon} of ${lots.length} saved lots expire within ${SOON} days or already have.` : 'Lots appear here after their first scan.'),
    lots.length ? h('table', {}, h('thead', {}, h('tr', {}, ['Reagent', 'Lot', 'Expiration', 'Last loaded', ''].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, lots.map(l => { const d = daysUntil(l.exp); return h('tr', { class: d < 0 ? 'expired' : d <= SOON ? 'soon' : '' }, h('td', {}, l.name), h('td', {}, l.lot), h('td', {}, us(l.exp), d <= SOON && h('small', {}, d < 0 ? ' expired' : d === 0 ? ' today' : ` ${d} days`)), h('td', {}, l.lastUsed ? us(dayOf(new Date(l.lastUsed))) : 'Not yet'), h('td', {}, h('button.link', { onclick: () => lotDialog(l) }, 'Open'))); }))) : null];
}
function lotDialog(l) {
  const d = field('Expiration date', { type: 'date', value: l.exp, min: '2020-01-01', max: '2045-12-31' });
  const fix = admin() && l.typed;
  dialog({ title: `${l.name} lot ${l.lot}`, body: [fix ? [d.el, h('p.hint', {}, 'Fixing the date changes future entries. Entries already logged keep the date they were logged with.')] : h('p', {}, `Expires ${us(l.exp)}, ${l.typed ? 'typed by hand' : 'read from the barcode'}.`)], actions: [{ label: 'Close' }, { label: 'Used up, hide it', run: async () => {
    await db.save(['lots', 'audit'], st => { st('lots').put({ ...l, retired: true }); audit(st, 'Lot hidden', `${l.name} ${l.lot}`); }); render(); } },
    fix && { label: 'Save date', main: true, run: async () => { if (!d.input.value || !d.input.validity.valid) return fail('Enter a date.');
      if (d.input.value !== l.exp) await db.save(['lots', 'audit'], st => { st('lots').put({ ...l, exp: d.input.value }); audit(st, 'Expiration fixed', `${l.name} ${l.lot}: ${us(l.exp)} changed to ${us(d.input.value)}`); }); render(); } }].filter(Boolean) });
}

/* ---------- Admin ---------- */
async function adminView() {
  const tabs = { staff: 'Staff', products: 'Products', months: 'Monthly files', backup: 'Backup', changes: 'Change history' };
  return [h('div.subtabs', { role: 'group', 'aria-label': 'Admin sections' }, Object.entries(tabs).map(([k, t]) => h('button', { 'aria-pressed': String(k === adminTab), onclick: () => { adminTab = k; render(); } }, t))), await { staff: staffAdmin, products: productAdmin, months: monthAdmin, backup: backupAdmin, changes: changeAdmin }[adminTab]()];
}
async function staffAdmin() {
  const staff = (await db.all('staff')).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  const lastAdmin = s => s.role === 'admin' && s.active && staff.filter(x => x.role === 'admin' && x.active && x.pin).length <= 1;
  const edit = s => {
    const f = personFields(s ?? {}), role = choice('Role', [['tech', 'Tech: scan and view'], ['admin', 'Admin: also manage staff, files and closed months']], s?.role ?? 'tech');
    const pin = field(s ? 'New temporary PIN (leave empty to keep)' : 'Temporary PIN', { type: 'text', maxLength: 6 });
    dialog({ title: s ? s.name : 'Add a person', body: [f.els, role.el, pin.el, h('p.hint', {}, 'They choose their own PIN the first time they sign in with this one.')], actions: [{ label: 'Cancel' },
      s && { label: s.active ? 'Deactivate' : 'Reactivate', run: async () => { if (s.active && lastAdmin(s)) return fail('This is the only admin. Make someone else an admin first.'); if (s.active && s.id === me.id) return fail('Ask another admin to deactivate you.');
        await db.save(['staff', 'audit'], st => { st('staff').put({ ...s, active: !s.active }); audit(st, s.active ? 'Deactivated person' : 'Reactivated person', `${s.name} (${s.initials})`); }); render(); } },
      { label: s ? 'Save changes' : 'Add person', main: true, run: async () => {
        const v = await f.read(); if (!v) return false; const t = pin.input.value;
        if ((!s || t) && !okPin(t)) return fail(PIN_RULE);
        if (s && role.input.value !== 'admin' && lastAdmin(s)) return fail('This is the only admin. Make someone else an admin first.');
        const n = { id: crypto.randomUUID(), active: true, ...s, ...v, role: role.input.value };
        if (t) Object.assign(n, { pin: await db.hashPin(t), mustChange: true, tries: 0, lockedUntil: 0 });
        await db.save(['staff', 'audit'], st => { st('staff').put(n); audit(st, s ? 'Changed person' : 'Added person', `${n.name} (${n.initials}), ${n.role}${s && t ? ', PIN reset' : ''}${s && s.initials !== n.initials ? `, was ${s.initials}` : ''}`); });
        if (n.id === me.id) me = n; render();
      } }].filter(Boolean) });
  };
  return [h('div.head', {}, h('h1', {}, 'Staff'), h('button.main', { onclick: () => edit() }, 'Add a person')), h('table', {}, h('thead', {}, h('tr', {}, ['Initials', 'Name', 'Role', 'Status', ''].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, staff.map(s => h('tr', { class: s.active ? '' : 'void' }, h('td', {}, h('b', {}, s.initials)), h('td', {}, s.name), h('td', {}, s.role === 'admin' ? 'Admin' : 'Tech'), h('td', {}, !s.active ? 'Inactive' : !s.pin ? 'Needs a PIN' : s.lockedUntil > Date.now() ? 'Locked' : s.mustChange ? 'Temporary PIN' : 'Active'), h('td', {}, h('button.link', { onclick: () => edit(s), 'aria-label': `Edit ${s.name}` }, 'Edit'))))))];
}
async function productAdmin() {
  const products = await db.all('products');
  const list = products.filter(p => p.analyzer === analyzer).sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
  const edit = p => { const no = choice('Has a barcode?', [['yes', 'Yes, it is scanned'], ['no', 'No, show it under "Add without scanning"']], p?.noBarcode ? 'no' : 'yes'); const name = field('Short name for the log', { maxLength: 24 });
    dialog({ title: p ? `${p.analyzer} ${p.name}` : `Add a ${analyzer} product without a barcode`, body: p ? [h('p', {}, `${p.full}. ${p.codes.length ? `Product numbers: ${p.codes.join(', ')}` : 'No product number saved.'}`), no.el] : [name.el, h('p.hint', {}, 'Products with a barcode are added by scanning them.')], actions: [{ label: 'Cancel' },
      p && { label: p.active ? 'Hide product' : 'Show product', run: async () => { await db.save(['products', 'audit'], st => { st('products').put({ ...p, active: !p.active }); audit(st, p.active ? 'Hid product' : 'Showed product', `${p.analyzer} ${p.name}`); }); render(); } },
      { label: p ? 'Save changes' : 'Add product', main: true, run: async () => { const n = name.input.value.trim(); if (!p && !n) return fail('Enter a short name.'); if (!p && products.some(x => x.analyzer === analyzer && x.name.toUpperCase() === n.toUpperCase())) return fail(`${n} is already on the list.`);
        const v = p ? { ...p, noBarcode: no.input.value === 'no' } : { id: `${analyzer}:${n}`, analyzer, name: n, full: n, codes: [], noBarcode: true, active: true, addedBy: me.initials };
        await db.save(['products', 'audit'], st => { st('products').put(v); audit(st, p ? 'Changed product' : 'Added product', `${v.analyzer} ${v.name}, ${v.noBarcode ? 'no barcode' : 'scanned'}`); }); render(); } }].filter(Boolean) }); };
  return [h('div.head', {}, h('h1', {}, 'Products'), h('button.main', { onclick: () => edit() }, 'Add without barcode')), picker(analyzer, a => { analyzer = a; }), h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Assay', 'Product number', ''].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, list.map(p => h('tr', { class: p.active ? '' : 'void' }, h('td', {}, h('b', {}, p.name)), h('td', {}, p.full), h('td', {}, p.codes.join(', ') || 'No barcode', p.addedBy && h('small', {}, ` added by ${p.addedBy}`)), h('td', {}, h('button.link', { onclick: () => edit(p), 'aria-label': `Edit ${p.name}` }, 'Edit'))))))];
}
async function monthAdmin() {
  const list = await monthList();
  return [h('h1', {}, 'Monthly files'), h('p', {}, 'A new month starts by itself on the 1st, and the old month closes. Make its Excel file and save it with your lab records. The old month stays searchable here.'),
    h('table', {}, h('thead', {}, h('tr', {}, ['Month', 'Entries', 'Status', ''].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, list.map(m => h('tr', {}, h('td', {}, monthName(m.month)), h('td', {}, m.rows), h('td', {}, m.month === monthOf() ? 'Open' : m.filed ? (m.filed.rows === m.rows ? `Filed ${us(dayOf(new Date(m.filed.ts)))} by ${m.filed.by}` : 'Changed since it was filed') : 'Closed, not filed yet'), h('td', {}, h('button', { class: m.month !== monthOf() && !m.filed ? 'main' : 'plain', onclick: ev => makeFile(m.month, ev.currentTarget) }, 'Make Excel file'))))))];
}
async function makeFile(m, button) {
  button.disabled = true; button.textContent = 'Making file';
  try {
    const { file, rows } = await monthFile({ month: m, entries: await db.by('entries', 'month', m), audit: await db.by('audit', 'month', m), products: await db.all('products'), by: me.initials });
    await render();
    const closed = m < monthOf();
    offer(file, `${monthName(m)} file is ready`, `${rows} entries. ${closed ? 'Save it, open it to check it, then mark the month as filed.' : 'This month is still open, so make the final file after it ends.'}`,
      closed && { label: 'Saved and checked: mark as filed', main: true, run: async () => { await db.save(['months', 'audit'], st => { st('months').put({ month: m, rows, ts: Date.now(), by: me.initials }); audit(st, 'Month filed', `${monthName(m)}, ${rows} entries`); }); render(); } });
  } catch (e) { console.error(e); await render(); dialog({ title: 'The file was not made', body: h('p', {}, e.message), actions: [{ label: 'Close', main: true }] }); }
}
function offer(file, title, text, extra) {
  dialog({ title, body: h('p', {}, text), actions: [{ label: 'Close' }, { label: 'Save or share file', main: !extra, run: async () => {
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') throw new Error('The file could not be shared. Try again.'); } }
    else { const url = URL.createObjectURL(file), a = h('a', { href: url, download: file.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60e3); }
    return false;
  } }, extra].filter(Boolean) });
}
async function backupAdmin() {
  const last = await db.get('meta', 'backup');
  const pick = (fn, label) => h('label.filebtn', {}, label, h('input', { type: 'file', accept: '.json,application/json', onchange: async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; let d; try { d = JSON.parse(await f.text()); } catch {} fn(d); } }));
  const bad = t => dialog({ title: 'That file cannot be used', body: h('p', {}, t), actions: [{ label: 'Close', main: true }] });
  const iso = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  return [h('h1', {}, 'Backup'), h('p', {}, last ? `Last backup: ${stamp(last.ts)}` : 'No backup yet.'), h('p', {}, 'This log exists only on this device. Save a backup somewhere else every week. It holds staff names and the full log, so keep it in an approved place. PINs are not included.'),
    h('div.row', {}, h('button.main', { onclick: async () => {
      const data = {}; for (const s of db.STORES) data[s] = await db.all(s);
      data.staff = data.staff.map(({ pin, tries, lockedUntil, mustChange, ...s }) => s);
      await db.save(['meta', 'audit'], st => { st('meta').put({ key: 'backup', ts: Date.now() }); audit(st, 'Backup made', `${data.entries.length} entries`); });
      await render(); offer(new File([JSON.stringify({ type: 'reagent-log-backup', version: 1, made: new Date().toISOString(), data })], `Reagent_Log_Backup_${dayOf()}.json`, { type: 'application/json' }), 'Backup is ready', `${data.entries.length} entries and ${data.staff.length} people.`);
    } }, 'Make a backup')),
    h('h2', {}, 'Bring data in'), h('div.row', {},
      pick(async d => {
        if (d?.type !== 'reagent-log-backup' || !db.STORES.every(s => Array.isArray(d.data?.[s]))) return bad('Choose a file named Reagent_Log_Backup.');
        const now = (await db.all('entries')).length;
        dialog({ title: 'Replace this log with the backup?', tone: 'warn', body: h('p', {}, `This device has ${now} entries. The backup from ${stamp(new Date(d.made))} has ${d.data.entries.length}. Everything on this device is replaced. People without a PIN here will need a new temporary one.`), actions: [{ label: 'Cancel', main: true }, { label: 'Replace this log', danger: true, run: async () => {
          const local = await db.all('staff'), mine = await db.get('staff', me.id);
          await db.save(db.STORES, st => {
            for (const s of db.STORES) { st(s).clear(); if (s !== 'staff') for (const r of d.data[s]) st(s).put(r); }
            const people = d.data.staff.map(s => { const l = local.find(x => x.id === s.id) ?? (s.initials === mine.initials ? mine : null); return l?.pin ? { ...s, pin: l.pin, mustChange: l.mustChange } : s; });
            const self = people.find(s => s.initials === mine.initials);
            if (self) Object.assign(self, { role: 'admin', active: true }); else people.push(mine);
            for (const s of people) st('staff').put(s);
            audit(st, 'Backup restored', `${d.data.entries.length} entries from ${d.made}, replacing ${now}`, mine.initials);
          });
          closeDialog(); signOut('Backup restored. Sign in again.');
        } }] });
      }, 'Restore a backup'),
      pick(async d => {
        const lots = d?.type === 'reagent-log-lots' && Array.isArray(d.lots) ? d.lots.filter(l => typeof l.name === 'string' && typeof l.lot === 'string' && iso(l.exp)) : [];
        if (!lots.length) return bad('Choose a lot list, such as starter-lots.json.');
        let added = 0;
        await db.save(['lots', 'audit'], async (st, wrap) => { for (const l of lots) { const key = lotKey(l.name, l.lot); if (await wrap(st('lots').get(key))) continue; st('lots').add({ key, name: l.name, lot: l.lot, exp: l.exp, typed: true }); added++; } audit(st, 'Lot list imported', `${added} lots added`); });
        await render(); dialog({ title: `${added} lots added`, body: h('p', {}, 'Check the dates under Lots against the boxes.'), actions: [{ label: 'Done', main: true }] });
      }, 'Import a lot list'))];
}
async function changeAdmin() {
  const list = (await db.by('audit', 'month', month)).reverse();
  return [h('div.head', {}, h('h1', {}, 'Change history'), await monthSelect(month, v => { month = v; })), h('p.hint', {}, `${list.length} records${list.length > 300 ? ', showing the newest 300. The monthly file has them all.' : ''}`), h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Who', 'What', 'Detail'].map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, list.slice(0, 300).map(a => h('tr', {}, [stamp(a.ts), a.by, a.action, a.detail].map(v => h('td', {}, v))))))];
}

/* ---------- Frame ---------- */
const TABS = { scan: ['Scan', scanView], day: ['Daily log', dayView], month: ['Monthly count', monthView], history: ['History', historyView], lots: ['Lots', lotsView], admin: ['Admin', adminView] };
let turn = 0;
async function render() {
  const t = ++turn; let view;
  if (!me) view = [await loginView()];
  else {
    const body = await TABS[tab][1]();
    view = [h('header.top', {}, h('nav', { 'aria-label': 'Screens' }, Object.entries(TABS).filter(([k]) => k !== 'admin' || admin()).map(([k, [label]]) => h('button', { 'aria-current': k === tab ? 'page' : null, onclick: () => { tab = k; notice = null; render(); } }, label))),
      h('button.who', { onclick: () => changePin(), 'aria-label': `Signed in as ${me.name}. Change PIN` }, h('b', {}, me.initials), h('span', {}, me.name)), h('button.done', { onclick: () => signOut() }, 'Done')), h('main', { class: tab }, body)];
  }
  if (t !== turn) return;
  const y = scrollY; root.replaceChildren(...view.flat(9).filter(Boolean)); window.scrollTo(0, y); aim?.();
}
let aim, waitingUpdate = null;
async function start() {
  if (!window.isSecureContext || !crypto.subtle) { root.textContent = 'Open this app from its https address, not as a file.'; return; }
  await db.open();
  if (!await db.get('meta', 'started')) await db.save(['meta'], st => { st('meta').put({ key: 'started', ts: Date.now() }); });
  aim = listen({ onScan, active: () => me || !picked });
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { if (me && !idleCheck()) lastTouch = Date.now(); }, true);
  setInterval(idleCheck, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { idleCheck(); if (me && tab === 'scan' && !dialogOpen()) render(); } });
  await render();
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    const reg = await navigator.serviceWorker.register('sw.js');
    const ready = () => { if (reg.waiting && had) { waitingUpdate = reg.waiting; if (!me && !picked && !dialogOpen()) waitingUpdate.postMessage('update'); } };
    ready(); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', ready));
    let once = false; navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !once && !me) { once = true; location.reload(); } });
  }
}
start().catch(e => { console.error(e); root.textContent = 'The log could not open on this device. Close the app and open it again. Private browsing must be off.'; });
