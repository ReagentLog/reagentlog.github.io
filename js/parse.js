// Turns a scanned reagent barcode into { kind, code, cat, lot, exp }.
// GS1 labels: (01) product, (10) lot, (17) expiration, (240) catalog no., (11) made on, (21) serial.
// Many scanners drop the invisible separator after the lot, so without it we
// try every reading of the label and keep the one that fits best.
const GS = '\x1d';
const FIXED = { '01': 14, '11': 6, '17': 6 };
const VARIABLE = { '10': 20, '21': 20, '240': 30 };

export function gs1Date(s) {
  const m = /^(\d\d)(\d\d)(\d\d)$/.exec(s);
  if (!m) return null;
  const y = 2000 + +m[1], mo = +m[2];
  if (mo < 1 || mo > 12) return null;
  const last = new Date(y, mo, 0).getDate();
  const d = +m[3] === 0 ? last : +m[3]; // GS1: day 00 means the last day of the month
  if (d > last) return null;
  return `${y}-${m[2]}-${String(d).padStart(2, '0')}`;
}

function* readings(s, seen = {}) {
  s = s.replace(/^\x1d+/, '');
  if (!s) { yield seen; return; }
  for (const [ai, len] of Object.entries(FIXED)) {
    if (!s.startsWith(ai) || ai in seen) continue;
    const v = s.slice(ai.length, ai.length + len);
    if (v.length !== len || !/^\d+$/.test(v)) continue;
    if (ai !== '01' && !gs1Date(v)) continue;
    yield* readings(s.slice(ai.length + len), { ...seen, [ai]: v });
  }
  for (const [ai, max] of Object.entries(VARIABLE)) {
    if (!s.startsWith(ai) || ai in seen) continue;
    const rest = s.slice(ai.length);
    const stop = rest.indexOf(GS);
    if (stop >= 0) {
      if (stop > 0 && stop <= max) yield* readings(rest.slice(stop), { ...seen, [ai]: rest.slice(0, stop) });
      continue;
    }
    for (let n = Math.min(max, rest.length); n > 0; n--)
      yield* readings(rest.slice(n), { ...seen, [ai]: rest.slice(0, n) });
  }
}

function score(r) {
  let p = -Object.keys(r).length;
  if (r['17']) p += 100;
  if (r['10']) p += 50;
  if (r['10']?.length === 8) p += 20;
  if (r['240']?.length === 11) p += 15;
  return p;
}

export function parseBarcode(input) {
  const raw = String(input ?? '').trim().replace(/^\\+|\\+$/g, '').replace(/^\](d2|C1|Q3)/, '').replace(/^\x1d+/, '').trim();
  const ise = /^(\d{6,10})_(\d{11})_(\w+)$/.exec(raw);
  if (ise) return { kind: 'ise', raw, code: ise[2], cat: ise[2], lot: ise[1], exp: null, serial: ise[3] };
  const text = raw.replace(/\((\d{2,3})\)/g, '$1');
  if (/^01\d{14}/.test(text)) {
    let best = null, top = -Infinity, tie = false;
    for (const r of readings(text)) {
      const p = score(r);
      if (p > top) { best = r; top = p; tie = false; }
      else if (p === top && (r['10'] !== best['10'] || r['17'] !== best['17'])) tie = true;
    }
    // A label that can be read two equally good ways is treated as unreadable, never guessed.
    if (best && !tie && best['10'])
      return { kind: 'gs1', raw, code: best['01'], cat: best['240'] ?? null, lot: best['10'], exp: best['17'] ? gs1Date(best['17']) : null };
    return { kind: 'unreadable', raw, code: text.slice(2, 16) };
  }
  return { kind: 'unknown', raw };
}
