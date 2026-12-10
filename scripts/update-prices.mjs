// Tâche quotidienne (GitHub Actions) : met à jour les cours puis enregistre un point d'historique.
// Node 20+, aucune dépendance. Variables d'environnement : ROBOT_EMAIL, ROBOT_PASSWORD.
import { createHash, createHmac } from 'node:crypto';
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
// 1. EODHD si une clé est fournie, 2. Stooq, 3. Yahoo en dernier recours.
async function get(url, opts = {}) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, { headers: UA, ...opts });
      if (r.ok) return r;
      console.log('  HTTP', r.status, url.slice(0, 90));
    } catch (e) { console.log('  réseau', e.message, url.slice(0, 90)); }
    await sleep(1200);
  }
  return null;
}
const fxCache = { EUR: 1 };
async function fx(cur) {
  if (fxCache[cur]) return fxCache[cur];
  const r = await get(`https://api.frankfurter.app/latest?from=${cur}&to=EUR`);
  const rate = r ? (await r.json()).rates?.EUR : null;
  if (!rate) throw new Error('taux de change ' + cur);
  return (fxCache[cur] = rate);
}
// EODHD (clé gratuite, secret EODHD_KEY). Le symbole trouvé est mémorisé pour économiser les requêtes.
const EOD = process.env.EODHD_KEY;
async function eodhd(isin, ticker, cached) {
  if (!EOD) return null;
  let symbol = cached || (ticker ? (ticker.includes('.') ? ticker.replace(/\.PA$/i, '.PA') : ticker + '.US') : null);
  if (!symbol && isin) {
    const r = await get(`https://eodhd.com/api/search/${isin}?api_token=${EOD}&fmt=json`);
    const list = r ? await r.json() : [];
    const pick = list.find((x) => x.Exchange === 'PA') || list.find((x) => x.Currency === 'EUR') || list[0];
    if (pick) symbol = `${pick.Code}.${pick.Exchange}`;
  }
  if (!symbol) return null;
  const r = await get(`https://eodhd.com/api/real-time/${encodeURIComponent(symbol)}?api_token=${EOD}&fmt=json`);
  const j = r ? await r.json() : null;
  const close = Number(j?.close);
  if (!(close > 0)) return null;
  const cur = symbol.endsWith('.US') ? 'USD' : symbol.endsWith('.LSE') ? 'GBP' : 'EUR';
  return { price: close * (await fx(cur)), source: 'EODHD', symbol, nativeCurrency: cur };
}
async function stooq(ticker) {
  const sym = ticker.includes('.') ? ticker.toLowerCase() : ticker.toLowerCase() + '.us';
  const r = await get(`https://stooq.com/q/l/?s=${encodeURIComponent(sym)}&f=sd2t2ohlcv&h&e=csv`);
  if (!r) return null;
  const rows = (await r.text()).trim().split('\n');
  const close = Number((rows[1] || '').split(',')[6]);
  if (!(close > 0)) return null;
  const cur = sym.endsWith('.us') ? 'USD' : 'EUR';
  return { price: close * (await fx(cur)), source: 'Stooq', symbol: sym, nativeCurrency: cur };
}
async function yahoo(isin, ticker) {
  let symbol = ticker;
  if (!symbol) {
    const r = await get(`https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}&quotesCount=8&newsCount=0`);
    const qs = r ? ((await r.json()).quotes || []).filter((q) => q.symbol) : [];
    symbol = (qs.find((q) => q.symbol.endsWith('.PA')) || qs[0])?.symbol;
  }
  if (!symbol) return null;
  const r = await get(`https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`);
  const m = r ? (await r.json()).chart?.result?.[0]?.meta : null;
  if (!m?.regularMarketPrice) return null;
  let price = m.regularMarketPrice, cur = m.currency || 'EUR';
  if (cur === 'GBp' || cur === 'GBX') { price /= 100; cur = 'GBP'; }
  return { price: price * (await fx(cur)), source: 'Yahoo', symbol, nativeCurrency: cur };
}
const isIsin = (c) => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(c);
async function quote(code, ticker, cached) {
  let q = await eodhd(isIsin(code) ? code : '', ticker || (isIsin(code) ? '' : code), cached);
  if (!q && ticker) q = await stooq(ticker);
  if (!q) q = await yahoo(isIsin(code) ? code : '', ticker || (isIsin(code) ? '' : code));
  if (q) q.price = Math.round(q.price * 10000) / 10000;
  return q;
}

const items = (await list('items')).filter((i) => !i.archived);
const oldPrices = Object.fromEntries((await list('prices')).map((p) => [p._id, p]));
const prices = { ...oldPrices };
const errors = [];
const now = new Date().toISOString();

