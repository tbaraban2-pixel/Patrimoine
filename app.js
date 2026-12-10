import { createStore, newId } from './store.js';
import {
  TYPES, TYPE_ORDER, num, priceKey, holdingPrice, holdingValue, itemValue, itemInvested,
  computeTotals, localISO, snapshotAtOrBefore, loanOutstanding, hasLines,
} from './valuation.js';

{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const eur2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 8 });
const qtyF = (q) => new Intl.NumberFormat('fr-FR', Math.abs(q) >= 1000 ? { maximumFractionDigits: 0 } : Math.abs(q) >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 }).format(q);
const priceF = (x) => { if (x == null || !isFinite(x)) return '–'; const c = fxView ? 'USD' : 'EUR'; const y = fxView ? x * fxView : x;
  return Math.abs(y) >= 1 ? new Intl.NumberFormat('fr-FR', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(y)
    : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', maximumSignificantDigits: 4 }).format(y); };
let cryptoCur = localStorage.getItem('patrimoine-crypto-cur') || 'EUR';
let liveUsd = null;
const usdRate = () => prices.FX_USD?.price || liveUsd || 1.088; // dollars pour 1 euro
async function loadUsd() { try { const j = await (await fetch('https://api.frankfurter.app/latest?from=EUR&to=USD')).json(); if (j.rates?.USD) liveUsd = j.rates.USD; } catch {} }
const curSeg = () => `<div class="seg cur-seg" id="curSeg"><button type="button" data-cur="EUR" class="${cryptoCur === 'EUR' ? 'on' : ''}">€ Euros</button><button type="button" data-cur="USD" class="${cryptoCur === 'USD' ? 'on' : ''}">$ Dollars</button></div>`;
function bindCur(b, reopen) { b.querySelector('#curSeg')?.addEventListener('click', async (e) => { const s = e.target.closest('[data-cur]'); if (!s) return; cryptoCur = s.dataset.cur; try { localStorage.setItem('patrimoine-crypto-cur', cryptoCur); } catch {} if (cryptoCur === 'USD' && !prices.FX_USD && !liveUsd) await loadUsd(); reopen(); }); }
const withCur = (on, fn) => { fxView = on && cryptoCur === 'USD' ? usdRate() : null; try { return fn(); } finally { fxView = null; } };
const pctF = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1, minimumFractionDigits: 1, signDisplay: 'exceptZero' });
// fxView : affichage temporaire en dollars (fiches crypto). null = euros.
let fxView = null;
const usd0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtC = (v, d) => (fxView ? (d ? usd2 : usd0).format((v || 0) * fxView) : (d ? eur2 : eur0).format(v || 0));
const money = (v, d = 0) => fmtC(v, d);
const signed = (v, d = 0) => (v > 0 ? '+' : v < 0 ? '−' : '') + fmtC(Math.abs(v || 0), d);
const cls = (v) => (v > 0.005 ? 'up' : v < -0.005 ? 'down' : '');
const frDate = (iso) => { if (!iso) return ''; const d = new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso); return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }); };
const frDateTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const daysAgo = (iso) => (Date.now() - new Date(iso.length <= 10 ? iso + 'T12:00:00' : iso)) / 864e5;
const shiftISO = (months) => { const d = new Date(); d.setMonth(d.getMonth() - months); return localISO(d); };
const COLORS = { bank: '#5a6b85', savings: '#7a6f69', pea: '#ff4a1c', av: '#ff9a3c', cto: '#c43d1b', crypto: '#f2c230', realestate: '#2f6fdb', other: '#9bb0c9', loan: '#c42b1c' };

let store, items = [], prices = {}, snaps = [], meta = {}, settings = {}, itemsFromServer = false, period = '1A', unsub = null;

function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2600); }
function show(id) { for (const s of ['#boot', '#login', '#app']) $(s).hidden = s !== id; }

/* ---------- Face ID (passkey locale) ---------- */
const LOCK_KEY = 'patrimoine-faceid';
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const lockOn = () => { try { return !!localStorage.getItem(LOCK_KEY); } catch { return false; } };
async function enableFaceId() {
  const email = store.currentEmail() || 'patrimoine';
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: rand(32), rp: { name: 'Patrimoine' },
    user: { id: rand(16), name: email, displayName: email },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
    timeout: 60000,
  } });
  localStorage.setItem(LOCK_KEY, b64(cred.rawId));
}
async function unlock() {
  $('#lockMsg').textContent = '';
  try {
    await navigator.credentials.get({ publicKey: {
      challenge: rand(32), userVerification: 'required', timeout: 60000,
      allowCredentials: [{ type: 'public-key', id: unb64(localStorage.getItem(LOCK_KEY)) }],
    } });
    $('#lock').hidden = true;
  } catch (e) {
    $('#lockMsg').textContent = 'Face ID n’a pas abouti. Réessayez, ou utilisez votre mot de passe.';
    $('#lockOut').hidden = false;
  }
}
function lockNow() { if (lockOn()) { $('#lock').hidden = false; closeSheet(); } }
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > 60000) lockNow();
});
$('#unlockBtn').addEventListener('click', unlock);
$('#lockOut').addEventListener('click', async () => {
  try { localStorage.removeItem(LOCK_KEY); } catch {}
  $('#lock').hidden = true;
  if (store && store.mode !== 'local') await store.signOut();
});

/* ---------- Démarrage et connexion ---------- */
async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try { store = await createStore(); } catch (e) {
    $('#boot').textContent = 'Impossible de charger l’application. Vérifiez la connexion puis rouvrez-la.'; return;
  }
  store.onAuth((user) => {
    if (unsub) { unsub(); unsub = null; }
    if (!user) { show('#login'); return; }
    show('#app');
    if (lockOn()) $('#lock').hidden = false;
    unsub = store.subscribe({
      items: (list, fromCache) => { items = list; itemsFromServer = itemsFromServer || !fromCache; render(); refreshCrypto(); },
      prices: (p) => { prices = p; render(); },
      snapshots: (s) => { snaps = s; render(); },
      meta: (m) => { meta = m; renderSync(); },
      settings: (x) => { settings = x || {}; render(); },
      error: (e) => toast(e.code === 'permission-denied' ? 'Accès refusé, ce compte n’est pas autorisé.' : 'Erreur de synchronisation'),
    });
  });
}

const lMsg = (t, ok) => { $('#lMsg').textContent = t; $('#lMsg').className = 'msg' + (ok ? ' ok' : ''); };
const authErr = (e) => ({
  'auth/invalid-credential': 'E-mail ou mot de passe incorrect.', 'auth/wrong-password': 'Mot de passe incorrect.',
  'auth/user-not-found': 'Compte inconnu. Utilisez « Créer mon compte ».', 'auth/email-already-in-use': 'Ce compte existe déjà, connectez-vous.',
  'auth/weak-password': 'Mot de passe trop court (6 caractères minimum).', 'auth/invalid-email': 'Adresse e-mail invalide.',
  'auth/too-many-requests': 'Trop de tentatives, réessayez dans quelques minutes.', 'auth/network-request-failed': 'Pas de connexion réseau.',
}[e.code] || 'Erreur ' + (e.code || e.message));
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); lMsg('');
  try { await store.signIn($('#lEmail').value.trim(), $('#lPass').value); } catch (err) { lMsg(authErr(err)); }
});
$('#lSignup').addEventListener('click', async () => {
  lMsg('');
  try { await store.signUp($('#lEmail').value.trim(), $('#lPass').value); } catch (err) { lMsg(authErr(err)); }
});
$('#lReset').addEventListener('click', async () => {
  const em = $('#lEmail').value.trim();
  if (!em) return lMsg('Saisissez d’abord votre e-mail.');
  try { await store.resetPassword(em); lMsg('E-mail de réinitialisation envoyé.', true); } catch (err) { lMsg(authErr(err)); }
});

