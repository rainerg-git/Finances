// Live samen gebruiken via Firebase (Firestore), met versleuteling op het apparaat.
// Firebase ziet alleen onleesbare gegevens. Deze laag wordt alleen geladen als
// firebase-config.js is ingevuld.
import { FIREBASE_CONFIG } from './firebase-config.js';
import { deriveKey, newSalt, encrypt, decrypt, exportKey, importKey } from './crypto.js';
import { meta, setJoining, put as putDocs, all as allDocs } from './store.js';

const V = '10.12.2';
const URL = `https://www.gstatic.com/firebasejs/${V}/`;
let fb = null;

export const configured = () => !!(FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey);

async function load() {
  if (fb) return fb;
  const [app, auth, fs] = await Promise.all([
    import(URL + 'firebase-app.js'), import(URL + 'firebase-auth.js'), import(URL + 'firebase-firestore.js'),
  ]);
  const a = app.initializeApp(FIREBASE_CONFIG);
  const db = fs.initializeFirestore(a, { localCache: fs.persistentLocalCache() });
  fb = { auth, fs, A: auth.getAuth(a), db };
  return fb;
}

export async function currentUser() {
  const { A, auth } = await load();
  await A.authStateReady?.();
  try { await auth.getRedirectResult(A); } catch {}
  return A.currentUser;
}

export async function signIn() {
  const { A, auth } = await load();
  const p = new auth.GoogleAuthProvider();
  try { return (await auth.signInWithPopup(A, p)).user; }
  catch (e) { if (/popup/.test(e.code || '')) return auth.signInWithRedirect(A, p); throw e; }
}

export async function signOut() { const { A, auth } = await load(); await auth.signOut(A); await meta('household', null); }

const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

// Nieuw huishouden: geeft de uitnodigingscode terug
export async function createHousehold(password) {
  const { A, fs, db } = await load();
  const hid = rid(), salt = newSalt();
  const key = await deriveKey(password, salt);
  await fs.setDoc(fs.doc(db, 'households', hid), { members: [A.currentUser.uid], salt, check: await encrypt(key, 'ok'), created: Date.now() });
  await meta('household', { hid, key: await exportKey(key) });
  return hid;
}

export async function joinHousehold(code, password) {
  const { A, fs, db } = await load();
  const hid = code.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const snap = await fs.getDoc(fs.doc(db, 'households', hid));
  if (!snap.exists()) throw new Error('Deze code bestaat niet.');
  const h = snap.data();
  const key = await deriveKey(password, h.salt);
  try { await decrypt(key, h.check); } catch { throw new Error('Het gezinswachtwoord klopt niet.'); }
  if (!h.members.includes(A.currentUser.uid)) await fs.updateDoc(fs.doc(db, 'households', hid), { members: fs.arrayUnion(A.currentUser.uid) });
  await meta('household', { hid, key: await exportKey(key) });
  return hid;
}

// Postvak voor ING-meldingen van Tasker: Tasker mag er alleen iets in zetten met de geheime sleutel,
// alleen leden van het huishouden kunnen het lezen. De app verwerkt en versleutelt het en haalt het weg.
export async function inboxInfo() {
  const h = await meta('household');
  if (!h) return null;
  const { A, fs, db } = await load();
  if (!A.currentUser) return null;
  const ref = fs.doc(db, 'households', h.hid);
  let inboxKey = (await fs.getDoc(ref)).data()?.inboxKey;
  if (!inboxKey) { inboxKey = rid() + rid(); await fs.updateDoc(ref, { inboxKey }); }
  return { hid: h.hid, inboxKey, projectId: FIREBASE_CONFIG.projectId, apiKey: FIREBASE_CONFIG.apiKey };
}

// De synclaag zelf (zie store.setSyncer)
export async function makeSyncer(onStatus = () => {}, onInbox = null) {
  const h = await meta('household');
  if (!h) return null;
  const { A, fs, db } = await load();
  if (!A.currentUser) return null;
  const key = await importKey(h.key);
  const col = fs.collection(db, 'households', h.hid, 'docs');
  let unsub = null, unsubInbox = null;
  const push = async docs => {
    const batch = fs.writeBatch(db);
    for (const d of docs) batch.set(fs.doc(col, d.id), { ...(await encrypt(key, d)), updatedAt: d.updatedAt || Date.now(), by: A.currentUser.uid });
    await batch.commit();
    await meta('lastPush', Math.max(...docs.map(d => d.updatedAt || 0), (await meta('lastPush')) || 0));
  };
  return {
    hid: h.hid,
    async start(applyRemote, localDocs) {
      const lastPush = (await meta('lastPush')) || 0;
      const fresh = !(await meta('lastSeen')) && !(await meta('settingsSynced'));
      setJoining(fresh);
      // nieuw aangesloten apparaat: eigen instellingen niet in één keer naar het huishouden sturen;
      // eerst die van het huishouden ophalen en samenvoegen
      const todo = localDocs.filter(d => (d.updatedAt || 0) > lastPush && !(fresh && d.id === 'settings'));
      for (let i = 0; i < todo.length; i += 400) await push(todo.slice(i, i + 400));
      const since = (await meta('lastSeen')) || 0;
      unsub = fs.onSnapshot(fs.query(col, fs.where('updatedAt', '>', since)), async snap => {
        const docs = [];
        let max = since;
        for (const ch of snap.docChanges()) {
          if (ch.type === 'removed') continue;
          const v = ch.doc.data();
          try { docs.push(await decrypt(key, v)); max = Math.max(max, v.updatedAt); } catch (e) { console.warn('ontsleutelen mislukt', e); }
        }
        if (docs.length) { await applyRemote(docs); await meta('lastSeen', max); }
        if (!snap.metadata.fromCache && !(await meta('settingsSynced'))) {
          await meta('settingsSynced', true); setJoining(false);
          // nieuw huishouden zonder instellingen in de gedeelde opslag: die van dit apparaat sturen
          if (!docs.some(d => d.id === 'settings')) { const { settings } = await allDocs(); await putDocs(settings); }
        }
        onStatus(snap.metadata.fromCache ? 'offline' : 'live');
      }, e => onStatus('fout: ' + e.message));
      if (onInbox) {
        try {
          const info = await inboxInfo();
          const box = fs.collection(db, 'households', h.hid, 'inbox', info.inboxKey, 'items');
          unsubInbox = fs.onSnapshot(box, async snap => {
            for (const ch of snap.docChanges()) {
              if (ch.type !== 'added') continue;
              try { await onInbox({ id: ch.doc.id, ...ch.doc.data() }); await fs.deleteDoc(ch.doc.ref); } catch (e) { console.warn('melding', e); }
            }
          }, e => console.warn('postvak', e.message));
        } catch (e) { console.warn('postvak niet gestart', e); }
      }
    },
    push,
    stop() { unsub && unsub(); unsubInbox && unsubInbox(); },
  };
}
