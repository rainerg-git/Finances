import { applyCategories } from './categories.js';
// Lokale opslag (IndexedDB) met een aparte synchronisatielaag.
// Alle gegevens zijn "documenten": transacties (tx_...) en instellingen (settings).
// De synclaag krijgt elke lokale wijziging door en kan wijzigingen van de partner terugzetten.

const DB = 'financien', VER = 1;
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}

export const DEFAULT_SETTINGS = {
  id: 'settings', people: ['Ik', 'Partner'], budgets: { genieten: 10000 }, goals: [], rules: [], yearly: [], dismissed: [], pushAccount: '918',
};

const listeners = new Set();
let syncer = null;
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(src) { for (const f of listeners) f(src); }

export async function all() {
  const docs = await tx('docs', 'readonly', s => s.getAll());
  const settings = { ...DEFAULT_SETTINGS, ...(docs.find(d => d.id === 'settings') || {}) };
  applyCategories(settings);
  const txs = docs.filter(d => d.id.startsWith('tx_') || d.id.startsWith('ing_') || d.id.startsWith('m_'));
  // geplande uitgaven (vooruit ingevoerd), los van de bankboekingen
  const plans = docs.filter(d => d.id.startsWith('plan_') && !d.deleted);
  // zelf aangepaste weekverwachtingen per categorie
  const ovr = docs.filter(d => d.id.startsWith('ovr_') && !d.deleted);
  return { settings, txs, plans, ovr };
}

// Lokaal opslaan en doorgeven aan de synclaag
export async function put(docs, { fromRemote = false } = {}) {
  if (!Array.isArray(docs)) docs = [docs];
  const now = Date.now();
  if (!fromRemote) docs = docs.map(d => ({ ...d, updatedAt: now }));
  await tx('docs', 'readwrite', s => { for (const d of docs) s.put(d); });
  if (!fromRemote && syncer) syncer.push(docs).catch(e => console.warn('sync', e));
  emit(fromRemote ? 'remote' : 'local');
}

// Wijzigingen van de partner: alleen overnemen als ze nieuwer zijn
export async function applyRemote(docs) {
  const d = await db();
  const current = await Promise.all(docs.map(x => new Promise(r => { const q = d.transaction('docs').objectStore('docs').get(x.id); q.onsuccess = () => r(q.result); })));
  const newer = docs.filter((x, i) => !current[i] || (x.updatedAt || 0) > (current[i].updatedAt || 0));
  if (newer.length) await put(newer, { fromRemote: true });
}

export async function meta(key, value) {
  if (value === undefined) return tx('meta', 'readonly', s => s.get(key));
  return tx('meta', 'readwrite', s => s.put(value, key));
}

export async function wipe() { await tx('docs', 'readwrite', s => s.clear()); emit('local'); }

// Synclaag: object met start(applyRemote, allDocs) en push(docs)
export async function setSyncer(s) {
  syncer = s;
  if (s) {
    const { settings, txs, plans, ovr } = await all();
    await s.start(applyRemote, [settings, ...txs, ...plans, ...ovr]);
  }
}

// Back-up: één JSON-bestand met alles
export async function backup() {
  const { settings, txs, plans, ovr } = await all();
  return { app: 'financien', version: 1, made: new Date().toISOString(), settings, txs, plans, ovr };
}
export async function restore(data) {
  if (data?.app !== 'financien') throw new Error('Dit is geen back-up van deze app.');
  await put([data.settings, ...data.txs, ...(data.plans || []), ...(data.ovr || [])]);
}