/* ---------- Cours crypto en direct (CoinGecko) ---------- */
let cryptoFetchedAt = 0;
async function refreshCrypto(force) {
  const ids = [...new Set(items.filter((i) => !i.archived).flatMap((i) => (i.holdings || []).filter((h) => h.kind === 'crypto' && h.code).map((h) => h.code.toLowerCase())))];
  if (!ids.length || !navigator.onLine) return;
  const fresh = ids.every((id) => prices['cg_' + id] && daysAgo(prices['cg_' + id].updatedAt || '2000-01-01') < 15 / 1440);
  if (!force && (fresh || Date.now() - cryptoFetchedAt < 5 * 60000)) return;
  cryptoFetchedAt = Date.now();
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?vs_currencies=eur&include_24hr_change=true&ids=' + encodeURIComponent(ids.join(',')));
    if (!r.ok) return;
    const j = await r.json(), out = {}, now = new Date().toISOString();
    for (const id of ids) if (j[id] && j[id].eur != null) out['cg_' + id] = { price: j[id].eur, currency: 'EUR', change24h: j[id].eur_24h_change ?? null, updatedAt: now, source: 'CoinGecko' };
    if (Object.keys(out).length) await store.savePrices(out);
  } catch {}
}

/* ---------- Calculs ---------- */
const groupInv = () => { const g = {}; for (const [k, v] of Object.entries(settings.investedByType || {})) if (num(v) !== null) g[k] = num(v); return g; };
const active = () => items.filter((i) => !i.archived);
function changeOver(months, current, itemId) {
  if (!snaps.length) return null;
  const target = shiftISO(months);
  const pick = (s) => (itemId ? s.byItem?.[itemId] : s.net);
  let base = snapshotAtOrBefore(snaps, target), partial = false;
  if (!base || pick(base) == null) {
    base = snaps.find((s) => pick(s) != null && s.date < localISO());
    partial = true;
  }
  if (!base || pick(base) == null) return null;
  const b = pick(base), d = current - b;
  return { d, p: b ? d / Math.abs(b) : null, since: partial ? base.date : null };
}

let snapTimer;
function maybeSnapshot(t) {
  if (!itemsFromServer || !items.length) return;
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => {
    const today = localISO(), cur = snaps.find((s) => s.date === today);
    if (cur && Math.abs(cur.net - t.net) < 0.5 && JSON.stringify(cur.byItem) === JSON.stringify(t.byItem)) return;
    store.saveSnapshot({ date: today, net: t.net, gross: t.gross, debts: t.debts, gain: t.gain, byType: t.byType, byItem: t.byItem, at: new Date().toISOString(), by: 'app' }).catch(() => {});
  }, 2500);
}

/* ---------- Rendu principal ---------- */
function chgBox(label, c, main) {
  if (!c) return `<div class="chg${main ? ' main' : ''}"><div class="chg-l">${esc(label)}</div><div class="chg-v">–</div><div class="chg-p muted">pas encore d'historique</div></div>`;
  return `<div class="chg${main ? ' main' : ''}"><div class="chg-l">${esc(label)}</div><div class="chg-v ${cls(c.d)}">${signed(c.d)}</div><div class="chg-p ${cls(c.d)}">${c.p != null ? pctF.format(c.p) : ''}${c.since ? ` <span class="muted">depuis le ${esc(frDate(c.since))}</span>` : ''}</div></div>`;
}

/* ---------- Échéances, disponibilité, intérêts, mises à jour ---------- */
const addYears = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setFullYear(d.getFullYear() + n); return localISO(d); };
function milestone(it) {
  const years = it.type === 'pea' ? 5 : it.type === 'av' ? 8 : 0;
  if (!years) return null;
  if (!it.purchaseDate) return { missing: true, years };
  const date = addYears(it.purchaseDate, years), days = Math.round((new Date(date + 'T12:00:00') - new Date()) / 864e5);
  return { date, days, years, done: days <= 0 };
}
function untilText(days) {
  if (days <= 0) return 'atteint';
  const m = Math.round(days / 30.44);
  return m >= 24 ? `dans ${Math.floor(m / 12)} ans${m % 12 ? ' et ' + (m % 12) + ' mois' : ''}` : m >= 1 ? `dans ${m} mois` : `dans ${days} jours`;
}
const interest = (it) => (it.type === 'savings' && num(it.rate) ? (num(it.value) || 0) * num(it.rate) / 100 : 0);
function staleList(list) {
  return list.filter((it) => !it.archived && !hasLines(it) && it.type !== 'loan').filter((it) => {
    const limit = it.type === 'realestate' ? 365 : 31;
    return !it.valueDate || daysAgo(it.valueDate) > limit;
  });
}
function renderExtras(t, list) {
  // 2. Comptes à mettre à jour
  const stale = staleList(list);
  $('#staleCard').hidden = !stale.length;
  if (stale.length) $('#staleList').innerHTML = stale.map((it) => `<button class="item ${ownerCls(it)}" data-open="${esc(it.id)}"><span class="item-name">${esc(it.name)}</span><span class="item-val num stale">${it.valueDate ? 'au ' + esc(frDate(it.valueDate)) : 'jamais'}</span><span class="item-sub">${esc(TYPES[it.type].one)}</span><span class="item-chg"></span></button>`).join('');
  // 3. Échéances
  const ms = list.filter((it) => !it.archived).map((it) => ({ it, m: milestone(it) })).filter((x) => x.m);
  $('#dueCard').hidden = !ms.length;
  ms.sort((a, b) => (a.m.missing ? 1 : 0) - (b.m.missing ? 1 : 0) || (a.m.days ?? 0) - (b.m.days ?? 0));
  $('#dueList').innerHTML = ms.map(({ it, m }) => `<button class="item ${ownerCls(it)}" data-open="${esc(it.id)}"><span class="item-name">${esc(it.name)}</span><span class="item-val num ${m.done ? 'up' : ''}">${m.missing ? '<span class="stale">date à saisir</span>' : m.done ? 'atteint' : esc(untilText(m.days))}</span><span class="item-sub">Cap des ${m.years} ans${m.date ? ' · ' + esc(frDate(m.date)) : ''}</span><span class="item-chg"></span></button>`).join('');
  // 4. Disponible ou bloqué
  const sum = (types) => types.reduce((s, k) => s + Math.max(0, t.byType[k] || 0), 0);
  const parts = [
    { k: 'dispo', l: 'Disponible rapidement', d: 'Comptes, livrets, crypto, compte-titres', v: sum(['bank', 'savings', 'crypto', 'cto']), c: 'var(--commun)', type: 'bank' },
    { k: 'long', l: 'Placé à long terme', d: 'PEA et assurances vie (retrait possible, fiscalité à surveiller)', v: sum(['pea', 'av']), c: 'var(--acc)', type: 'pea' },
    { k: 'immo', l: 'Immobilier détenu', d: 'Biens à vous, vente nécessaire', v: sum(['realestate', 'other']) - (includeBare ? t.bareVal || 0 : 0), c: 'var(--tom)', type: 'realestate' },
  ];
  if (includeBare && t.bareVal) parts.push({ k: 'bare', l: 'Nue-propriété', d: 'Héritage à venir, pas encore disponible', v: t.bareVal, c: '#9bb4ee', type: 'realestate' });
  const tot = parts.reduce((s, p) => s + p.v, 0) || 1;
  $('#liqBar').innerHTML = parts.map((p) => `<span style="width:${(p.v / tot) * 100}%;background:${p.c}"></span>`).join('');
  $('#liqList').innerHTML = parts.map((p) => `<div class="liq-row"><span class="dot" style="background:${p.c}"></span><div><div>${p.l}</div><div class="help">${p.d}</div></div><span class="num">${M(money(p.v), p.type)}</span><span class="pct num">${Math.round((p.v / tot) * 100)} %</span></div>`).join('');
}

