(function (root) {
  'use strict';

  const FIREBASE_VERSION = '13.5.1';
  const SDK_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
  const COLLECTION_NAME = 'trades';
  const CONNECT_TIMEOUT_MS = 6000;
  const REST_POLL_INTERVAL_MS = 15000;

  const FIREBASE_CONFIG = {
    apiKey: 'AIzaSyCyxKCohkE21iPooTiP0JonwLwGU15IfGw',
    authDomain: 'option-data-629cf.firebaseapp.com',
    projectId: 'option-data-629cf',
    storageBucket: 'option-data-629cf.firebasestorage.app',
    messagingSenderId: '939272695616',
    appId: '1:939272695616:web:bf82077d8b9de19d2054a5',
    measurementId: 'G-9Q36CPWE3Q',
  };

  const REST_BASE = `https://firestore.googleapis.com/v1/projects/${FIREBASE_CONFIG.projectId}/databases/(default)/documents`;
  const REST_KEY_PARAM = `key=${encodeURIComponent(FIREBASE_CONFIG.apiKey)}`;

  let sdk = null;
  let db = null;
  let app = null;
  let mode = null; // 'sdk' | 'rest'

  function withTimeout(promise, ms, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
      }),
    ]).finally(() => clearTimeout(timer));
  }

  function normalizeDoc(docSnap) {
    const data = docSnap.data() || {};
    return {
      ...data,
      id: String(data.id || docSnap.id),
    };
  }

  function sortByEntryDesc(trades) {
    return trades.slice().sort((a, b) => Date.parse(b.entryTime || 0) - Date.parse(a.entryTime || 0));
  }

  function toFirestoreValue(val) {
    if (val === null) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return { integerValue: '0' };
      if (Number.isSafeInteger(val)) return { integerValue: String(val) };
      return { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (Array.isArray(val)) {
      return {
        arrayValue: {
          values: val.filter((item) => item !== undefined).map(toFirestoreValue),
        },
      };
    }
    if (typeof val === 'object') {
      return { mapValue: { fields: toFirestoreFields(val) } };
    }
    return { stringValue: String(val) };
  }

  function toFirestoreFields(obj) {
    const fields = {};
    if (!obj || typeof obj !== 'object') return fields;
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      fields[k] = toFirestoreValue(v);
    }
    return fields;
  }

  function fromFirestoreValue(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if ('nullValue' in raw) return null;
    if ('booleanValue' in raw) return Boolean(raw.booleanValue);
    if ('integerValue' in raw) return Number(raw.integerValue);
    if ('doubleValue' in raw) return Number(raw.doubleValue);
    if ('stringValue' in raw) return String(raw.stringValue);
    if ('timestampValue' in raw) return String(raw.timestampValue);
    if ('arrayValue' in raw) {
      const vals = raw.arrayValue && Array.isArray(raw.arrayValue.values)
        ? raw.arrayValue.values
        : [];
      return vals.map(fromFirestoreValue);
    }
    if ('mapValue' in raw) {
      return fromFirestoreFields(raw.mapValue && raw.mapValue.fields);
    }
    return null;
  }

  function fromFirestoreFields(fields) {
    const out = {};
    if (!fields || typeof fields !== 'object') return out;
    for (const [k, v] of Object.entries(fields)) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }

  async function restFetchAll() {
    if (typeof fetch !== 'function') {
      throw new Error('Fetch API is unavailable');
    }
    const list = [];
    let pageToken = '';
    do {
      const url = `${REST_BASE}/${COLLECTION_NAME}?pageSize=300&${REST_KEY_PARAM}` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
      const res = await fetch(url);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error?.message || `Firestore REST read failed (${res.status})`);
      }
      const docs = Array.isArray(json.documents) ? json.documents : [];
      for (const doc of docs) {
        const docId = String(doc.name || '').split('/').pop() || '';
        const parsed = fromFirestoreFields(doc.fields);
        list.push({
          ...parsed,
          id: String(parsed.id || docId),
        });
      }
      pageToken = json.nextPageToken || '';
    } while (pageToken);
    return sortByEntryDesc(list);
  }

  async function restUpsertTrade(trade) {
    if (typeof fetch !== 'function') {
      throw new Error('Fetch API is unavailable');
    }
    const docId = String(trade.id);
    const payload = { ...trade, id: docId };
    const url = `${REST_BASE}/${COLLECTION_NAME}/${encodeURIComponent(docId)}?${REST_KEY_PARAM}`;
    const res = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFirestoreFields(payload) }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error?.message || `Firestore REST write failed (${res.status})`);
    }
    return payload;
  }

  async function restDeleteTrade(tradeId) {
    if (typeof fetch !== 'function') {
      throw new Error('Fetch API is unavailable');
    }
    const docId = String(tradeId);
    const url = `${REST_BASE}/${COLLECTION_NAME}/${encodeURIComponent(docId)}?${REST_KEY_PARAM}`;
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      const json = await res.json().catch(() => ({}));
      throw new Error(json?.error?.message || `Firestore REST delete failed (${res.status})`);
    }
  }

  async function init() {
    const protocol = typeof window !== 'undefined' && window.location ? window.location.protocol : '';
    const isHttpOrigin = protocol === 'http:' || protocol === 'https:';

    if (isHttpOrigin) {
      try {
        const [appMod, firestoreMod, analyticsMod] = await withTimeout(
          Promise.all([
            import(`${SDK_BASE}/firebase-app.js`),
            import(`${SDK_BASE}/firebase-firestore.js`),
            import(`${SDK_BASE}/firebase-analytics.js`).catch(() => null),
          ]),
          CONNECT_TIMEOUT_MS,
          'Firebase SDK load'
        );

        app = appMod.initializeApp(FIREBASE_CONFIG);
        db = firestoreMod.getFirestore(app);
        sdk = firestoreMod;
        mode = 'sdk';

        if (analyticsMod && typeof analyticsMod.isSupported === 'function') {
          analyticsMod.isSupported()
            .then((supported) => {
              if (supported) analyticsMod.getAnalytics(app);
            })
            .catch(() => {});
        }

        const initialTrades = await withTimeout(fetchAll(), CONNECT_TIMEOUT_MS, 'Firestore connect');
        return { ok: true, trades: initialTrades, mode };
      } catch (sdkErr) {
        db = null;
        sdk = null;
        try {
          mode = 'rest';
          const initialTrades = await withTimeout(restFetchAll(), CONNECT_TIMEOUT_MS, 'Firestore REST connect');
          return { ok: true, trades: initialTrades, mode };
        } catch (restErr) {
          mode = null;
          return { ok: false, error: restErr || sdkErr };
        }
      }
    }

    try {
      mode = 'rest';
      const initialTrades = await withTimeout(restFetchAll(), CONNECT_TIMEOUT_MS, 'Firestore REST connect');
      return { ok: true, trades: initialTrades, mode };
    } catch (err) {
      mode = null;
      return { ok: false, error: err };
    }
  }

  async function fetchAll() {
    if (mode === 'rest') return restFetchAll();
    if (!db || !sdk) throw new Error('Firestore is not initialized');
    const snapshot = await sdk.getDocs(sdk.collection(db, COLLECTION_NAME));
    const list = [];
    snapshot.forEach((docSnap) => {
      list.push(normalizeDoc(docSnap));
    });
    return sortByEntryDesc(list);
  }

  async function upsertTrade(trade) {
    if (mode === 'rest') return restUpsertTrade(trade);
    if (!db || !sdk) throw new Error('Firestore is not initialized');
    const docId = String(trade.id);
    const ref = sdk.doc(db, COLLECTION_NAME, docId);
    await sdk.setDoc(ref, { ...trade, id: docId });
    return { ...trade, id: docId };
  }

  async function deleteTrade(tradeId) {
    if (mode === 'rest') return restDeleteTrade(tradeId);
    if (!db || !sdk) throw new Error('Firestore is not initialized');
    const ref = sdk.doc(db, COLLECTION_NAME, String(tradeId));
    await sdk.deleteDoc(ref);
  }

  function subscribe(onTrades, onError) {
    if (mode === 'rest') {
      const timer = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        restFetchAll()
          .then((list) => {
            if (typeof onTrades === 'function') onTrades(list);
          })
          .catch((err) => {
            if (typeof onError === 'function') onError(err);
          });
      }, REST_POLL_INTERVAL_MS);
      return () => clearInterval(timer);
    }
    if (!db || !sdk) return () => {};
    return sdk.onSnapshot(
      sdk.collection(db, COLLECTION_NAME),
      (snapshot) => {
        const list = [];
        snapshot.forEach((docSnap) => {
          list.push(normalizeDoc(docSnap));
        });
        onTrades(sortByEntryDesc(list));
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  root.FirebaseTradeStore = {
    init,
    fetchAll,
    upsertTrade,
    deleteTrade,
    subscribe,
    config: FIREBASE_CONFIG,
    _restCodec: {
      toFirestoreFields,
      fromFirestoreFields,
    },
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
