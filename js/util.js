const p2 = n => String(n).padStart(2, '0');
export const dayOf = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const monthOf = d => dayOf(d).slice(0, 7);
export const us = iso => iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : '';
export const time = ts => { const d = new Date(ts); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const stamp = ts => `${us(dayOf(new Date(ts)))} ${time(ts)}`;
export const monthName = m => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
export const longDay = day => new Date(day + 'T12:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
export const daysIn = m => new Date(+m.slice(0, 4), +m.slice(5), 0).getDate();
export const daysUntil = iso => Math.round((new Date(iso + 'T12:00') - new Date(dayOf() + 'T12:00')) / 864e5);
export const lotExp = e => `${e.lot} exp ${us(e.exp)}`;

export function h(tag, props = {}, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (name === 'button') el.type = 'button';
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && k !== 'list' && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter(x => x != null && x !== false).map(x => x instanceof Node ? x : String(x)));
  return el;
}