/* ---------- Logos ---------- */
const BRANDS = [
  [/boursorama|bourso/i, 'B', '#d6006d'], [/soci[ée]t[ée] g[ée]n[ée]rale|\bsg\b/i, 'SG', '#e60028'], [/kraken/i, 'K', '#7132f5'],
  [/ledger/i, 'L', '#14100e'], [/best ?wallet/i, 'BW', '#e5a800'], [/s[ée]quoia/i, 'S', '#0a6f5b'], [/cr[ée]dit agricole/i, 'CA', '#00965e'],
  [/bnp/i, 'BNP', '#00915a'], [/caisse d.[ée]pargne/i, 'CE', '#d1001f'], [/lcl/i, 'LCL', '#003d7c'], [/fortuneo/i, 'F', '#97c11f'], [/binance/i, 'B', '#f0b90b'],
];
const HOUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>';
function logoFor(it) {
  if (it.type === 'realestate') return `<span class="logo" style="background:var(--tom)">${HOUSE}</span>`;
  const s = `${it.institution || ''} ${it.name || ''}`;
  const b = BRANDS.find(([re]) => re.test(s));
  if (b) return `<span class="logo" style="background:${b[2]}">${b[1]}</span>`;
  const init = (it.institution || it.name || '?').trim().slice(0, 1).toUpperCase();
  return `<span class="logo" style="background:#8a817b">${esc(init)}</span>`;
}
const coinLogo = (h) => { const img = h.kind === 'crypto' && h.code ? prices['cg_' + h.code.toLowerCase()]?.image : null; return img ? `<img class="coin" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''; };

const isBare = (it) => it.type === 'realestate' && (it.bare === true || /nue[- ]propri/i.test(it.name || ''));
let includeBare = localStorage.getItem('patrimoine-include-bare') === '1';
function render() {
  if ($('#app').hidden) return;
  const tAll = computeTotals(items, prices, new Date(), groupInv());
  const viewItems = items.filter((it) => (ownerFilter === 'all' || inFilter(it)) && (includeBare || !isBare(it)));
  const t = viewItems.length === items.length ? tAll : computeTotals(viewItems, prices, new Date(), groupInv());
  const bareVal = items.filter((it) => !it.archived && isBare(it) && (ownerFilter === 'all' || inFilter(it))).reduce((s, it) => s + itemValue(it, prices), 0);
  t.bareVal = bareVal;
  $('#heroLabel').textContent = ownerFilter === 'all' ? 'Patrimoine net' : 'Patrimoine net · ' + FILTER_NAMES[ownerFilter];
  const hide = (s, on) => (on ? '•••••• €' : s);
  const immo = Math.max(0, (t.byType.realestate || 0) - (includeBare ? bareVal : 0));
  const fin = Object.entries(t.byType).reduce((s, [k, v]) => (k !== 'realestate' && v > 0 ? s + v : s), 0);
  $('#netValue').textContent = hide(money(t.net), mask.net);
  $('#finValue').textContent = hide(money(fin), mask.fin || mask.net);
  $('#immoValue').textContent = hide(money(immo), mask.immo || mask.net);
  $('#bareLine').innerHTML = bareVal ? `${mask.immo || mask.net ? '••••' : '+ ' + money(bareVal)} en nue-propriété` : '';
  $('#bareToggle').hidden = !bareVal;
  $('#bareToggle').textContent = includeBare ? 'Nues-propriétés comptées dans le total' : 'Nues-propriétés non comptées dans le total';
  $('#bareToggle').setAttribute('aria-pressed', String(includeBare));
  const gainC = t.investedBase ? { d: t.gain, p: t.gain / t.investedBase } : null;
  $('#heroChanges').innerHTML = anyMasked() ? '<p class="muted" style="grid-column:1/-1;margin:0">Montants masqués.</p>' : chgBox('Plus-value depuis l’achat', gainC, true) + chgBox('Sur 1 mois', ownerFilter === 'all' ? changeOver(1, t.net) : null) + chgBox('Sur 1 an', ownerFilter === 'all' ? changeOver(12, t.net) : null);
  $('#heroSplit').textContent = t.debts && !anyMasked() ? `Actifs ${money(t.gross)} · Dettes ${money(t.debts)}` : '';
  renderAlloc(t); renderGroups(t); renderExtras(t, ownerFilter === 'all' ? items : items.filter(inFilter)); drawChart(); renderSync();
  maybeSnapshot(tAll);
}

function renderSync() {
  const el = $('#syncInfo'); if (!el) return;
  const parts = [];
  if (store?.mode === 'local') parts.push('Mode démo, données sur cet appareil');
  else if (meta.lastRun) parts.push('Cours du ' + frDateTime(meta.lastRun));
  el.textContent = parts.join(' · ');
}

const anyMasked = () => mask.net || mask.fin || mask.immo;
const isM = (type) => mask.net || (type === 'realestate' || type === 'loan' ? mask.immo : mask.fin);
const M = (s, type) => (type === undefined ? anyMasked() : isM(type)) ? '•••• €' : s;
function donut(parts, center, sub) {
  const tot = parts.reduce((s, p) => s + p.v, 0) || 1, R = 70, C = 2 * Math.PI * R;
  let off = 0;
  const segs = parts.map((p) => { const len = (p.v / tot) * C; const gap = parts.length > 1 ? Math.min(3, len / 3) : 0; const s = `<circle r="${R}" cx="90" cy="90" fill="none" stroke="${p.c}" stroke-width="26" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 90 90)"/>`; off += len; return s; }).join('');
  return `<svg viewBox="0 0 180 180" class="donut" role="img" aria-label="Répartition">${segs}<text x="90" y="88" text-anchor="middle" class="donut-v">${esc(center)}</text><text x="90" y="108" text-anchor="middle" class="donut-l">${center ? esc(sub) : ''}</text></svg>`;
}
function renderAlloc(t) {
  const rows = TYPE_ORDER.filter((k) => k !== 'loan' && (t.byType[k] || 0) > 0).map((k) => ({ k, v: t.byType[k] }));
  const tot = rows.reduce((s, r) => s + r.v, 0) || 1;
  $('#allocBar').innerHTML = donut(rows.map((r) => ({ v: r.v, c: COLORS[r.k] })), anyMasked() ? '' : money(tot), 'Actifs');
  $('#allocList').innerHTML = rows.map((r) => `<div class="alloc-row"><span class="dot" style="background:${COLORS[r.k]}"></span><span>${esc(TYPES[r.k].label)}</span><span class="num">${M(money(r.v), r.k)}</span><span class="pct num">${Math.round((r.v / tot) * 100)} %</span></div>`).join('')
    + (t.debts ? `<div class="alloc-row"><span class="dot" style="background:${COLORS.loan}"></span><span>Dettes</span><span class="num down">${M('−' + money(t.debts), 'loan')}</span><span class="pct"></span></div>` : '');
  $('#allocBar').closest('.card').hidden = !rows.length;
}

const FILTER_NAMES = { all: 'Tous', tom: 'Tom', armelle: 'Armelle', commun: 'Commun' };
document.addEventListener('click', (e) => { if (e.target.closest('#bareToggle')) { includeBare = !includeBare; try { localStorage.setItem('patrimoine-include-bare', includeBare ? '1' : '0'); } catch {} render(); } });
var ownerFilter = localStorage.getItem('patrimoine-owner-filter') || 'all';
const inFilter = (it) => ownerFilter === 'all' || ownerCls(it) === 'o-' + ownerFilter;
function paintFilter() { for (const b of document.querySelectorAll('[data-owner]')) { const on = b.dataset.owner === ownerFilter; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } }
document.querySelectorAll('[data-owner]').forEach((b) => b.addEventListener('click', () => {
  ownerFilter = b.dataset.owner; try { localStorage.setItem('patrimoine-owner-filter', ownerFilter); } catch {}
  paintFilter(); render();
}));
paintFilter();
function ownerName(it) {
  const o = (it.owner || '').trim().toLowerCase();
  if (o === 'tom' || o === 'thomas') return 'Tom';
  if (o === 'armelle') return 'Armelle';
  return 'Commun';
}
function ownerCls(it) { return 'o-' + ownerName(it).toLowerCase(); }
function itemSub(it) {
  const bits = [it.institution].filter(Boolean);
  if (!hasLines(it) && it.type !== 'loan' && it.valueDate && daysAgo(it.valueDate) > 45) bits.push(`<span class="stale">valeur du ${esc(frDate(it.valueDate))}</span>`);
  return `<span class="chip ${ownerCls(it)}">${esc(ownerName(it))}</span>` + bits.map((b) => (b.startsWith('<span') ? b : esc(b))).join(' · ');
}

