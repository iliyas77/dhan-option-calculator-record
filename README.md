# Dhan Option Calculator & Trade Record

An Indian F&O option charges calculator and trade journal built with **HTML, CSS, and vanilla JavaScript**, backed exclusively by **Firebase Cloud Firestore**.

## Features

- **Option Calculator & Trade Modal**:
  - Symbols: `NIFTY` and `SENSEX` with direct `Quantity` input.
  - Brokers: **Zerodha**, **Dhan**, **Groww** (`₹20/order`), and **Sahi** (`₹10/order`), with all option brokerage & statutory charge percentages centralized in `charges-config.js` (`0.15%` STT on sell, `0.03553%` NSE / `0.0355%` BSE exchange txn, `0.0001%` SEBI, `0.003%` Stamp Duty on buy, `18%` GST).
- **Trade Records Ledger**:
  - Filter by symbol, broker, or keyword search, rendered as mobile-first trade cards.
  - Row actions: **Edit** and **Delete**.
- **Firebase Cloud Firestore Persistence**:
  - Uses Firebase SDK v13.5.1 (`firebase-db.js`) with real-time `onSnapshot` sync to the `trades` collection and Firebase Analytics (`option-data-629cf`).
  - No local JSON file database or `localStorage` persistence is used.

## Running Locally

```bash
npm start
# Open http://127.0.0.1:3000
```

## Running Tests

```bash
npm test
```
