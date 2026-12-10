// Logique de valorisation partagée entre l'app (navigateur) et la tâche quotidienne (Node).
// Aucune dépendance, aucun accès réseau.

export const TYPES = {
  bank:       { label: 'Comptes bancaires', one: 'Compte bancaire' },
  savings:    { label: 'Livrets et épargne', one: 'Livret' },
  pea:        { label: 'PEA', one: 'PEA', lines: true },
  av:         { label: 'Assurances vie', one: 'Assurance vie', lines: true },
  cto:        { label: 'Comptes-titres', one: 'Compte-titres', lines: true },
  crypto:     { label: 'Crypto', one: 'Portefeuille crypto', lines: true, crypto: true },
  realestate: { label: 'Immobilier', one: 'Bien immobilier' },
  other:      { label: 'Autres actifs', one: 'Autre actif' },
  loan:       { label: 'Dettes', one: 'Crédit', negative: true },
};
export const TYPE_ORDER = ['bank', 'savings', 'pea', 'av', 'cto', 'crypto', 'realestate', 'other', 'loan'];

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
export { num };

export function priceKey(h) {
  const code = String(h.code || '').trim();
  if (!code) return null;
  return h.kind === 'crypto' ? 'cg_' + code.toLowerCase() : code.toUpperCase();
}

export function holdingPrice(h, prices) {
  const p = prices[priceKey(h)];
  if (p && num(p.price) !== null) return { price: num(p.price), source: 'auto', at: p.updatedAt || null };
  if (num(h.manualPrice) !== null) return { price: num(h.manualPrice), source: 'manuel', at: h.manualPriceDate || null };
  if (num(h.pru) !== null) return { price: num(h.pru), source: 'prix de revient', at: null };
  return { price: 0, source: 'inconnu', at: null };
}

export function holdingValue(h, prices) {
  return (num(h.qty) || 0) * holdingPrice(h, prices).price;
}

function monthsBetween(fromISO, toDate) {
  const a = new Date(fromISO + 'T12:00:00');
  if (isNaN(a)) return 0;
  return Math.max(0, (toDate.getFullYear() - a.getFullYear()) * 12 + (toDate.getMonth() - a.getMonth()) - (toDate.getDate() < a.getDate() ? 1 : 0));
}

// Capital restant dû estimé aujourd'hui à partir du dernier montant connu, du taux et de la mensualité.
export function loanOutstanding(item, today = new Date()) {
  const b0 = num(item.outstanding) || 0;
  const pay = num(item.monthly);
  const rate = num(item.rate);
  if (!pay || !item.outstandingDate) return b0;
  const m = monthsBetween(item.outstandingDate, today);
  if (!m) return b0;
  const r = (rate || 0) / 1200;
  const b = r > 0 ? b0 * (1 + r) ** m - pay * (((1 + r) ** m - 1) / r) : b0 - pay * m;
  return Math.max(0, b);
}

export function hasLines(item) {
  return Array.isArray(item.holdings) && item.holdings.length > 0;
}

export function itemValue(item, prices, today = new Date()) {
  if (item.type === 'loan') return -loanOutstanding(item, today);
  if (hasLines(item)) {
    return item.holdings.reduce((s, h) => s + holdingValue(h, prices), 0) + (num(item.cash) || 0);
  }
  return num(item.value) || 0;
}

// Montant investi (versements, prix d'achat). null si non pertinent ou inconnu.
export function itemInvested(item) {
  if (item.type === 'loan' || item.type === 'bank' || item.type === 'savings') return null;
  const inv = num(item.invested);
  if (inv !== null) return inv;
  if (hasLines(item)) {
    let total = num(item.cash) || 0, known = false;
    for (const h of item.holdings) {
      const pru = num(h.pru);
      if (pru !== null) { total += pru * (num(h.qty) || 0); known = true; }
    }
    return known ? total : null;
  }
  return null;
}

// groupInvested : montant investi global par type (ex. { crypto: 108977 }) quand l'argent a circulé entre portefeuilles.
export function computeTotals(items, prices, today = new Date(), groupInvested = {}) {
  const byType = {}, byItem = {};
  let gross = 0, debts = 0, gain = 0, investedBase = 0;
  for (const it of items) {
    if (it.archived) continue;
    const v = itemValue(it, prices, today);
    byItem[it.id] = Math.round(v * 100) / 100;
    byType[it.type] = (byType[it.type] || 0) + v;
    if (v < 0) debts += -v; else gross += v;
    const inv = groupInvested[it.type] != null ? null : itemInvested(it);
    if (inv !== null) { gain += v - inv; investedBase += inv; }
  }
  for (const [k, inv] of Object.entries(groupInvested)) {
    if (inv == null || !byType[k]) continue;
    gain += byType[k] - inv; investedBase += inv;
  }
  for (const k in byType) byType[k] = Math.round(byType[k] * 100) / 100;
  return {
    net: Math.round((gross - debts) * 100) / 100,
    gross: Math.round(gross * 100) / 100,
    debts: Math.round(debts * 100) / 100,
    gain: Math.round(gain * 100) / 100,
    investedBase: Math.round(investedBase * 100) / 100,
    byType, byItem,
  };
}

export function localISO(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Snapshot le plus récent dont la date est <= isoDate. snaps triés par date croissante.
export function snapshotAtOrBefore(snaps, isoDate) {
  let found = null;
  for (const s of snaps) { if (s.date <= isoDate) found = s; else break; }
  return found;
}
