// Builds the monthly Excel file: four daily logs, four monthly counts, every entry, and the change history.
import { ANALYZERS } from './products.js';
import { us, stamp, monthName, daysIn, lotExp } from './util.js';

const loadExcel = () => window.ExcelJS ? Promise.resolve() : new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = 'vendor/exceljs.min.js'; s.onload = ok; s.onerror = () => no(new Error('The Excel part of the app did not load.'));
  document.head.append(s);
});

export function counts(entries, products, analyzer, month) {
  const live = entries.filter(e => e.analyzer === analyzer && !e.void);
  const names = [...new Set([...products.filter(p => p.analyzer === analyzer && p.active).map(p => p.name), ...live.map(e => e.name)])];
  const out = { names, lines: {} };
  for (const line of ['A', 'B']) {
    const grid = Array.from({ length: daysIn(month) }, () => Object.fromEntries(names.map(n => [n, 0])));
    for (const e of live) if (e.line === line) grid[+e.day.slice(8) - 1][e.name]++;
    out.lines[line] = { grid, total: Object.fromEntries(names.map(n => [n, grid.reduce((t, d) => t + d[n], 0)])) };
  }
  return out;
}

const HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDE7EA' } };
const edge = { style: 'thin', color: { argb: 'FFB8C6CA' } };
function dress(row) { row.eachCell({ includeEmpty: true }, c => { c.font = { name: 'Arial', size: 10, bold: true }; c.fill = HEAD; c.border = { bottom: edge }; }); }

export async function monthFile({ month, entries, audit, products, by }) {
  await loadExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Reagent log';
  const sheet = (name, widths, landscape = false) => {
    const w = wb.addWorksheet(name, { pageSetup: { orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    widths.forEach((x, i) => { w.getColumn(i + 1).width = x; w.getColumn(i + 1).font = { name: 'Arial', size: 10 }; });
    return w;
  };
  const title = (w, t) => { const r = w.addRow([t]); r.font = { name: 'Arial', size: 14, bold: true }; };
  const live = entries.filter(e => !e.void);
  const made = `Made ${stamp(Date.now())} by ${by}`;

  for (const a of ANALYZERS) {
    const w = sheet(`${a} daily reagent log`, [13, 20, 26, 9, 20, 26, 9]);
    title(w, `${a} Daily Reagent Log, ${monthName(month)}`);
    dress(w.addRow(['Date', 'Line A', 'Lot & EXP', 'Tech IN', 'Line B', 'Lot & EXP', 'Tech IN']));
    w.views = [{ state: 'frozen', ySplit: 2 }];
    w.pageSetup.printTitlesRow = '1:2';
    for (let d = 1; d <= daysIn(month); d++) {
      const day = `${month}-${String(d).padStart(2, '0')}`;
      const of = l => live.filter(e => e.analyzer === a && e.day === day && e.line === l);
      const A = of('A'), B = of('B');
      for (let i = 0; i < Math.max(1, A.length, B.length); i++) {
        const cell = e => e ? [e.name, lotExp(e), e.initials] : ['', '', ''];
        const r = w.addRow([i ? '' : us(day), ...cell(A[i]), ...cell(B[i])]);
        if (!i) r.eachCell({ includeEmpty: true }, c => { c.border = { top: edge }; });
      }
    }
  }
  for (const a of ANALYZERS) {
    const c = counts(entries, products, a, month);
    const w = sheet(`${a} monthly reagent count`, [14, ...c.names.map(n => Math.max(8, n.length + 2))], true);
    for (const line of ['A', 'B']) {
      title(w, `Line ${line}, ${a} monthly usage`);
      dress(w.addRow(['Date', ...c.names]));
      const first = w.rowCount + 1;
      c.lines[line].grid.forEach((d, i) => w.addRow([us(`${month}-${String(i + 1).padStart(2, '0')}`), ...c.names.map(n => d[n])]));
      const last = w.rowCount, tot = w.addRow(['Monthly count']);
      c.names.forEach((n, i) => { const L = w.getColumn(i + 2).letter; tot.getCell(i + 2).value = { formula: `SUM(${L}${first}:${L}${last})`, result: c.lines[line].total[n] }; });
      dress(tot);
      w.addRow([]);
    }
  }
  const e = sheet('All entries', [17, 7, 10, 6, 18, 16, 12, 12, 17, 12, 34], true);
  title(e, `All entries, ${monthName(month)}. ${made}`);
  dress(e.addRow(['Date and time', 'Tech', 'Analyzer', 'Line', 'Reagent', 'Lot', 'Expiration', 'Entered by', 'Status', 'Entry no.', 'Reason']));
  for (const x of entries) e.addRow([stamp(x.ts), x.initials, x.analyzer, x.line, x.name, x.lot, us(x.exp), x.source === 'scan' ? 'Scan' : 'Hand', x.void ? `Removed by ${x.void.by}` : x.correctedBy ? `Corrected by ${x.correctedBy}` : 'Logged', x.id, x.void?.reason ?? (x.replaces ? `Replaces entry ${x.replaces}` : '')]);
  e.views = [{ state: 'frozen', ySplit: 2 }];
  const h = sheet('Change history', [17, 7, 26, 80], true);
  title(h, `Change history, ${monthName(month)}`);
  dress(h.addRow(['Date and time', 'Who', 'What', 'Detail']));
  for (const x of audit) h.addRow([stamp(x.ts), x.by, x.action, x.detail]);
  h.views = [{ state: 'frozen', ySplit: 2 }];
  const buf = await wb.xlsx.writeBuffer();
  return { file: new File([buf], `Reagent_Log_${month}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), rows: entries.length };
}
