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
  if (!fromRemote) {
    docs = docs.map(d => ({ ...d, updatedAt: now }));
    // instellingen: per onderdeel bijhouden wanneer het is gewijzigd, zodat twee apparaten elkaars
    // instellingen (saldo, regels, categorieën) niet in hun geheel kunnen overschrijven
    const i = docs.findIndex(d => d.id === 'settings');
    if (i >= 0) docs[i] = stampSettings(await getDoc('settings'), docs[i], now);
  }
  await tx('docs', 'readwrite', s => { for (const d of docs) s.put(d); });
  if (!fromRemote && syncer) syncer.push(docs).catch(e => console.warn('sync', e));
  emit(fromRemote ? 'remote' : 'local');
}

async function getDoc(id) { const d = await db(); return new Promise(r => { const q = d.transaction('docs').objectStore('docs').get(id); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); }

const SKIP = ['id', 'updatedAt', 'fieldAt'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export function stampSettings(old, next, now) {
  const fieldAt = { ...(old?.fieldAt || next.fieldAt || {}) };
  const keys = new Set([...Object.keys(next), ...Object.keys(old || {})]);
  for (const k of keys) {
    if (SKIP.includes(k)) continue;
    if (!old || !same(old[k], next[k])) fieldAt[k] = now;
    else if (fieldAt[k] == null) fieldAt[k] = old.updatedAt || 0;
  }
  return { ...next, fieldAt };
}
// Twee versies van de instellingen samenvoegen: per onderdeel wint de laatst gewijzigde.
// Een leeg of standaard onderdeel overschrijft nooit iets dat wel is ingevuld, tenzij het bewust is gewist.
export function mergeSettings(local, remote) {
  if (!local) return remote;
  const out = { id: 'settings' }, fieldAt = {};
  const at = (d, k) => d.fieldAt?.[k] ?? d.updatedAt ?? 0;
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (SKIP.includes(k)) continue;
    const useRemote = !(k in local) || ((k in remote) && at(remote, k) > at(local, k));
    const src = useRemote ? remote : local;
    if (k in src) out[k] = src[k];
    fieldAt[k] = at(src, k);
  }
  out.fieldAt = fieldAt;
  out.updatedAt = Math.max(local.updatedAt || 0, remote.updatedAt || 0);
  return out;
}

// Wijzigingen van de partner: alleen overnemen als ze nieuwer zijn
export async function applyRemote(docs) {
  const current = await Promise.all(docs.map(x => getDoc(x.id)));
  const newer = [];
  let resend = null;
  docs.forEach((x, i) => {
    const cur = current[i];
    if (x.id === 'settings' && cur) {
      const m = joining ? mergeSettings({ ...cur, fieldAt: Object.fromEntries(Object.keys(cur).map(k => [k, 0])), updatedAt: 0 }, x) : mergeSettings(cur, x);
      if (!same({ ...m, updatedAt: 0 }, { ...cur, updatedAt: 0 })) newer.push(m);
      // had dit apparaat nieuwere onderdelen? dan de samengevoegde versie terugsturen
      if (Object.keys(m.fieldAt).some(k => (m.fieldAt[k] || 0) > ((x.fieldAt?.[k] ?? x.updatedAt) || 0))) resend = m;
      return;
    }
    if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) newer.push(x);
  });
  if (newer.length) await put(newer, { fromRemote: true });
  if (resend && syncer) { const d = { ...resend, updatedAt: Date.now() }; await tx('docs', 'readwrite', s => s.put(d)); syncer.push([d]).catch(e => console.warn('sync', e)); }
}

// Een apparaat dat net aansluit: de instellingen van het huishouden gaan voor,
// alleen wat daar ontbreekt houdt dit apparaat van zichzelf.
let joining = false;
export function setJoining(v) { joining = v; }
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
