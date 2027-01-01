(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./charges-config'));
  } else {
    root.OptionCalculator = factory(root.OptionChargesConfig);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ChargesConfig) {
  'use strict';

  if (!ChargesConfig) {
    throw new Error('OptionChargesConfig (charges-config.js) must be loaded before calculator.js');
  }

  const SYMBOL_PRESETS = ChargesConfig.SYMBOL_EXCHANGES;
  const BROKER_PRESETS = ChargesConfig.BROKER_CHARGES;
  const STATUTORY_OPTIONS_PCT = ChargesConfig.STATUTORY_OPTIONS_PCT;

  function round2(value) {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
  }

  function getSymbolPreset(symbol) {
    const key = String(symbol || '').trim().toUpperCase();
    return SYMBOL_PRESETS[key] || {
      symbol: key || 'NIFTY',
      exchange: 'NSE',
      strikeStep: 50,
    };
  }

  function getBrokerChargesConfig(broker, exchange) {
    const base = BROKER_PRESETS[broker] || {
      name: broker || 'Dhan',
      brokeragePerOrder: 20,
      ...STATUTORY_OPTIONS_PCT,
    };
    const exchKey = exchange === 'BSE' ? 'BSE' : 'NSE';
    const exchTxnPct = Number(
      base.exchangeTxnPct && typeof base.exchangeTxnPct === 'object'
        ? base.exchangeTxnPct[exchKey]
        : STATUTORY_OPTIONS_PCT.exchangeTxnPct[exchKey]
    );
    return {
      name: base.name,
      brokeragePerOrder: Number(base.brokeragePerOrder) || 0,
      sttSellPct: Number(base.sttSellPct ?? STATUTORY_OPTIONS_PCT.sttSellPct),
      exchTxnPct,
      sebiPct: Number(base.sebiPct ?? STATUTORY_OPTIONS_PCT.sebiPct),
      stampDutyBuyPct: Number(base.stampDutyBuyPct ?? STATUTORY_OPTIONS_PCT.stampDutyBuyPct),
      gstPct: Number(base.gstPct ?? STATUTORY_OPTIONS_PCT.gstPct),
    };
  }

  function computeChargesForLegValues({
    buyValue,
    sellValue,
    orderCount,
    brokeragePerOrder,
    ratesPct,
  }) {
    const totalTurnover = round2(buyValue + sellValue);
    const brokerage = totalTurnover > 0 ? round2(orderCount * brokeragePerOrder) : 0;
    const stt = sellValue > 0 ? round2(sellValue * (ratesPct.sttSellPct / 100)) : 0;
    const exchangeTxnCharge = totalTurnover > 0
      ? round2(totalTurnover * (ratesPct.exchTxnPct / 100))
      : 0;
    const sebiCharge = totalTurnover > 0
      ? Math.max(0.01, round2(totalTurnover * (ratesPct.sebiPct / 100)))
      : 0;
    const stampDuty = buyValue > 0
      ? round2(buyValue * (ratesPct.stampDutyBuyPct / 100))
      : 0;
    const gst = round2((brokerage + exchangeTxnCharge + sebiCharge) * (ratesPct.gstPct / 100));
    const total = round2(brokerage + stt + exchangeTxnCharge + sebiCharge + stampDuty + gst);

    return {
      brokerage,
      stt,
      exchangeTxnCharge,
      sebiCharge,
      stampDuty,
      gst,
      total,
    };
  }

  function normalizeLegs(rawLegs, fallbackQty, fallbackPrice) {
    if (Array.isArray(rawLegs) && rawLegs.length > 0) {
      return rawLegs
        .map((leg) => ({
          quantity: Math.max(0, Math.floor(Number(leg && leg.quantity) || 0)),
          price: round2(Math.max(0, Number(leg && leg.price) || 0)),
        }))
        .filter((leg) => leg.quantity > 0);
    }
    const qty = Math.max(0, Math.floor(Number(fallbackQty) || 0));
    if (qty > 0 && fallbackPrice !== null && fallbackPrice !== undefined && fallbackPrice !== '') {
      return [{
        quantity: qty,
        price: round2(Math.max(0, Number(fallbackPrice) || 0)),
      }];
    }
    return [];
  }

  function summarizeLegs(legs) {
    let quantity = 0;
    let value = 0;
    for (const leg of legs) {
      quantity += leg.quantity;
      value = round2(value + round2(leg.quantity * leg.price));
    }
    const avgPrice = quantity > 0 ? round2(value / quantity) : 0;
    return {
      orders: legs,
      orderCount: legs.length,
      quantity,
      value: round2(value),
      avgPrice,
    };
  }

  function resolveTradeLegValues(trade) {
    const qty = Math.max(0, Number(trade.quantity) || 0);
    const hasBuyOrders = Array.isArray(trade.buyOrders) && trade.buyOrders.length > 0;
    const buyLegs = normalizeLegs(trade.buyOrders, qty, trade.buyPrice);
    const buySummary = summarizeLegs(buyLegs);
    const buyValue = hasBuyOrders
      ? buySummary.value
      : Number.isFinite(Number(trade.buyValue))
        ? round2(Number(trade.buyValue))
        : buySummary.value;

    const hasSell = trade.sellPrice !== null && trade.sellPrice !== undefined && trade.sellPrice !== '';
    const hasSellOrders = Array.isArray(trade.sellOrders) && trade.sellOrders.length > 0;
    const fallbackSellQty = Number.isFinite(Number(trade.sellQuantity)) ? Number(trade.sellQuantity) : qty;
    const sellLegs = hasSellOrders
      ? normalizeLegs(trade.sellOrders, 0, null)
      : hasSell
        ? normalizeLegs(null, fallbackSellQty, trade.sellPrice)
        : [];
    const sellSummary = summarizeLegs(sellLegs);
    const sellValue = hasSellOrders
      ? sellSummary.value
      : Number.isFinite(Number(trade.sellValue))
        ? round2(Number(trade.sellValue))
        : sellSummary.value;

    return {
      buyOrders: buyLegs,
      sellOrders: sellLegs,
      buyQuantity: buySummary.quantity || qty,
      sellQuantity: sellSummary.quantity,
      buyValue,
      sellValue,
      hasSell: hasSellOrders ? sellLegs.length > 0 : hasSell,
    };
  }

  function calculateOptionMetrics(input) {
    const symbol = String(input.symbol || 'NIFTY').trim().toUpperCase();
    const preset = getSymbolPreset(symbol);
    const strikePrice = Math.max(0, Number(input.strikePrice) || 0);
    const optionType = String(input.optionType || 'CALL').toUpperCase() === 'PUT' ? 'PUT' : 'CALL';
    const status = ['OPEN', 'CLOSED', 'EXPIRED'].includes(String(input.status || '').toUpperCase())
      ? String(input.status).toUpperCase()
      : 'OPEN';

    const fallbackBuyQty = Math.max(1, Math.floor(Number(input.quantity) || 1));
    const fallbackBuyPrice = Math.max(0, Number(input.buyPrice) || 0);
    let buyOrders = normalizeLegs(input.buyOrders, fallbackBuyQty, fallbackBuyPrice);
    if (buyOrders.length === 0) {
      buyOrders = [{ quantity: fallbackBuyQty, price: round2(fallbackBuyPrice) }];
    }
    const buySummary = summarizeLegs(buyOrders);
    const quantity = buySummary.quantity;
    const buyPrice = buySummary.avgPrice;
    const buyValue = buySummary.value;

    const broker = String(input.broker || 'Dhan').trim() || 'Dhan';
    const brokerConfig = getBrokerChargesConfig(broker, preset.exchange);
    const brokeragePerOrder = input.brokeragePerOrder !== undefined && input.brokeragePerOrder !== '' && Number.isFinite(Number(input.brokeragePerOrder))
      ? Math.max(0, Number(input.brokeragePerOrder))
      : brokerConfig.brokeragePerOrder;

    let sellOrders = [];
    let sellPrice = null;
    let sellValue = 0;
    let sellQuantity = 0;
    if (status === 'CLOSED') {
      if (Array.isArray(input.sellOrders)) {
        sellOrders = normalizeLegs(input.sellOrders, 0, null);
      } else {
        const fallbackSellPrice = input.sellPrice === '' || input.sellPrice === null || input.sellPrice === undefined
          ? 0
          : Math.max(0, Number(input.sellPrice) || 0);
        sellOrders = [{ quantity, price: round2(fallbackSellPrice) }];
      }
      const sellSummary = summarizeLegs(sellOrders);
      sellQuantity = sellSummary.quantity;
      sellValue = sellSummary.value;
      sellPrice = sellQuantity > 0 ? sellSummary.avgPrice : 0;
    } else if (status === 'EXPIRED') {
      sellPrice = 0;
    }

    const turnover = round2(buyValue + sellValue);
    const orderCount = status === 'CLOSED'
      ? buyOrders.length + sellOrders.length
      : buyOrders.length;

    const calculatedCharges = computeChargesForLegValues({
      buyValue,
      sellValue,
      orderCount,
      brokeragePerOrder,
      ratesPct: brokerConfig,
    });

    const charges = input.manualCharges
      ? normalizeCharges(input.manualCharges)
      : calculatedCharges;

    let grossPnl = 0;
    let netPnl = 0;
    if (status === 'CLOSED') {
      grossPnl = round2(sellValue - buyValue);
      netPnl = round2(grossPnl - charges.total);
    } else if (status === 'EXPIRED') {
      grossPnl = round2(-buyValue);
      netPnl = round2(grossPnl - charges.total);
    }

    // Round-trip estimate for OPEN positions (breakeven & target projection)
    const roundTripEstimate = computeChargesForLegValues({
      buyValue,
      sellValue: buyValue,
      orderCount: buyOrders.length + 1,
      brokeragePerOrder,
      ratesPct: brokerConfig,
    });

    const breakevenCharges = status === 'CLOSED' ? charges.total : roundTripEstimate.total;
    const premiumBreakeven = quantity > 0 ? round2(buyPrice + breakevenCharges / quantity) : 0;
    const pointsToBreakeven = quantity > 0 ? round2(breakevenCharges / quantity) : 0;
    const expirySpotBreakeven = optionType === 'CALL'
      ? round2(strikePrice + buyPrice)
      : round2(strikePrice - buyPrice);

    const pointsCaptured = sellPrice !== null ? round2(sellPrice - buyPrice) : null;
    const roiPct = buyValue > 0 && status !== 'OPEN'
      ? round2((netPnl / buyValue) * 100)
      : 0;

    return {
      symbol,
      exchange: preset.exchange,
      strikePrice,
      optionType,
      quantity,
      buyQuantity: quantity,
      sellQuantity,
      buyOrders,
      sellOrders,
      orderCount,
      buyPrice: round2(buyPrice),
      sellPrice: sellPrice === null ? null : round2(sellPrice),
      status,
      broker,
      brokeragePerOrder,
      ratesPct: brokerConfig,
      buyValue,
      sellValue,
      turnover,
      charges,
      calculatedCharges,
      grossPnl,
      netPnl,
      pointsCaptured,
      roiPct,
      premiumBreakeven,
      pointsToBreakeven,
      expirySpotBreakeven,
    };
  }

  function normalizeCharges(raw) {
    const brokerage = round2(Math.max(0, Number(raw.brokerage) || 0));
    const stt = round2(Math.max(0, Number(raw.stt) || 0));
    const exchangeTxnCharge = round2(Math.max(0, Number(raw.exchangeTxnCharge) || 0));
    const sebiCharge = round2(Math.max(0, Number(raw.sebiCharge) || 0));
    const stampDuty = round2(Math.max(0, Number(raw.stampDuty) || 0));
    const gst = round2(Math.max(0, Number(raw.gst) || 0));
    const total = round2(brokerage + stt + exchangeTxnCharge + sebiCharge + stampDuty + gst);
    return { brokerage, stt, exchangeTxnCharge, sebiCharge, stampDuty, gst, total };
  }

  function computePortfolioSummary(trades) {
    const list = Array.isArray(trades) ? trades : [];
    let openCount = 0;
    let closedCount = 0;
    let expiredCount = 0;
    let realizedGrossPnl = 0;
    let realizedNetPnl = 0;
    let totalChargesAll = 0;
    let openCapitalDeployed = 0;
    let winCount = 0;
    let lossCount = 0;
    let grossWins = 0;
    let grossLosses = 0;
    let bestTradeNetPnl = null;
    let worstTradeNetPnl = null;

    const brokerMap = new Map();
    const symbolMap = new Map();

    for (const trade of list) {
      const status = String(trade.status || 'OPEN').toUpperCase();
      const chargesTotal = Number(trade.charges && trade.charges.total) || 0;
      const grossPnl = Number(trade.grossPnl) || 0;
      const netPnl = Number(trade.netPnl) || 0;
      const buyVal = (Number(trade.buyPrice) || 0) * (Number(trade.quantity) || 0);

      totalChargesAll += chargesTotal;

      if (status === 'OPEN') {
        openCount += 1;
        openCapitalDeployed += buyVal;
      } else {
        if (status === 'CLOSED') closedCount += 1;
        if (status === 'EXPIRED') expiredCount += 1;

        realizedGrossPnl += grossPnl;
        realizedNetPnl += netPnl;

        if (netPnl > 0) {
          winCount += 1;
          grossWins += netPnl;
        } else {
          lossCount += 1;
          grossLosses += Math.abs(netPnl);
        }

        if (bestTradeNetPnl === null || netPnl > bestTradeNetPnl) bestTradeNetPnl = netPnl;
        if (worstTradeNetPnl === null || netPnl < worstTradeNetPnl) worstTradeNetPnl = netPnl;
      }

      const brokerKey = String(trade.broker || 'Unknown');
      const bEntry = brokerMap.get(brokerKey) || { broker: brokerKey, trades: 0, netPnl: 0, charges: 0 };
      bEntry.trades += 1;
      bEntry.netPnl = round2(bEntry.netPnl + (status === 'OPEN' ? 0 : netPnl));
      bEntry.charges = round2(bEntry.charges + chargesTotal);
      brokerMap.set(brokerKey, bEntry);

      const symbolKey = String(trade.symbol || 'UNKNOWN');
      const sEntry = symbolMap.get(symbolKey) || { symbol: symbolKey, trades: 0, netPnl: 0, charges: 0 };
      sEntry.trades += 1;
      sEntry.netPnl = round2(sEntry.netPnl + (status === 'OPEN' ? 0 : netPnl));
      sEntry.charges = round2(sEntry.charges + chargesTotal);
      symbolMap.set(symbolKey, sEntry);
    }

    const settledCount = closedCount + expiredCount;
    const winRatePct = settledCount > 0 ? round2((winCount / settledCount) * 100) : 0;
    const avgNetPnl = settledCount > 0 ? round2(realizedNetPnl / settledCount) : 0;
    const profitFactor = grossLosses > 0
      ? round2(grossWins / grossLosses)
      : grossWins > 0
        ? Infinity
        : 0;

    return {
      totalTrades: list.length,
      openCount,
      closedCount,
      expiredCount,
      settledCount,
      realizedGrossPnl: round2(realizedGrossPnl),
      realizedNetPnl: round2(realizedNetPnl),
      totalChargesAll: round2(totalChargesAll),
      openCapitalDeployed: round2(openCapitalDeployed),
      winCount,
      lossCount,
      winRatePct,
      avgNetPnl,
      profitFactor,
      bestTradeNetPnl: bestTradeNetPnl === null ? 0 : round2(bestTradeNetPnl),
      worstTradeNetPnl: worstTradeNetPnl === null ? 0 : round2(worstTradeNetPnl),
      byBroker: Array.from(brokerMap.values()).sort((a, b) => b.netPnl - a.netPnl),
      bySymbol: Array.from(symbolMap.values()).sort((a, b) => b.netPnl - a.netPnl),
    };
  }

  function computeLegSplitCharges(trade) {
    const preset = getSymbolPreset(trade.symbol);
    const ratesPct = getBrokerChargesConfig(trade.broker, preset.exchange);
    const charges = normalizeCharges(trade.charges || {});
    const resolved = resolveTradeLegValues(trade);
    const buyValue = resolved.buyValue;
    const sellValue = resolved.sellValue;
    const hasSell = resolved.hasSell;
    const turnover = round2(buyValue + sellValue);

    const buyOrderCount = resolved.buyOrders.length || 1;
    const sellOrderCount = hasSell ? (resolved.sellOrders.length || 1) : 0;
    const totalOrderCount = buyOrderCount + sellOrderCount;
    const buyBrokerage = hasSell && totalOrderCount > 0
      ? round2(charges.brokerage * (buyOrderCount / totalOrderCount))
      : charges.brokerage;
    const sellBrokerage = hasSell ? round2(Math.max(0, charges.brokerage - buyBrokerage)) : 0;

    const buyStt = 0;
    const sellStt = charges.stt;

    const buyStamp = charges.stampDuty;
    const sellStamp = 0;

    const rawBuyExch = round2(buyValue * (ratesPct.exchTxnPct / 100));
    const buyExch = hasSell ? Math.min(charges.exchangeTxnCharge, rawBuyExch) : charges.exchangeTxnCharge;
    const sellExch = hasSell ? round2(Math.max(0, charges.exchangeTxnCharge - buyExch)) : 0;

    const buySebi = !hasSell || turnover <= 0
      ? charges.sebiCharge
      : Math.min(charges.sebiCharge, round2(charges.sebiCharge * (buyValue / turnover)));
    const sellSebi = hasSell ? round2(Math.max(0, charges.sebiCharge - buySebi)) : 0;

    const rawBuyGst = round2((buyBrokerage + buyExch + buySebi) * (ratesPct.gstPct / 100));
    const buyGst = hasSell ? Math.min(charges.gst, rawBuyGst) : charges.gst;
    const sellGst = hasSell ? round2(Math.max(0, charges.gst - buyGst)) : 0;

    const buy = {
      brokerage: buyBrokerage,
      stt: buyStt,
      exchangeTxnCharge: buyExch,
      sebiCharge: buySebi,
      stampDuty: buyStamp,
      gst: buyGst,
      total: round2(buyBrokerage + buyStt + buyExch + buySebi + buyStamp + buyGst),
    };

    const sell = {
      brokerage: sellBrokerage,
      stt: sellStt,
      exchangeTxnCharge: sellExch,
      sebiCharge: sellSebi,
      stampDuty: sellStamp,
      gst: sellGst,
      total: round2(sellBrokerage + sellStt + sellExch + sellSebi + sellStamp + sellGst),
    };

    return {
      exchange: preset.exchange,
      ratesPct,
      buyValue,
      sellValue,
      hasSell,
      buyOrders: resolved.buyOrders,
      sellOrders: resolved.sellOrders,
      buyOrderCount,
      sellOrderCount,
      totalOrderCount,
      buy,
      sell,
      combined: charges,
    };
  }

  function computeDaySummary(trades) {
    const list = Array.isArray(trades) ? trades : [];
    let grossPnl = 0;
    let netPnl = 0;
    let buyValue = 0;
    let sellValue = 0;
    let totalQty = 0;
    let winCount = 0;
    let lossCount = 0;
    let breakevenCount = 0;
    const charges = {
      brokerage: 0,
      stt: 0,
      exchangeTxnCharge: 0,
      sebiCharge: 0,
      stampDuty: 0,
      gst: 0,
      total: 0,
    };

    for (const trade of list) {
      const resolved = resolveTradeLegValues(trade);
      const tradeNet = Number(trade.netPnl) || 0;
      const tradeGross = Number(trade.grossPnl) || 0;
      const c = normalizeCharges(trade.charges || {});

      totalQty += resolved.buyQuantity;
      buyValue = round2(buyValue + resolved.buyValue);
      sellValue = round2(sellValue + resolved.sellValue);
      grossPnl = round2(grossPnl + tradeGross);
      netPnl = round2(netPnl + tradeNet);

      charges.brokerage = round2(charges.brokerage + c.brokerage);
      charges.stt = round2(charges.stt + c.stt);
      charges.exchangeTxnCharge = round2(charges.exchangeTxnCharge + c.exchangeTxnCharge);
      charges.sebiCharge = round2(charges.sebiCharge + c.sebiCharge);
      charges.stampDuty = round2(charges.stampDuty + c.stampDuty);
      charges.gst = round2(charges.gst + c.gst);
      charges.total = round2(charges.total + c.total);

      if (tradeNet > 0) {
        winCount += 1;
      } else if (tradeNet < 0) {
        lossCount += 1;
      } else {
        breakevenCount += 1;
      }
    }

    const tradeCount = list.length;
    const winRatePct = tradeCount > 0 ? round2((winCount / tradeCount) * 100) : 0;

    return {
      tradeCount,
      totalQty,
      buyValue: round2(buyValue),
      sellValue: round2(sellValue),
      turnover: round2(buyValue + sellValue),
      grossPnl: round2(grossPnl),
      netPnl: round2(netPnl),
      charges,
      winCount,
      lossCount,
      breakevenCount,
      winRatePct,
    };
  }

  return {
    SYMBOL_PRESETS,
    BROKER_PRESETS,
    STATUTORY_OPTIONS_PCT,
    round2,
    getSymbolPreset,
    getBrokerChargesConfig,
    calculateOptionMetrics,
    computeLegSplitCharges,
    normalizeCharges,
    computePortfolioSummary,
    computeDaySummary,
  };
});