function renderGroups(t) {
  const list = active().filter(inFilter);
  $('#empty').hidden = list.length > 0;
  if (!list.length) {
    $('#empty').innerHTML = `<h2>Aucun élément pour l'instant</h2><p class="muted">Ajoutez un premier compte, placement, bien ou crédit.</p><div class="types">${TYPE_ORDER.map((k) => `<button class="btn small" data-new="${k}">${esc(TYPES[k].one)}</button>`).join('')}</div>`;
  }
  $('#groups').innerHTML = TYPE_ORDER.map((k) => {
    const g = list.filter((i) => i.type === k).sort((a, b) => Math.abs(t.byItem[b.id]) - Math.abs(t.byItem[a.id]));
    if (!g.length) return '';
    const gi = groupInv()[k];
    const yearly = k === 'savings' ? g.reduce((s, it) => s + interest(it), 0) : 0;
    const iline = yearly && !isM(k) ? `<div class="item-sub" style="padding:0 6px 8px">Intérêts estimés ${money(yearly)} par an (${money(yearly / 12)} par mois)</div>` : '';
    const gline = iline + (gi != null && !isM(k) ? `<div class="item-sub" style="padding:0 6px 8px">Investi ${money(gi)} au total · <span class="${cls(t.byType[k] - gi)}">${signed(t.byType[k] - gi)} (${pctF.format((t.byType[k] - gi) / gi)})</span> depuis l’achat</div>` : '');
    return `<section class="group"><div class="group-head"><h3>${esc(TYPES[k].label)}</h3><span class="num ${k === 'loan' ? 'down' : ''}">${M(money(t.byType[k]), k)}</span></div>${gline}<div class="items">${k === 'crypto' && g.length > 1 ? `<button class="item item-all" data-allcrypto><span class="item-name">Toutes mes cryptos</span><span class="item-val num">${M(money(t.byType[k]), k)}</span><span class="item-sub">${g.map((x) => esc(x.name)).join(' + ')}</span><span class="item-chg num"></span></button>` : ''}${(k === 'realestate' ? [g.filter((x) => !isBare(x)), g.filter(isBare)] : [g]).map((sub, si) => (k === 'realestate' && sub.length ? `<div class="sub-head">${si === 0 ? 'Détenu' : `Nue-propriété, héritage à venir${includeBare ? '' : ' (non compté)'}`}</div>` : '') + sub.map((it) => {
      const v = t.byItem[it.id] ?? itemValue(it, prices), inv = groupInv()[it.type] != null ? null : itemInvested(it);
      let chg = '';
      if (inv !== null) { const d = v - inv; chg = `<span class="${cls(d)}">${signed(d)}${inv ? ' · ' + pctF.format(d / inv) : ''}</span>`; }
      else { const c = changeOver(1, v, it.id); if (c && Math.abs(c.d) >= 1) chg = `<span class="${it.type === 'loan' ? (c.d > 0 ? 'up' : 'down') : cls(c.d)}">${signed(c.d)} sur 1 mois</span>`; }
      return `<button class="item has-logo ${ownerCls(it)}" data-open="${esc(it.id)}">${logoFor(it)}<span class="item-name">${esc(it.name)}</span><span class="item-val num">${M(money(v), it.type)}</span><span class="item-sub">${itemSub(it)}</span><span class="item-chg num">${isM(it.type) ? '' : chg}</span></button>`;
    }).join('')).join('')}</div></section>`;
  }).join('');
}

/* ---------- Graphique ---------- */
function chartData() {
  const t = computeTotals(items, prices, new Date(), groupInv()), today = localISO();
  let pts = snaps.filter((s) => s.date !== today).map((s) => ({ date: s.date, v: s.net }));
  if (items.length) pts.push({ date: today, v: t.net });
  const from = { '1M': shiftISO(1), '6M': shiftISO(6), '1A': shiftISO(12), ALL: '0000' }[period];
  return pts.filter((p) => p.date >= from);
}
function drawChart() {
  const svg = $('#chart'), W = svg.clientWidth, H = svg.clientHeight;
  if (!W || !H) return;
  const pts = chartData();
  $('#chartNote').textContent = pts.length < 2 ? 'La courbe se construit d’elle-même, un point par jour à partir d’aujourd’hui.' : '';
  if (!pts.length) { svg.innerHTML = ''; return; }
  const t0 = new Date(pts[0].date + 'T12:00:00').getTime(), t1 = new Date(pts.at(-1).date + 'T12:00:00').getTime();
  let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
  const pad = (hi - lo) * 0.15 || Math.abs(hi) * 0.05 || 1; lo -= pad; hi += pad;
  const top = 34, bot = 24;
  const x = (d) => (t1 === t0 ? W / 2 : ((new Date(d + 'T12:00:00').getTime() - t0) / (t1 - t0)) * W);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bot);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const area = pts.length > 1 ? `${line}L${W},${H - bot}L0,${H - bot}Z` : '';
  const k = (v) => (Math.abs(hi) >= 1e6 ? (v / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' M€' : (v / 1e3).toLocaleString('fr-FR', { maximumFractionDigits: hi - lo < 2e4 ? 1 : 0 }) + ' k€');
  const grid = [0.25, 0.75].map((f) => { const v = lo + (hi - lo) * (1 - f) ; const yy = top + f * (H - top - bot); return `<line x1="0" x2="${W}" y1="${yy}" y2="${yy}" stroke="currentColor" opacity=".12"/><text x="${W - 8}" y="${yy - 5}" text-anchor="end" font-size="11" fill="currentColor" opacity=".55">${esc(k(v))}</text>`; }).join('');
  const lab = W > 360 ? `<text x="8" y="${H - 6}" font-size="11" fill="currentColor" opacity=".55">${esc(frDate(pts[0].date))}</text><text x="${W - 8}" y="${H - 6}" font-size="11" text-anchor="end" fill="currentColor" opacity=".55">Aujourd’hui</text>` : '';
  svg.innerHTML = `<defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#ff4a1c" stop-opacity=".9"/><stop offset="1" stop-color="#ff4a1c" stop-opacity=".25"/></linearGradient></defs>${grid}${area ? `<path d="${area}" fill="url(#ga)"/>` : ''}<path d="${line}" fill="none" stroke="#ff4a1c" stroke-width="2.5" stroke-linejoin="round"/>${pts.length === 1 ? `<circle cx="${x(pts[0].date)}" cy="${y(pts[0].v)}" r="5" fill="#ff4a1c"/>` : ''}${lab}<line id="cx" y1="${top - 6}" y2="${H - bot}" stroke="currentColor" opacity="0"/>`;
  svg.onpointermove = svg.onpointerdown = (e) => {
    const r = svg.getBoundingClientRect(), px = e.clientX - r.left;
    let best = pts[0]; for (const p of pts) if (Math.abs(x(p.date) - px) < Math.abs(x(best.date) - px)) best = p;
    const tip = $('#chartTip'), cx = x(best.date);
    tip.hidden = false; tip.textContent = `${frDate(best.date)} · ${money(best.v)}`;
    tip.style.left = Math.min(Math.max(cx, 80), W - 80) + 'px';
    const l = svg.querySelector('#cx'); l.setAttribute('x1', cx); l.setAttribute('x2', cx); l.setAttribute('opacity', '.35');
  };
  svg.onpointerleave = () => { $('#chartTip').hidden = true; svg.querySelector('#cx')?.setAttribute('opacity', '0'); };
}
function setChartOpen(open) {
  $('#chartBody').hidden = !open; $('#chartToggle').setAttribute('aria-expanded', String(open));
  $('#chartToggle .fold-hint').textContent = open ? 'Masquer' : 'Afficher';
  try { localStorage.setItem('patrimoine-chart-open', open ? '1' : '0'); } catch {}
  if (open) requestAnimationFrame(drawChart);
}
$('#chartToggle').addEventListener('click', () => setChartOpen($('#chartBody').hidden));
function setGainOpen(open) {
  $('#gainBody').hidden = !open; $('#gainToggle').setAttribute('aria-expanded', String(open));
  $('#gainToggle .fold-hint').textContent = open ? 'Masquer' : 'Afficher';
  try { localStorage.setItem('patrimoine-gain-open', open ? '1' : '0'); } catch {}
}
$('#gainToggle').addEventListener('click', () => setGainOpen($('#gainBody').hidden));
setGainOpen(localStorage.getItem('patrimoine-gain-open') === '1');
const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
var mask = (() => { try { return { net: false, fin: false, immo: false, ...JSON.parse(localStorage.getItem('patrimoine-mask') || '{}') }; } catch { return { net: false, fin: false, immo: false }; } })();
function paintMaskBtns() { for (const b of document.querySelectorAll('[data-mask]')) { const on = !!mask[b.dataset.mask]; b.setAttribute('aria-pressed', String(on)); b.innerHTML = on ? EYE_OFF : EYE; } }
document.querySelectorAll('[data-mask]').forEach((b) => b.addEventListener('click', () => {
  mask[b.dataset.mask] = !mask[b.dataset.mask];
  try { localStorage.setItem('patrimoine-mask', JSON.stringify(mask)); } catch {}
  paintMaskBtns(); render();
}));
paintMaskBtns();
setChartOpen(localStorage.getItem('patrimoine-chart-open') === '1');
const chartRO = new ResizeObserver(() => drawChart()); chartRO.observe($('#chartFig'));
$('#periodSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-p]'); if (!b) return;
  period = b.dataset.p; for (const x of $('#periodSeg').children) x.classList.toggle('on', x === b); drawChart();
});

