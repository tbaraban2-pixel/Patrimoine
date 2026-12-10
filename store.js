// Accès aux données. Firebase si config.js est rempli, sinon stockage local (mode démo, un seul appareil).
import { firebaseConfig } from './config.js';

const FB = 'https://www.gstatic.com/firebasejs/13.3.0/';

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export async function createStore() {
  if (firebaseConfig && firebaseConfig.apiKey) return firebaseStore();
  return localStore();
}

async function firebaseStore() {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(FB + 'firebase-app.js'),
    import(FB + 'firebase-auth.js'),
    import(FB + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.initializeAuth(app, { persistence: [A.indexedDBLocalPersistence, A.browserLocalPersistence] });
  let db;
  try {
    db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({ tabManager: F.persistentSingleTabManager() }) });
  } catch {
    db = F.getFirestore(app);
  }
  const clean = (o) => JSON.parse(JSON.stringify(o)); // retire les undefined

  return {
    mode: 'firebase',
    onAuth: (cb) => A.onAuthStateChanged(auth, cb),
    signIn: (e, p) => A.signInWithEmailAndPassword(auth, e, p),
    signUp: (e, p) => A.createUserWithEmailAndPassword(auth, e, p),
    resetPassword: (e) => A.sendPasswordResetEmail(auth, e),
    signOut: () => A.signOut(auth),
    currentEmail: () => auth.currentUser?.email || '',
    subscribe({ items, prices, snapshots, meta, settings, error }) {
      const onErr = (e) => error && error(e);
      const u = [
        F.onSnapshot(F.collection(db, 'items'), (s) => items(s.docs.map((d) => ({ ...d.data(), id: d.id })), s.metadata.fromCache), onErr),
        F.onSnapshot(F.collection(db, 'prices'), (s) => {
          const o = {}; s.docs.forEach((d) => (o[d.id] = d.data())); prices(o);
        }, onErr),
        F.onSnapshot(F.query(F.collection(db, 'snapshots'), F.orderBy('date')), (s) => snapshots(s.docs.map((d) => d.data())), onErr),
        F.onSnapshot(F.doc(db, 'meta', 'status'), (s) => meta(s.exists() ? s.data() : {}), onErr),
        F.onSnapshot(F.doc(db, 'meta', 'settings'), (s) => settings(s.exists() ? s.data() : {}), onErr),
      ];
      return () => u.forEach((f) => f());
    },
    async saveItem(item) {
      const id = item.id || newId();
      const data = clean({ ...item, id, updatedAt: new Date().toISOString(), updatedBy: auth.currentUser?.email || '' });
      await F.setDoc(F.doc(db, 'items', id), data);
      return id;
    },
    deleteItem: (id) => F.deleteDoc(F.doc(db, 'items', id)),
    saveSnapshot: (snap) => F.setDoc(F.doc(db, 'snapshots', snap.date), clean(snap)),
    saveSettings: (o) => F.setDoc(F.doc(db, 'meta', 'settings'), clean(o), { merge: true }),
    async savePrices(map) {
      const b = F.writeBatch(db);
      for (const [k, v] of Object.entries(map)) b.set(F.doc(db, 'prices', k), clean(v), { merge: true });
      await b.commit();
    },
    async importAll(data) {
      const writes = [];
      for (const it of data.items || []) writes.push(['items', it.id || newId(), it]);
      for (const s of data.snapshots || []) writes.push(['snapshots', s.date, s]);
      for (let i = 0; i < writes.length; i += 400) {
        const b = F.writeBatch(db);
        for (const [c, id, d] of writes.slice(i, i + 400)) b.set(F.doc(db, c, id), clean({ ...d, ...(c === 'items' ? { id } : {}) }));
        await b.commit();
      }
    },
  };
}

function localStore() {
  const KEY = 'patrimoine-demo-v1';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let state = { items: [], prices: {}, snapshots: [], meta: {}, settings: {}, ...load() };
  const subs = new Set();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} subs.forEach((f) => f()); };
  return {
    mode: 'local',
    onAuth: (cb) => { setTimeout(() => cb({ email: 'démo' }), 0); return () => {}; },
    signIn: async () => {}, signUp: async () => {}, resetPassword: async () => {}, signOut: async () => {},
    currentEmail: () => 'mode démo',
    subscribe({ items, prices, snapshots, meta, settings }) {
      const push = () => {
        items(state.items.map((x) => ({ ...x })), false);
        prices({ ...state.prices });
        snapshots([...state.snapshots].sort((a, b) => a.date.localeCompare(b.date)));
        meta(state.meta); settings(state.settings || {});
      };
      subs.add(push); setTimeout(push, 0);
      return () => subs.delete(push);
    },
    async saveItem(item) {
      const id = item.id || newId();
      const data = JSON.parse(JSON.stringify({ ...item, id, updatedAt: new Date().toISOString() }));
      state.items = state.items.filter((x) => x.id !== id).concat(data); save(); return id;
    },
    async deleteItem(id) { state.items = state.items.filter((x) => x.id !== id); save(); },
    async saveSnapshot(snap) { state.snapshots = state.snapshots.filter((s) => s.date !== snap.date).concat(snap); save(); },
    async importAll(data) {
      for (const it of data.items || []) { const id = it.id || newId(); state.items = state.items.filter((x) => x.id !== id).concat({ ...it, id }); }
      for (const s of data.snapshots || []) state.snapshots = state.snapshots.filter((x) => x.date !== s.date).concat(s);
      save();
    },
    async saveSettings(o) { state.settings = { ...(state.settings || {}), ...o }; save(); },
    async savePrices(p) { state.prices = { ...state.prices, ...p }; save(); },
  };
}
