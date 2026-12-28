// All data lives in this browser's own database (IndexedDB). Nothing is sent anywhere.
import { PRODUCTS } from './products.js';
let db;
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });

export async function open() {
  const req = indexedDB.open('reagent-log', 1);
  req.onupgradeneeded = () => {
    const d = req.result;
    d.createObjectStore('staff', { keyPath: 'id' });
    const products = d.createObjectStore('products', { keyPath: 'id' });
    d.createObjectStore('lots', { keyPath: 'key' });
    const e = d.createObjectStore('entries', { keyPath: 'id', autoIncrement: true });
    e.createIndex('day', 'day'); e.createIndex('month', 'month'); e.createIndex('raw', 'raw');
    const a = d.createObjectStore('audit', { keyPath: 'id', autoIncrement: true });
    a.createIndex('month', 'month');
    d.createObjectStore('months', { keyPath: 'month' });
    d.createObjectStore('meta', { keyPath: 'key' });
    for (const p of PRODUCTS) products.add({ ...p, id: `${p.analyzer}:${p.name}`, active: true });
  };
  db = await wrap(req);
  db.onversionchange = () => db.close();
  navigator.storage?.persist?.().catch(() => {});
}
export const all = s => wrap(db.transaction(s).objectStore(s).getAll());
export const get = (s, k) => wrap(db.transaction(s).objectStore(s).get(k));
export const by = (s, index, v) => wrap(db.transaction(s).objectStore(s).index(index).getAll(v));

// Everything that belongs together is saved in one step: all of it is kept, or none of it.
export function save(stores, work) {
  return new Promise((ok, no) => {
    const tx = db.transaction(stores, 'readwrite', { durability: 'strict' });
    let out;
    tx.oncomplete = () => ok(out);
    tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Not saved'));
    try { Promise.resolve(work(n => tx.objectStore(n), wrap)).then(v => { out = v; }, e => { try { tx.abort(); } catch {} no(e); }); }
    catch (e) { tx.abort(); no(e); }
  });
}
export const STORES = ['staff', 'products', 'lots', 'entries', 'audit', 'months', 'meta'];

const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
export async function hashPin(pin, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 310000 }, key, 256);
  return { salt, hash: b64(bits) };
}
export const pinMatches = async (pin, s) => !!s.pin && (await hashPin(pin, s.pin.salt)).hash === s.pin.hash;