/* ---------- Panneaux ---------- */
let sheetStack = [];
function openSheet(title, html, onMount, back) {
  if (!back) sheetStack = [];
  $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html; $('#sheetWrap').hidden = false;
  $('#sheetBack').style.visibility = back ? 'visible' : 'hidden'; $('#sheetBack').onclick = back || null;
  $('#sheetBody').insertAdjacentHTML('beforeend', '<div class="actions"><button class="btn ghost" type="button" data-close>Fermer</button></div>');
  $('#sheetBody').scrollTop = 0; onMount && onMount($('#sheetBody'));
}
function closeSheet() { $('#sheetWrap').hidden = true; $('#sheetBody').innerHTML = ''; }
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheetBody').addEventListener('click', (e) => { if (e.target.closest('[data-close]')) closeSheet(); });
let swipeY = null;
$('.sheet-head').addEventListener('touchstart', (e) => { swipeY = e.touches[0].clientY; }, { passive: true });
$('.sheet-head').addEventListener('touchend', (e) => { if (swipeY !== null && e.changedTouches[0].clientY - swipeY > 60) closeSheet(); swipeY = null; });
$('#sheetWrap').addEventListener('click', (e) => { if (e.target === $('#sheetWrap')) closeSheet(); });

document.addEventListener('click', (e) => {
  if (e.target.closest('[data-allcrypto]')) return openAllCrypto();
  const o = e.target.closest('[data-open]'); if (o) return openDetail(o.dataset.open);
  const n = e.target.closest('[data-new]'); if (n) return openEdit({ type: n.dataset.new });
});
$('#addBtn').addEventListener('click', () => openSheet('Ajouter', `<div class="choice">${TYPE_ORDER.map((k) => `<button class="btn" data-new="${k}">${esc(TYPES[k].one)}</button>`).join('')}</div>`));

