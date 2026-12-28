// A Bluetooth scanner in keyboard mode "types" the barcode very fast. This collects the keys into one scan.
const PAUSE = 350; // ms of silence that ends a scan when the scanner sends no Enter
export function listen({ onScan, active }) {
  const trap = document.getElementById('trap');
  let buf = '', fast = 0, last = 0, timer;
  const finish = () => {
    clearTimeout(timer);
    const text = trap.value.length > buf.length ? trap.value : buf, quick = fast;
    buf = ''; trap.value = ''; fast = 0;
    if (text.trim().length >= 6 && quick >= 4) onScan(text);
  };
  document.addEventListener('keydown', e => {
    const el = e.target;
    if (el !== trap && el.matches?.('input, select, textarea')) return;
    if (!active()) return;
    const now = performance.now();
    if (now - last < 120) fast++;
    last = now;
    if (e.key === 'Enter' || e.key === 'Tab') { if (buf || trap.value) { e.preventDefault(); finish(); } return; }
    if (e.ctrlKey && e.key === ']') { buf += '\x1d'; e.preventDefault(); }
    else if (e.metaKey || e.ctrlKey) return;
    else if (e.key.length === 1) { buf += e.key; if (el !== trap) e.preventDefault(); }
    clearTimeout(timer); timer = setTimeout(finish, PAUSE);
  });
  trap.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(finish, PAUSE); });
  const aim = () => { const a = document.activeElement; if (active() && (!a || a === document.body || a.tagName === 'BUTTON')) trap.focus({ preventScroll: true }); };
  document.addEventListener('pointerup', () => setTimeout(aim, 60));
  window.addEventListener('focus', aim);
  return aim;
}
