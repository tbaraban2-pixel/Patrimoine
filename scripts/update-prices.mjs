// Tâche quotidienne (GitHub Actions) : met à jour les cours puis enregistre un point d'historique.
// Node 20+, aucune dépendance. Variables d'environnement : ROBOT_EMAIL, ROBOT_PASSWORD.
import { firebaseConfig } from '../config.js';
import { computeTotals, priceKey } from '../valuation.js';

const { apiKey, projectId } = firebaseConfig || {};
if (!apiKey) { console.log('config.js non rempli, rien à faire.'); process.exit(0); }
const { ROBOT_EMAIL: email, ROBOT_PASSWORD: password } = process.env;
if (!email || !password) throw new Error('Secrets ROBOT_EMAIL / ROBOT_PASSWORD manquants');

const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- Authentification du compte robot ---- */
async function idt(path, body) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${path}?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || 'auth');
  return j.idToken;
}
let token;
try { token = await idt('signInWithPassword', { email, password }); }
catch (e) {
  console.log('Connexion robot impossible (' + e.message + '), tentative de création du compte.');
  token = await idt('signUp', { email, password });
}

/* ---- Firestore REST ---- */
const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;
const H = () => ({ Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' });
const dec = (v) => {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec);
  if ('mapValue' in v) return decFields(v.mapValue.fields || {});
  return null;
};
const decFields = (f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, dec(v)]));
const enc = (v) => {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc) } };
  return { mapValue: { fields: encFields(v) } };
};
const encFields = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, enc(v)]));

async function list(col) {
  const out = []; let page = '';
  do {
    const r = await fetch(`${base}/${col}?pageSize=300${page ? '&pageToken=' + page : ''}`, { headers: H() });
    const j = await r.json();
    if (!r.ok) throw new Error(`lecture ${col} : ${j.error?.message}`);
    for (const d of j.documents || []) out.push({ ...decFields(d.fields || {}), _id: d.name.split('/').pop() });
    page = j.nextPageToken || '';
  } while (page);
  return out;
}
async function put(col, id, obj) {
  const r = await fetch(`${base}/${col}/${encodeURIComponent(id)}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ fields: encFields(obj) }) });
  if (!r.ok) throw new Error(`écriture ${col}/${id} : ${(await r.json()).error?.message}`);
}

/* ---- Cours ---- */
async function yahooJSON(url) {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: UA });
    if (r.ok) return r.json();
    await sleep(1500 * (i + 1));
  }
  return null;
}
async function resolveSymbol(isin) {
  const j = await yahooJSON(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=8&newsCount=0`);
  const qs = (j?.quotes || []).filter((q) => q.symbol);
  if (!qs.length) return null;
  return (qs.find((q) => q.symbol.endsWith('.PA')) || qs.find((q) => /\.(AS|DE|MI|F|L)$/.test(q.symbol)) || qs[0]).symbol;
}
const fxCache = {};
async function fx(cur) {
  if (cur === 'EUR') return 1;
  if (fxCache[cur]) return fxCache[cur];
  const j = await yahooJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${cur}EUR=X?range=5d&interval=1d`);
  const p = j?.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (!p) throw new Error('taux de change ' + cur);
  return (fxCache[cur] = p);
}
async function quote(symbol) {
  const j = await yahooJSON(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`);
  const m = j?.chart?.result?.[0]?.meta;
  if (!m?.regularMarketPrice) return null;
  let price = m.regularMarketPrice, cur = m.currency || 'EUR';
  if (cur === 'GBp' || cur === 'GBX') { price /= 100; cur = 'GBP'; }
  const rate = await fx(cur);
  return { price: Math.round(price * rate * 10000) / 10000, nativeCurrency: cur, marketTime: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString() : null };
}

const items = (await list('items')).filter((i) => !i.archived);
const oldPrices = Object.fromEntries((await list('prices')).map((p) => [p._id, p]));
const prices = { ...oldPrices };
const errors = [];
const now = new Date().toISOString();

const lines = items.flatMap((i) => i.holdings || []).filter((h) => h.code);
const isins = new Map();
for (const h of lines.filter((h) => h.kind !== 'crypto')) {
  const k = priceKey(h);
  if (!isins.has(k) || h.ticker) isins.set(k, h.ticker || isins.get(k) || '');
}
for (const [isin, ticker] of isins) {
  try {
    const symbol = ticker || oldPrices[isin]?.symbol || (await resolveSymbol(isin));
    if (!symbol) throw new Error('introuvable');
    const q = await quote(symbol);
    if (!q) throw new Error('pas de cours pour ' + symbol);
    prices[isin] = { ...q, symbol, currency: 'EUR', updatedAt: now, source: 'Yahoo', error: null };
    await put('prices', isin, prices[isin]);
    console.log(isin, symbol, q.price);
  } catch (e) {
    errors.push(isin);
    console.log('Échec', isin, e.message);
    await put('prices', isin, { ...(oldPrices[isin] || {}), _id: undefined, error: e.message, errorAt: now }).catch(() => {});
  }
  await sleep(400);
}

const coins = [...new Set(lines.filter((h) => h.kind === 'crypto').map((h) => h.code.toLowerCase()))];
if (coins.length) {
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?vs_currencies=eur&include_24hr_change=true&ids=' + coins.join(','));
    const j = await r.json();
    for (const c of coins) {
      if (j[c]?.eur == null) { errors.push(c); continue; }
      prices['cg_' + c] = { price: j[c].eur, currency: 'EUR', change24h: j[c].eur_24h_change ?? null, updatedAt: now, source: 'CoinGecko' };
      await put('prices', 'cg_' + c, prices['cg_' + c]);
    }
  } catch (e) { console.log('CoinGecko', e.message); errors.push(...coins); }
}

/* ---- Point d'historique du jour ---- */
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const items2 = items.map(({ _id, ...it }) => ({ ...it, id: it.id || _id }));
const t = computeTotals(items2, prices);
if (items2.length) await put('snapshots', date, { date, net: t.net, gross: t.gross, debts: t.debts, gain: t.gain, byType: t.byType, byItem: t.byItem, at: now, by: 'robot' });
await put('meta', 'status', { lastRun: now, errors, isinCount: isins.size, coinCount: coins.length });
console.log(`Terminé. Net ${t.net} €, ${errors.length} erreur(s).`);
