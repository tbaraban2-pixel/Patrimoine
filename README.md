# Patrimoine

Web app installable (iPhone, écran d'accueil) pour suivre un patrimoine familial partagé.
Comptes, livrets, PEA, assurances vie et comptes-titres ligne par ligne (ISIN), crypto, immobilier et crédits.

- `index.html`, `app.js`, `style.css` interface
- `store.js` accès aux données (Firebase Firestore, ou mode démo local si `config.js` est vide)
- `valuation.js` calculs partagés (valeurs, plus-values, capital restant dû)
- `scripts/update-prices.mjs` tâche quotidienne, cours Yahoo (ISIN) et CoinGecko (crypto), point d'historique
- `firestore.rules.example` règles d'accès à coller dans la console Firebase

Aucune donnée personnelle n'est stockée dans ce dépôt.