/* ---------- Détail d'un élément ---------- */
const SORTS = [['value', 'Valeur'], ['az', 'A → Z'], ['gain', 'Plus-value €'], ['pct', 'Plus-value %']];
let lineSort = localStorage.getItem('patrimoine-line-sort') || 'value';
function linesHtml(it) {
  const rows = it.holdings.map((h) => {
    const hp = holdingPrice(h, prices), hv = holdingValue(h, prices), pru = num(h.pru), q = num(h.qty) || 0;
    const g = pru !== null ? hv - pru * q : null;
    const gp = g !== null && pru ? g / (pru * q || 1) : null;
    const p = prices[priceKey(h)];
    const name = h.label || h.code || '';
    const d24 = h.kind === 'crypto' && p && hp.source === 'auto' && p.change24h != null ? p.change24h / 100 : null;
    const hide = isM(it.type);
    const stat = (l, v, c = '') => `<div class="st"><div class="st-l">${l}</div><div class="st-v num ${c}">${v}</div></div>`;
    const src = hp.source === 'auto' ? '' : ' <span class="stale">(' + esc(hp.source) + ')</span>';
    const html = `<div class="line line2"><div class="line-top"><span class="item-name">${coinLogo(h)}${esc(name)}</span><span class="num item-val">${M(money(hv, 2), it.type)}</span></div>
        <div class="stats">
          ${stat('Quantité', hide ? '••••' : esc(qtyF(q)))}
          ${stat('Prix actuel', priceF(hp.price) + src)}
          ${stat('Prix moyen', pru !== null ? priceF(pru) : '<span class="muted">à saisir</span>')}
          ${stat('Gain ou perte', g !== null ? (gp !== null ? pctF.format(gp) : '') + (hide ? '' : '<br><span class="tiny">' + signed(g) + '</span>') : '–', g !== null ? cls(g) : '')}
        </div>
        ${d24 !== null || p?.error || (h.kind !== 'crypto' && h.code) ? `<div class="item-sub">${d24 !== null ? `<span class="${cls(d24)}">${pctF.format(d24)} sur 24 h</span>` : ''}${h.kind !== 'crypto' && h.code ? (d24 !== null ? ' · ' : '') + esc(h.code) : ''}${p?.error ? ' · <span class="stale">cours introuvable</span>' : ''}</div>` : ''}</div>`;
    return { name, hv, g, gp, d24, html };
  });
  const last = (x) => (x === null ? -Infinity : x);
  const by = {
    value: (a, b) => b.hv - a.hv,
    az: (a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
    gain: (a, b) => last(b.g) - last(a.g) || b.hv - a.hv,
    pct: (a, b) => last(b.gp) - last(a.gp) || b.hv - a.hv,
    d24: (a, b) => last(b.d24) - last(a.d24) || b.hv - a.hv,
  }[lineSort] || ((a, b) => b.hv - a.hv);
  const sorted = rows.sort(by);
  const noGain = (lineSort === 'gain' || lineSort === 'pct') && rows.every((r) => r.g === null);
  return (noGain ? '<p class="help">Aucun prix d’achat renseigné sur ces lignes, la plus-value ligne par ligne n’est pas calculable.</p>' : '') + sorted.map((r) => r.html).join('');
}

/* ---------- Toutes les cryptos réunies ---------- */
function openAllCrypto() { return withCur(true, openAllCryptoInner); }
function openAllCryptoInner() {
  const wallets = active().filter(inFilter).filter((i) => i.type === 'crypto');
  const map = new Map();
  let cash = 0;
  for (const w of wallets) {
    cash += num(w.cash) || 0;
    for (const h of w.holdings || []) {
      const base = String(h.label || h.code || '').replace(/\s*\(staké\)\s*$/i, '');
      const key = h.code ? 'c:' + h.code.toLowerCase() : 'l:' + base.toLowerCase();
      const q = num(h.qty) || 0, pru = num(h.pru);
      const m = map.get(key) || { id: key, kind: 'crypto', code: h.code || '', label: base, qty: 0, cost: 0, costQty: 0, missing: false, manualPrice: h.manualPrice ?? null, where: new Set() };
      m.qty += q; m.where.add(w.name);
      if (pru !== null) { m.cost += pru * q; m.costQty += q; } else if (q > 0) m.missing = true;
      if (m.manualPrice == null && h.manualPrice != null) m.manualPrice = h.manualPrice;
      map.set(key, m);
    }
  }
  const holdings = [...map.values()].map((m) => ({ id: m.id, kind: 'crypto', code: m.code, label: m.label, qty: m.qty, manualPrice: m.manualPrice, pru: !m.missing && m.costQty ? m.cost / m.costQty : null }));
  const fake = { id: 'all-crypto', type: 'crypto', name: 'Toutes mes cryptos', holdings };
  const value = holdings.reduce((s, h) => s + holdingValue(h, prices), 0) + cash;
  const known = holdings.filter((h) => h.pru !== null);
  const costKnown = known.reduce((s, h) => s + h.pru * h.qty, 0), valKnown = known.reduce((s, h) => s + holdingValue(h, prices), 0);
  const gi = groupInv().crypto;
  const hide = isM('crypto');
  const row = (k, val, c = '') => `<dt>${esc(k)}</dt><dd class="num ${c}">${val}</dd>`;
  let kv = row('Portefeuilles', esc(wallets.map((w) => w.name).join(', ')));
  kv += row('Nombre de cryptos', String(holdings.filter((h) => h.qty > 0).length));
  if (cash) kv += row('Liquidités non investies', hide ? '••••' : money(cash, 2));
  if (gi != null && ownerFilter === 'all') kv += row('Total investi (versé)', hide ? '••••' : money(gi)) + row('Depuis le début', `${hide ? '' : signed(value - gi) + ' '}(${pctF.format((value - gi) / gi)})`, cls(value - gi));
  if (costKnown) kv += row('Prix d’achat des lignes', hide ? '••••' : money(costKnown)) + row('Gain ou perte des lignes', `${hide ? '' : signed(valKnown - costKnown) + ' '}(${pctF.format((valKnown - costKnown) / costKnown)})`, cls(valKnown - costKnown));
  const html = `${curSeg()}<div class="muted">Kraken, Ledger et Best Wallet additionnés</div>
    <div class="big">${M(money(value), 'crypto')}</div>
    <dl class="kv">${kv}</dl>
    <div class="row between section-t"><span>Lignes</span></div>
    <div class="seg sort-seg" id="sortSeg">${SORTS.concat([['d24', 'Sur 24 h']]).map(([k, l]) => `<button type="button" data-sort="${k}" class="${k === lineSort ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="lines" id="linesBox">${linesHtml(fake)}</div>
    <p class="help">« Gain ou perte des lignes » compare la valeur actuelle au prix moyen d’achat de chaque crypto. « Depuis le début » compare tout ce que vous avez versé à la valeur actuelle, euros non investis compris.</p>`;
  openSheet('Toutes mes cryptos', html, (b) => {
    b.querySelector('#sortSeg').addEventListener('click', (e) => {
      const s = e.target.closest('[data-sort]'); if (!s) return;
      lineSort = s.dataset.sort; try { localStorage.setItem('patrimoine-line-sort', lineSort); } catch {}
      for (const x of b.querySelector('#sortSeg').children) x.classList.toggle('on', x === s);
      b.querySelector('#linesBox').innerHTML = withCur(true, () => linesHtml(fake));
    });
    bindCur(b, openAllCrypto);
  });
}

function openDetail(id) { const it0 = items.find((i) => i.id === id); return withCur(it0?.type === 'crypto', () => openDetailInner(id)); }
function openDetailInner(id) {
  const it = items.find((i) => i.id === id); if (!it) return;
  const v = itemValue(it, prices), inv = groupInv()[it.type] != null ? null : itemInvested(it), ty = TYPES[it.type];
  const c1 = changeOver(1, v, id), c12 = changeOver(12, v, id);
  const row = (k, val, c = '') => `<dt>${esc(k)}</dt><dd class="num ${c}">${val}</dd>`;
  let kv = '';
  if (inv !== null) kv += row(it.type === 'realestate' ? 'Prix d’achat' : 'Investi', money(inv)) + row('Depuis l’achat', `${signed(v - inv)}${inv ? ' (' + pctF.format((v - inv) / inv) + ')' : ''}`, cls(v - inv));
  if (c1) kv += row('Sur 1 mois' + (c1.since ? ' (depuis le ' + frDate(c1.since) + ')' : ''), signed(c1.d), it.type === 'loan' ? '' : cls(c1.d));
  if (c12 && !c12.since) kv += row('Sur 1 an', signed(c12.d), it.type === 'loan' ? '' : cls(c12.d));
  if (it.type === 'loan') {
    kv += row('Capital restant dû estimé', money(loanOutstanding(it), 2));
    if (it.outstandingDate) kv += row('Dernier relevé', `${money(num(it.outstanding), 2)} au ${esc(frDate(it.outstandingDate))}`);
    if (num(it.rate) !== null) kv += row('Taux', esc(String(it.rate).replace('.', ',')) + ' %');
    if (num(it.monthly)) kv += row('Mensualité', money(num(it.monthly), 2));
    if (it.endDate) kv += row('Fin', esc(frDate(it.endDate)));
  }
  const linked = items.find((x) => x.id === it.linkedId || x.linkedId === it.id);
  if (linked) kv += row(linked.type === 'loan' ? 'Valeur nette du crédit' : 'Bien financé', linked.type === 'loan' ? money(v + itemValue(linked, prices)) : esc(linked.name));
  if (!hasLines(it) && it.valueDate && it.type !== 'loan') kv += row('Valeur au', esc(frDate(it.valueDate)));
  if (it.purchaseDate) kv += row(it.type === 'realestate' ? 'Acheté le' : 'Ouvert le', esc(frDate(it.purchaseDate)));
  if (it.type === 'savings' && num(it.rate)) kv += row('Taux', esc(String(it.rate).replace('.', ',')) + ' %') + row('Intérêts estimés par an', money(interest(it)));
  const ms = milestone(it);
  if (ms) kv += row(`Cap des ${ms.years} ans`, ms.missing ? '<span class="stale">date d’ouverture à saisir</span>' : `${esc(frDate(ms.date))} (${esc(untilText(ms.days))})`, ms.done ? 'up' : '');
  if (num(it.cash)) kv += row(it.type === 'av' ? 'Fonds euros et liquidités' : 'Liquidités', money(num(it.cash), 2));

  let lines = '';
  if (hasLines(it)) {
    lines = `<div class="row between section-t"><span>Lignes</span></div>
      <div class="seg sort-seg" id="sortSeg">${SORTS.concat(it.type === 'crypto' ? [['d24', 'Sur 24 h']] : []).map(([k, l]) => `<button type="button" data-sort="${k}" class="${k === lineSort ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="lines" id="linesBox">${linesHtml(it)}</div>`;
  }
  const quick = !hasLines(it) ? `<div class="section-t">Mise à jour rapide</div>
    <form id="quickForm" class="h-edit"><div class="grid2">
      <label>${it.type === 'loan' ? 'Capital restant dû' : 'Nouvelle valeur'}<input id="qVal" inputmode="decimal" placeholder="${esc(it.type === 'loan' ? it.outstanding ?? '' : it.value ?? '')}"></label>
      <label>Date<input id="qDate" type="date" value="${localISO()}"></label></div>
      <button class="btn primary">Enregistrer</button></form>` : '';
  const html = `${it.type === 'crypto' ? curSeg() : ''}<div class="muted">${esc(ty.one)}${it.institution ? ' · ' + esc(it.institution) : ''}${it.owner ? ' · ' + esc(it.owner) : ''}</div>
    <div class="big ${it.type === 'loan' ? 'down' : ''}">${money(v)}</div>
    ${kv ? `<dl class="kv">${kv}</dl>` : ''}${lines}${quick}
    ${it.notes ? `<div class="section-t">Notes</div><p>${esc(it.notes)}</p>` : ''}
    ${it.updatedAt ? `<p class="help">Modifié le ${esc(frDateTime(it.updatedAt))}${it.updatedBy ? ' par ' + esc(it.updatedBy) : ''}</p>` : ''}
    <div class="actions"><button class="btn primary" id="editBtn">Modifier</button></div>`;
  openSheet(it.name, html, (b) => {
    b.querySelector('#editBtn').onclick = () => openEdit(it, () => openDetail(id));
    b.querySelector('#sortSeg')?.addEventListener('click', (e) => {
      const s = e.target.closest('[data-sort]'); if (!s) return;
      lineSort = s.dataset.sort; try { localStorage.setItem('patrimoine-line-sort', lineSort); } catch {}
      for (const x of b.querySelector('#sortSeg').children) x.classList.toggle('on', x === s);
      b.querySelector('#linesBox').innerHTML = withCur(it.type === 'crypto', () => linesHtml(it));
    });
    if (it.type === 'crypto') bindCur(b, () => openDetail(id));
    const qf = b.querySelector('#quickForm');
    if (qf) qf.onsubmit = async (e) => {
      e.preventDefault();
      const val = num(b.querySelector('#qVal').value), d = b.querySelector('#qDate').value || localISO();
      if (val === null) return toast('Saisissez un montant');
      const upd = it.type === 'loan' ? { ...it, outstanding: val, outstandingDate: d } : { ...it, value: val, valueDate: d };
      await store.saveItem(upd); toast('Enregistré'); openDetail(id);
    };
  });
}

/* ---------- Formulaire ---------- */
const field = (id, label, val, attrs = '') => `<label>${esc(label)}<input id="${id}" value="${esc(val ?? '')}" ${attrs}></label>`;
const money$ = (id, label, val) => field(id, label, val, 'inputmode="decimal" autocomplete="off"');
const date$ = (id, label, val) => field(id, label, val, 'type="date"');

function openEdit(src, back) {
  const it = JSON.parse(JSON.stringify(src)); const ty = TYPES[it.type];
  it.holdings = it.holdings || [];
  if (!it.owner) it.owner = 'Commun';
  const owners = [...new Set(['Commun', ...items.map((i) => i.owner).filter(Boolean)])];
  const linkable = items.filter((x) => x.id !== it.id && (it.type === 'loan' ? x.type === 'realestate' : x.type === 'loan'));
  let specific = '';
  if (['bank', 'savings', 'other'].includes(it.type)) specific = `<div class="grid2">${money$('fValue', 'Solde / valeur (€)', it.value)}${date$('fValueDate', 'Au', it.valueDate || localISO())}</div>` + (it.type === 'savings' ? `<div class="grid2">${money$('fRate', 'Taux annuel (%)', it.rate)}<span></span></div>` : '') + (it.type === 'other' ? `<div class="grid2">${money$('fInvested', 'Prix d’achat (€)', it.invested)}${date$('fPurchase', 'Date d’achat', it.purchaseDate)}</div>` : '');
  if (ty.lines) specific = `<div class="grid2">${money$('fInvested', it.type === 'crypto' ? 'Total investi (€)' : 'Versements nets (€)', it.invested)}${date$('fPurchase', 'Date d’ouverture', it.purchaseDate)}</div>
    <p class="help">Laissez « investi » vide pour utiliser le prix de revient des lignes.</p>
    ${money$('fCash', it.type === 'av' ? 'Fonds euros et liquidités (€)' : it.type === 'crypto' ? 'Euros non investis sur la plateforme (€)' : 'Liquidités (€)', it.cash)}
    <div class="section-t">Lignes</div><div id="hList"></div>
    <button type="button" class="btn small" id="hAdd">+ Ajouter une ligne</button>
    <div class="section-t">Sans détail des lignes</div>
    <div class="grid2">${money$('fValue', 'Valeur totale (€)', it.value)}${date$('fValueDate', 'Au', it.valueDate || localISO())}</div>
    <p class="help">Utilisé uniquement s’il n’y a aucune ligne.</p>`;
  if (it.type === 'realestate') specific = `<div class="grid2">${money$('fValue', 'Estimation actuelle (€)', it.value)}${date$('fValueDate', 'Estimée le', it.valueDate || localISO())}</div>
    <div class="grid2">${money$('fInvested', 'Prix d’achat frais inclus (€)', it.invested)}${date$('fPurchase', 'Date d’achat', it.purchaseDate)}</div>`;
  if (it.type === 'loan') specific = `<div class="grid2">${money$('fOut', 'Capital restant dû (€)', it.outstanding)}${date$('fOutDate', 'Au', it.outstandingDate || localISO())}</div>
    <div class="grid2">${money$('fRate', 'Taux annuel (%)', it.rate)}${money$('fMonthly', 'Mensualité hors assurance (€)', it.monthly)}</div>
    ${date$('fEnd', 'Date de fin', it.endDate)}
    <p class="help">Avec le taux et la mensualité, le capital restant dû baisse automatiquement chaque mois.</p>`;
  const link = linkable.length ? `<label>${it.type === 'loan' ? 'Bien financé' : 'Crédit associé'}<select id="fLink"><option value="">Aucun</option>${linkable.map((x) => `<option value="${esc(x.id)}" ${x.id === it.linkedId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : '';
  const html = `<form id="editForm" novalidate>
    ${field('fName', 'Nom', it.name, 'required autocomplete="off"')}
    <div class="grid2">${field('fInst', it.type === 'realestate' ? 'Ville / adresse' : it.type === 'crypto' ? 'Plateforme / portefeuille' : 'Établissement', it.institution, 'autocomplete="off"')}
    <label>Titulaire<input id="fOwner" list="ownersL" value="${esc(it.owner)}"><datalist id="ownersL">${owners.map((o) => `<option value="${esc(o)}">`).join('')}</datalist></label></div>
    ${specific}${link}
    ${it.id ? `<label class="row" style="color:var(--ink)"><input type="checkbox" id="fArch" style="width:22px;min-height:22px" ${it.archived ? 'checked' : ''}> Archivé (compte clôturé, bien vendu, crédit soldé)</label>` : ''}
    <label>Notes<textarea id="fNotes">${esc(it.notes || '')}</textarea></label>
    <p id="fMsg" class="msg"></p>
    <div class="actions"><button class="btn primary" type="submit">Enregistrer</button>${it.id ? '<button class="btn danger" type="button" id="fDel">Supprimer</button>' : ''}</div>
  </form>`;
  openSheet(it.id ? 'Modifier' : TYPES[it.type].one, html, (b) => {
    const hList = b.querySelector('#hList');
    const renderH = () => {
      if (!hList) return;
      hList.innerHTML = it.holdings.map((h, i) => holdingEditor(h, i, it.type === 'crypto')).join('') || '<p class="help">Aucune ligne.</p>';
    };
    renderH();
    const readH = () => { if (!hList) return; hList.querySelectorAll('[data-h]').forEach((el) => { const h = it.holdings[+el.dataset.i]; h[el.dataset.h] = el.value.trim(); }); };
    b.querySelector('#hAdd')?.addEventListener('click', () => { readH(); it.holdings.push({ id: newId(), kind: it.type === 'crypto' ? 'crypto' : 'isin', code: '', label: '', qty: '', pru: '' }); renderH(); hList.lastElementChild?.querySelector('input')?.focus(); });
    hList?.addEventListener('click', (e) => {
      const del = e.target.closest('[data-hdel]');
      if (del) { readH(); it.holdings.splice(+del.dataset.hdel, 1); renderH(); return; }
      const pick = e.target.closest('[data-pick]');
      if (pick) { readH(); const h = it.holdings[+pick.dataset.i]; h.code = pick.dataset.pick; h.label = h.label || pick.dataset.name; renderH(); }
    });
    hList?.addEventListener('input', (e) => {
      const el = e.target; if (el.dataset.h !== 'search') return;
      clearTimeout(el._t); el._t = setTimeout(() => cgSearch(el.value, hList.querySelector(`#res${el.dataset.i}`), el.dataset.i), 350);
    });
    const del = b.querySelector('#fDel');
    if (del) del.onclick = async () => {
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Confirmer la suppression'; return; }
      await store.deleteItem(it.id); closeSheet(); toast('Supprimé');
    };
    b.querySelector('#editForm').onsubmit = async (e) => {
      e.preventDefault(); readH();
      const g = (id) => b.querySelector('#' + id)?.value.trim();
      const out = { ...it, name: g('fName'), institution: g('fInst'), owner: g('fOwner') || 'Commun', notes: g('fNotes') };
      out.archived = !!b.querySelector('#fArch')?.checked;
      if (!out.name) { b.querySelector('#fMsg').textContent = 'Indiquez un nom.'; return; }
      const set = (k, id, isNum = true) => { const el = b.querySelector('#' + id); if (!el) return; const v = el.value.trim(); out[k] = v === '' ? null : isNum ? num(v) : v; };
      set('value', 'fValue'); set('valueDate', 'fValueDate', false); set('invested', 'fInvested'); set('purchaseDate', 'fPurchase', false); set('cash', 'fCash');
      set('outstanding', 'fOut'); set('outstandingDate', 'fOutDate', false); set('rate', 'fRate'); set('monthly', 'fMonthly'); set('endDate', 'fEnd', false);
      set('linkedId', 'fLink', false);
      out.holdings = (it.holdings || []).filter((h) => h.code || h.label).map((h) => ({ id: h.id || newId(), kind: h.kind, code: (h.code || '').trim(), label: h.label || '', ticker: h.ticker || '', qty: num(h.qty), pru: num(h.pru), manualPrice: num(h.manualPrice), manualPriceDate: num(h.manualPrice) !== null ? (h.manualPriceDate || localISO()) : null }));
      if (!TYPES[out.type].lines) delete out.holdings;
      const bad = (out.holdings || []).find((h) => h.kind === 'isin' && h.code && !/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(h.code.toUpperCase()) && !h.ticker);
      if (bad) { b.querySelector('#fMsg').textContent = `ISIN « ${bad.code} » non reconnu. Vérifiez-le ou renseignez un ticker.`; return; }
      if (out.holdings) out.holdings.forEach((h) => { if (h.kind === 'isin') h.code = h.code.toUpperCase(); });
      if (!out.createdAt) out.createdAt = new Date().toISOString();
      const id = await store.saveItem(out);
      toast('Enregistré'); if (out.type === 'crypto') setTimeout(() => refreshCrypto(true), 500);
      openDetail(id);
    };
  }, back);
}

function holdingEditor(h, i, crypto) {
  const inp = (k, label, attrs = '') => `<label>${esc(label)}<input data-h="${k}" data-i="${i}" value="${esc(h[k] ?? '')}" ${attrs}></label>`;
  if (crypto) return `<div class="h-edit">
    <div class="grid2">${inp('label', 'Nom (ex. Bitcoin)', 'autocomplete="off"')}${inp('code', 'Identifiant CoinGecko', 'autocomplete="off" autocapitalize="none" placeholder="bitcoin"')}</div>
    <label>Rechercher une crypto<input data-h="search" data-i="${i}" placeholder="btc, ethereum…" autocomplete="off"></label>
    <div class="search-res" id="res${i}"></div>
    <div class="grid3">${inp('qty', 'Quantité', 'inputmode="decimal"')}${inp('pru', 'Prix moyen d’achat (€)', 'inputmode="decimal"')}${inp('manualPrice', 'Cours manuel (€)', 'inputmode="decimal"')}</div>
    <button type="button" class="link" data-hdel="${i}">Retirer cette ligne</button></div>`;
  return `<div class="h-edit">
    <div class="grid2">${inp('code', 'ISIN', 'autocomplete="off" autocapitalize="characters" placeholder="FR0010315770"')}${inp('label', 'Libellé', 'autocomplete="off"')}</div>
    <div class="grid3">${inp('qty', 'Parts', 'inputmode="decimal"')}${inp('pru', 'PRU (€)', 'inputmode="decimal"')}${inp('manualPrice', 'Cours manuel (€)', 'inputmode="decimal"')}</div>
    ${inp('ticker', 'Ticker Yahoo (facultatif, si l’ISIN n’est pas trouvé)', 'autocomplete="off" autocapitalize="characters" placeholder="CW8.PA"')}
    <button type="button" class="link" data-hdel="${i}">Retirer cette ligne</button></div>`;
}

async function cgSearch(q, box, i) {
  if (!box) return;
  if (q.trim().length < 2) { box.innerHTML = ''; return; }
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/search?query=' + encodeURIComponent(q.trim()));
    const j = await r.json();
    box.innerHTML = (j.coins || []).slice(0, 6).map((c) => `<button type="button" data-pick="${esc(c.id)}" data-name="${esc(c.name)}" data-i="${i}">${esc(c.name)} <span class="muted">${esc(c.symbol)} · ${esc(c.id)}</span></button>`).join('') || '<p class="help">Aucun résultat.</p>';
  } catch { box.innerHTML = '<p class="help">Recherche indisponible, saisissez l’identifiant à la main.</p>'; }
}

/* ---------- Réglages ---------- */
$('#settingsBtn').addEventListener('click', openSettings);
function openSettings() {
  const errs = (meta.errors || []);
  const html = `<dl class="kv">
      <dt>Compte</dt><dd>${esc(store.currentEmail())}</dd>
      <dt>Dernière mise à jour des cours</dt><dd>${meta.lastRun ? esc(frDateTime(meta.lastRun)) : 'jamais'}</dd>
      <dt>Points d’historique</dt><dd>${snaps.length}</dd></dl>
    ${errs.length ? `<p class="help">Cours introuvables pour ${esc(errs.join(', '))}. Ajoutez un ticker Yahoo ou un cours manuel sur ces lignes.</p>` : ''}
    <div class="section-t">Total investi en crypto</div>
    <p class="help">Somme versée sur l’ensemble des portefeuilles crypto, utilisée pour la plus-value globale. Laisser vide pour un calcul portefeuille par portefeuille.</p>
    <form id="sInvForm" class="row"><input id="sInv" inputmode="decimal" value="${esc(settings.investedByType?.crypto ?? '')}"><button class="btn small">Enregistrer</button></form>
    <div class="section-t">Face ID</div>
    <p class="help">${lockOn() ? 'Face ID est demandé à chaque ouverture et après une minute en arrière-plan.' : 'Demander Face ID à chaque ouverture de l’app sur cet iPhone.'}</p>
    <button class="btn" id="sFace">${lockOn() ? 'Désactiver Face ID' : 'Activer Face ID'}</button>
    <div class="section-t">Données</div>
    <div class="actions" style="margin-top:4px"><button class="btn" id="sExport">Copier une sauvegarde</button><button class="btn" id="sImportBtn">Importer</button></div>
    <div id="importBox" hidden><label>Coller le contenu JSON<textarea id="sImport" rows="6"></textarea></label><button class="btn primary" id="sImportGo">Importer ces données</button></div>
    <p class="help">L’import ajoute ou remplace les éléments ayant le même identifiant, il ne supprime rien.</p>
    <div class="section-t">Archivés</div>
    <div id="archived"></div>
    ${store.mode !== 'local' ? '<div class="actions"><button class="btn" id="sOut">Se déconnecter</button></div>' : '<p class="help">Mode démo. Les données restent sur cet appareil tant que Firebase n’est pas configuré.</p>'}`;
  openSheet('Réglages', html, (b) => {
    b.querySelector('#sInvForm').onsubmit = async (e) => {
      e.preventDefault();
      const v = num(b.querySelector('#sInv').value);
      await store.saveSettings({ investedByType: { ...(settings.investedByType || {}), crypto: v } });
      toast('Enregistré');
    };
    b.querySelector('#sFace').onclick = async () => {
      if (lockOn()) { localStorage.removeItem(LOCK_KEY); toast('Face ID désactivé'); return openSettings(); }
      if (!window.PublicKeyCredential) return toast('Face ID n’est pas disponible dans ce navigateur');
      try { await enableFaceId(); toast('Face ID activé'); openSettings(); } catch { toast('Activation annulée'); }
    };
    b.querySelector('#sExport').onclick = async () => {
      const data = JSON.stringify({ exportedAt: new Date().toISOString(), items, snapshots: snaps }, null, 1);
      try { await navigator.clipboard.writeText(data); toast('Sauvegarde copiée'); } catch { b.querySelector('#importBox').hidden = false; b.querySelector('#sImport').value = data; toast('Copiez le texte affiché'); }
    };
    b.querySelector('#sImportBtn').onclick = () => { b.querySelector('#importBox').hidden = false; };
    b.querySelector('#sImportGo').onclick = async () => {
      try { const d = JSON.parse(b.querySelector('#sImport').value); await store.importAll(d); toast(`${(d.items || []).length} éléments importés`); closeSheet(); }
      catch { toast('Contenu invalide'); }
    };
    const arch = items.filter((i) => i.archived);
    b.querySelector('#archived').innerHTML = arch.length ? arch.map((a) => `<button class="item" data-open="${esc(a.id)}"><span class="item-name">${esc(a.name)}</span></button>`).join('') : '<p class="help">Aucun.</p>';
    b.querySelector('#sOut')?.addEventListener('click', async () => { await store.signOut(); closeSheet(); });
  });
}

start();
}