/* ---- Kraken : quantités lues avec une clé « lecture seule » (secrets KRAKEN_KEY / KRAKEN_SECRET) ---- */
const KRAKEN_ALIAS = { XXBT: 'BTC', XBT: 'BTC', XETH: 'ETH', ETH2: 'ETH', XXRP: 'XRP', XXDG: 'DOGE', XDG: 'DOGE', XLTC: 'LTC', XXLM: 'XLM', XETC: 'ETC', XXMR: 'XMR', XZEC: 'ZEC', XREP: 'REP', XMLN: 'MLN', ZEUR: 'EUR', ZUSD: 'USD', ZGBP: 'GBP', ZCHF: 'CHF' };
async function krakenPrivate(path, params = {}) {
  const nonce = String(Date.now() * 1000), body = new URLSearchParams({ nonce, ...params }).toString();
  const sig = createHmac('sha512', Buffer.from(process.env.KRAKEN_SECRET, 'base64'))
    .update(Buffer.concat([Buffer.from(path), createHash('sha256').update(nonce + body).digest()])).digest('base64');
  const r = await fetch('https://api.kraken.com' + path, { method: 'POST', headers: { 'API-Key': process.env.KRAKEN_KEY, 'API-Sign': sig, 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const j = await r.json();
  if (j.error?.length) throw new Error(j.error.join(', '));
  return j.result || {};
}
const krakenBalance = () => krakenPrivate('/0/private/Balance');
const normSym = (raw) => { const a = String(raw).split('.')[0]; return KRAKEN_ALIAS[a] || a; };
// Achats depuis le dernier passage : met à jour le prix moyen d'achat par crypto (en euros, frais compris).
async function krakenTradesSince(start) {
  const trades = []; let ofs = 0;
  for (let i = 0; i < 20; i++) {
    const res = await krakenPrivate('/0/private/TradesHistory', { start: String(start), ofs: String(ofs) });
    const list = Object.values(res.trades || {});
    trades.push(...list); ofs += list.length;
    if (!list.length || ofs >= (res.count || 0)) break;
    await sleep(1200);
  }
  return trades.sort((a, b) => a.time - b.time);
}
async function cgIdFor(sym, known) {
  if (known.has(sym)) return known.get(sym);
  try {
    const j = await (await fetch('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(sym))).json();
    const c = (j.coins || []).filter((x) => x.symbol?.toUpperCase() === sym && x.market_cap_rank).sort((a, b) => a.market_cap_rank - b.market_cap_rank)[0];
    await sleep(1500);
    return c?.id || '';
  } catch { return ''; }
}
const krakenItem = items.find((i) => i.type === 'crypto' && /kraken/i.test(`${i.institution} ${i.name}`));
if (process.env.KRAKEN_KEY && process.env.KRAKEN_SECRET && krakenItem) {
  try {
    const bal = await krakenBalance();
    const known = new Map((krakenItem.holdings || []).filter((h) => h.code).map((h) => [String(h.label || '').split(' ')[0].toUpperCase(), h.code]));
    const agg = new Map(); let cash = 0;
    for (const [asset, amount] of Object.entries(bal)) {
      const q = Number(amount); if (!(q > 0)) continue;
      const [raw, ...suf] = asset.split('.');
      let sym = KRAKEN_ALIAS[raw] || raw;
      if (!known.has(sym) && known.has(sym.replace(/\d+$/, ''))) sym = sym.replace(/\d+$/, ''); // ex. SOL03.S = SOL staké
      if (sym === 'EUR') { cash += q; continue; }
      if (sym === 'USD') { cash += q * (await fx('USD')); continue; }
      const staked = suf.length > 0 && suf[suf.length - 1] !== 'HOLD';
      const key = sym + (staked ? ' (staké)' : '');
      agg.set(key, { sym, staked, qty: (agg.get(key)?.qty || 0) + q });
    }
    // Prix moyen par crypto (toutes lignes, staké compris)
    const pruBySym = { ...(krakenItem.pruBySym || {}) };
    // Première fois, ou modification à la main dans l'app : on repart des prix saisis sur les lignes.
    if (!krakenItem.pruBySym || krakenItem.updatedBy !== 'Kraken (automatique)') {
      const seen = new Set();
      for (const h of krakenItem.holdings || []) { const sym = String(h.label || '').split(' ')[0].toUpperCase(); if (h.pru != null && !seen.has(sym)) { pruBySym[sym] = h.pru; seen.add(sym); } }
    }
    let tradesSince = Number(krakenItem.tradesSince) || Math.floor(Date.now() / 1000);
    try {
      const trades = await krakenTradesSince(tradesSince);
      if (trades.length) {
        const pairs = (await (await fetch('https://api.kraken.com/0/public/AssetPairs')).json()).result || {};
        const pairInfo = (name) => pairs[name] || Object.values(pairs).find((x) => x.altname === name);
        const usd = await fx('USD');
        const toEur = { EUR: 1, USD: usd, USDC: usd, USDT: usd };
        const parsed = trades.map((t) => { const pi = pairInfo(t.pair); return pi ? { ...t, sym: normSym(pi.base), quote: normSym(pi.quote) } : null; }).filter(Boolean);
        const qtyNow = (sym) => [...agg.values()].filter((a) => a.sym === sym).reduce((x, a) => x + a.qty, 0);
        const q = {};
        for (const t of parsed) if (q[t.sym] == null) q[t.sym] = qtyNow(t.sym) - parsed.filter((u) => u.sym === t.sym).reduce((x, u) => x + (u.type === 'buy' ? 1 : -1) * Number(u.vol), 0);
        for (const t of parsed) {
          const vol = Number(t.vol), rate = toEur[t.quote];
          if (t.type === 'buy') {
            if (rate == null) { console.log('Achat ignoré (devise', t.quote + ')', t.pair); q[t.sym] += vol; continue; }
            const cost = (Number(t.cost) + Number(t.fee)) * rate, before = Math.max(0, q[t.sym]);
            pruBySym[t.sym] = pruBySym[t.sym] != null && before > 0 ? (pruBySym[t.sym] * before + cost) / (before + vol) : cost / vol;
            q[t.sym] = before + vol;
            console.log('Achat', t.sym, vol, 'prix moyen', pruBySym[t.sym].toFixed(6));
          } else q[t.sym] -= vol;
          tradesSince = Math.max(tradesSince, Math.floor(t.time) + 1);
        }
      }
    } catch (e) { console.log('Historique Kraken indisponible :', e.message); }
    const holdings = [];
    for (const [label, a] of agg) {
      const code = await cgIdFor(a.sym, known);
      const p = code ? oldPrices['cg_' + code]?.price : null;
      if (p != null && a.qty * p < 1) continue; // poussière de moins d'1 €
      const prev = (krakenItem.holdings || []).find((h) => h.label === label);
      holdings.push({ id: prev?.id || 'k_' + label.replace(/\W+/g, '_'), kind: 'crypto', code, label, qty: Math.round(a.qty * 1e8) / 1e8, pru: pruBySym[a.sym] ?? prev?.pru ?? null, ...(code ? {} : { manualPrice: prev?.manualPrice ?? null }) });
    }
    const { _id, ...rest } = krakenItem;
    Object.assign(krakenItem, { holdings, cash: Math.round(cash * 100) / 100 });
    await put('items', _id, { ...rest, id: rest.id || _id, holdings, cash: krakenItem.cash, pruBySym, tradesSince, syncedAt: now, updatedAt: now, updatedBy: 'Kraken (automatique)' });
    console.log('Kraken :', holdings.length, 'lignes, euros', krakenItem.cash);
  } catch (e) {
    errors.push('kraken'); console.log('Échec Kraken', e.message);
  }
}

const lines = items.flatMap((i) => i.holdings || []).filter((h) => h.code);
const isins = new Map();
for (const h of lines.filter((h) => h.kind !== 'crypto')) {
  const k = priceKey(h);
  if (!isins.has(k) || h.ticker) isins.set(k, h.ticker || isins.get(k) || '');
}
for (const [isin, ticker] of isins) {
  try {
    const q = await quote(isin, ticker, oldPrices[isin]?.source === 'EODHD' ? oldPrices[isin].symbol : null);
    if (!q) throw new Error('introuvable');
    prices[isin] = { ...q, currency: 'EUR', updatedAt: now, error: null };
    await put('prices', isin, prices[isin]);
    console.log(isin, q.source, q.symbol, q.price);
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
      prices['cg_' + c] = { price: j[c].eur, currency: 'EUR', change24h: j[c].eur_24h_change ?? null, updatedAt: now, source: 'CoinGecko', image: oldPrices['cg_' + c]?.image || null };
      await put('prices', 'cg_' + c, prices['cg_' + c]);
    }
  } catch (e) { console.log('CoinGecko', e.message); errors.push(...coins); }
  // Logos des cryptos (une fois)
  const noImg = coins.filter((c) => prices['cg_' + c] && !prices['cg_' + c].image);
  if (noImg.length) {
    try {
      await sleep(1500);
      const m = await (await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=eur&per_page=250&ids=' + noImg.join(','))).json();
      for (const x of Array.isArray(m) ? m : []) if (x.image && prices['cg_' + x.id]) { prices['cg_' + x.id].image = x.image; await put('prices', 'cg_' + x.id, prices['cg_' + x.id]); }
      console.log('Logos crypto', Array.isArray(m) ? m.length : 0);
    } catch (e) { console.log('Logos', e.message); }
  }
}

/* ---- Point d'historique du jour ---- */
try { const eurPerUsd = await fx('USD'); prices.FX_USD = { price: Math.round((1 / eurPerUsd) * 10000) / 10000, updatedAt: now, source: 'Frankfurter (BCE)' }; await put('prices', 'FX_USD', prices.FX_USD); } catch (e) { console.log('Taux USD', e.message); }

const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
const items2 = items.map(({ _id, ...it }) => ({ ...it, id: it.id || _id }));
const settingsDoc = (await list('meta')).find((d) => d._id === 'settings') || {};
const t = computeTotals(items2, prices, new Date(), settingsDoc.investedByType || {});
if (items2.length) await put('snapshots', date, { date, net: t.net, gross: t.gross, debts: t.debts, gain: t.gain, byType: t.byType, byItem: t.byItem, at: now, by: 'robot' });
await put('meta', 'status', { lastRun: now, errors, isinCount: isins.size, coinCount: coins.length });
console.log(`Terminé. Net ${t.net} €, ${errors.length} erreur(s).`);
