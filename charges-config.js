(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OptionChargesConfig = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Central Indian F&O Equity Options charge percentages for Zerodha, Dhan, Groww, and Sahi.
   * All percentage values are expressed in percent (e.g. 0.15 => 0.15%, 18 => 18%).
   *
   * Sources verified for current Indian options trading fee schedules:
   * - Brokerage:
   *     Zerodha, Dhan, Groww: Flat ₹20 per executed order
   *     Sahi (Aaritya Broking): Flat ₹10 per executed order
   * - STT: 0.15% on option sell premium (Union Budget 2026 revision, effective Apr 1, 2026)
   * - Exchange Txn Charge (incl. IPFT):
   *     NSE (NIFTY): 0.03553% (0.03503% NSE txn + 0.0005% NSE IPFT; Sahi schedule lists 0.0355299% + 0.0000001%)
   *     BSE (SENSEX): 0.0355% (₹3,550 per crore, effective Jan 1, 2027)
   * - SEBI Turnover Fee: 0.0001% (₹10 per crore on total turnover)
   * - Stamp Duty: 0.003% (₹300 per crore on buy side only)
   * - GST: 18% on (Brokerage + Exchange Txn Charge + SEBI Fee)
   */
  const STATUTORY_OPTIONS_PCT = {
    sttSellPct: 0.15,
    exchangeTxnPct: {
      NSE: 0.03553,
      BSE: 0.0355,
    },
    sebiPct: 0.0001,
    stampDutyBuyPct: 0.003,
    gstPct: 18,
  };

  const BROKER_CHARGES = {
    Zerodha: {
      name: 'Zerodha',
      brokeragePerOrder: 20,
      sttSellPct: STATUTORY_OPTIONS_PCT.sttSellPct,
      exchangeTxnPct: { ...STATUTORY_OPTIONS_PCT.exchangeTxnPct },
      sebiPct: STATUTORY_OPTIONS_PCT.sebiPct,
      stampDutyBuyPct: STATUTORY_OPTIONS_PCT.stampDutyBuyPct,
      gstPct: STATUTORY_OPTIONS_PCT.gstPct,
    },
    Dhan: {
      name: 'Dhan',
      brokeragePerOrder: 20,
      sttSellPct: STATUTORY_OPTIONS_PCT.sttSellPct,
      exchangeTxnPct: { ...STATUTORY_OPTIONS_PCT.exchangeTxnPct },
      sebiPct: STATUTORY_OPTIONS_PCT.sebiPct,
      stampDutyBuyPct: STATUTORY_OPTIONS_PCT.stampDutyBuyPct,
      gstPct: STATUTORY_OPTIONS_PCT.gstPct,
    },
    Groww: {
      name: 'Groww',
      brokeragePerOrder: 20,
      sttSellPct: STATUTORY_OPTIONS_PCT.sttSellPct,
      exchangeTxnPct: { ...STATUTORY_OPTIONS_PCT.exchangeTxnPct },
      sebiPct: STATUTORY_OPTIONS_PCT.sebiPct,
      stampDutyBuyPct: STATUTORY_OPTIONS_PCT.stampDutyBuyPct,
      gstPct: STATUTORY_OPTIONS_PCT.gstPct,
    },
    Sahi: {
      name: 'Sahi',
      brokeragePerOrder: 10,
      sttSellPct: STATUTORY_OPTIONS_PCT.sttSellPct,
      exchangeTxnPct: { ...STATUTORY_OPTIONS_PCT.exchangeTxnPct },
      sebiPct: STATUTORY_OPTIONS_PCT.sebiPct,
      stampDutyBuyPct: STATUTORY_OPTIONS_PCT.stampDutyBuyPct,
      gstPct: STATUTORY_OPTIONS_PCT.gstPct,
    },
  };

  const SYMBOL_EXCHANGES = {
    NIFTY: { symbol: 'NIFTY', exchange: 'NSE', strikeStep: 50 },
    SENSEX: { symbol: 'SENSEX', exchange: 'BSE', strikeStep: 100 },
  };

  return {
    STATUTORY_OPTIONS_PCT,
    BROKER_CHARGES,
    SYMBOL_EXCHANGES,
  };
});
