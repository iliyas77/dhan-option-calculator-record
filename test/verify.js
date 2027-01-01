'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Calc = require('../calculator');
const ChargesConfig = require('../charges-config');
const { createServer } = require('../server');
const { buildProductionHtml } = require('../build');

async function runTests() {
  console.log('1. Testing calculator math & central charge percentages...');

  const expectedBrokerageByBroker = {
    Zerodha: 20,
    Dhan: 20,
    Groww: 20,
    Sahi: 10,
  };
  for (const [brokerName, expectedBrokerage] of Object.entries(expectedBrokerageByBroker)) {
    const cfg = ChargesConfig.BROKER_CHARGES[brokerName];
    assert.ok(cfg, `Expected ${brokerName} in charges-config.js`);
    assert.strictEqual(cfg.brokeragePerOrder, expectedBrokerage);
    assert.strictEqual(cfg.sttSellPct, 0.15);
    assert.strictEqual(cfg.exchangeTxnPct.NSE, 0.03553);
    assert.strictEqual(cfg.exchangeTxnPct.BSE, 0.0355);
    assert.strictEqual(cfg.sebiPct, 0.0001);
    assert.strictEqual(cfg.stampDutyBuyPct, 0.003);
    assert.strictEqual(cfg.gstPct, 18);
  }

  for (const broker of ['Zerodha', 'Dhan', 'Groww']) {
    const closedMetrics = Calc.calculateOptionMetrics({
      symbol: 'NIFTY',
      strikePrice: 24500,
      optionType: 'CALL',
      quantity: 150,
      buyPrice: 120.5,
      sellPrice: 145.0,
      status: 'CLOSED',
      broker,
    });
    assert.strictEqual(closedMetrics.quantity, 150);
    assert.strictEqual(closedMetrics.grossPnl, 3675);
    assert.strictEqual(closedMetrics.charges.brokerage, 40);
    assert.strictEqual(closedMetrics.charges.stt, 32.63);
    assert.strictEqual(closedMetrics.charges.exchangeTxnCharge, 14.15);
    assert.strictEqual(closedMetrics.charges.sebiCharge, 0.04);
    assert.strictEqual(closedMetrics.charges.stampDuty, 0.54);
    assert.strictEqual(closedMetrics.charges.gst, 9.75);
    assert.strictEqual(closedMetrics.charges.total, 97.11);
    assert.strictEqual(closedMetrics.netPnl, 3577.89);
  }

  const sahiNiftyMetrics = Calc.calculateOptionMetrics({
    symbol: 'NIFTY',
    strikePrice: 24500,
    optionType: 'CALL',
    quantity: 150,
    buyPrice: 120.5,
    sellPrice: 145.0,
    status: 'CLOSED',
    broker: 'Sahi',
  });
  assert.strictEqual(sahiNiftyMetrics.charges.brokerage, 20);
  assert.strictEqual(sahiNiftyMetrics.charges.stt, 32.63);
  assert.strictEqual(sahiNiftyMetrics.charges.exchangeTxnCharge, 14.15);
  assert.strictEqual(sahiNiftyMetrics.charges.sebiCharge, 0.04);
  assert.strictEqual(sahiNiftyMetrics.charges.stampDuty, 0.54);
  assert.strictEqual(sahiNiftyMetrics.charges.gst, 6.15);
  assert.strictEqual(sahiNiftyMetrics.charges.total, 73.51);
  assert.strictEqual(sahiNiftyMetrics.netPnl, 3601.49);

  const sahiSplit = Calc.computeLegSplitCharges(sahiNiftyMetrics);
  assert.strictEqual(sahiSplit.buy.brokerage, 10);
  assert.strictEqual(sahiSplit.sell.brokerage, 10);
  assert.strictEqual(Calc.round2(sahiSplit.buy.total + sahiSplit.sell.total), sahiNiftyMetrics.charges.total);

  const sensexMetrics = Calc.calculateOptionMetrics({
    symbol: 'SENSEX',
    strikePrice: 80200,
    optionType: 'CALL',
    quantity: 40,
    buyPrice: 310,
    sellPrice: 275.5,
    status: 'CLOSED',
    broker: 'Zerodha',
  });
  assert.strictEqual(sensexMetrics.exchange, 'BSE');
  assert.strictEqual(sensexMetrics.charges.exchangeTxnCharge, 8.31);
  assert.strictEqual(sensexMetrics.charges.stt, 16.53);

  // Verify buy/sell leg split matches total charges exactly
  const splitInput = Calc.calculateOptionMetrics({
    symbol: 'NIFTY',
    strikePrice: 24500,
    optionType: 'CALL',
    quantity: 75,
    buyPrice: 125,
    sellPrice: 140,
    status: 'CLOSED',
    broker: 'Dhan',
  });
  const split = Calc.computeLegSplitCharges(splitInput);
  assert.strictEqual(split.buy.brokerage, 20);
  assert.strictEqual(split.sell.brokerage, 20);
  assert.strictEqual(split.buy.stampDuty, splitInput.charges.stampDuty);
  assert.strictEqual(split.sell.stt, splitInput.charges.stt);
  assert.strictEqual(Calc.round2(split.buy.total + split.sell.total), splitInput.charges.total);

  // Verify computeDaySummary aggregates day totals cleanly
  const dayWin = Calc.calculateOptionMetrics({
    symbol: 'NIFTY',
    strikePrice: 24500,
    optionType: 'CALL',
    quantity: 75,
    buyPrice: 125,
    sellPrice: 140,
    status: 'CLOSED',
    broker: 'Dhan',
  });
  const dayLoss = Calc.calculateOptionMetrics({
    symbol: 'SENSEX',
    strikePrice: 80200,
    optionType: 'PUT',
    quantity: 40,
    buyPrice: 310,
    sellPrice: 275.5,
    status: 'CLOSED',
    broker: 'Zerodha',
  });
  const daySummary = Calc.computeDaySummary([dayWin, dayLoss]);
  assert.strictEqual(daySummary.tradeCount, 2);
  assert.strictEqual(daySummary.totalQty, 115);
  assert.strictEqual(daySummary.winCount, 1);
  assert.strictEqual(daySummary.lossCount, 1);
  assert.strictEqual(daySummary.winRatePct, 50);
  assert.strictEqual(daySummary.grossPnl, Calc.round2(dayWin.grossPnl + dayLoss.grossPnl));
  assert.strictEqual(daySummary.netPnl, Calc.round2(dayWin.netPnl + dayLoss.netPnl));
  assert.strictEqual(daySummary.charges.total, Calc.round2(dayWin.charges.total + dayLoss.charges.total));
  assert.strictEqual(Calc.computeDaySummary([]).tradeCount, 0);

  // Verify multi-buy & multi-sell averaging math & exact order brokerage
  const multiLegMetrics = Calc.calculateOptionMetrics({
    symbol: 'NIFTY',
    strikePrice: 24500,
    optionType: 'CALL',
    buyOrders: [
      { quantity: 75, price: 100 },
      { quantity: 150, price: 101 },
    ],
    sellOrders: [
      { quantity: 75, price: 120 },
      { quantity: 150, price: 130 },
    ],
    status: 'CLOSED',
    broker: 'Dhan',
  });
  assert.strictEqual(multiLegMetrics.quantity, 225);
  assert.strictEqual(multiLegMetrics.buyQuantity, 225);
  assert.strictEqual(multiLegMetrics.sellQuantity, 225);
  assert.strictEqual(multiLegMetrics.orderCount, 4);
  assert.strictEqual(multiLegMetrics.buyValue, 22650);
  assert.strictEqual(multiLegMetrics.sellValue, 28500);
  assert.strictEqual(multiLegMetrics.buyPrice, 100.67);
  assert.strictEqual(multiLegMetrics.sellPrice, 126.67);
  assert.strictEqual(multiLegMetrics.grossPnl, 5850);
  assert.strictEqual(multiLegMetrics.charges.brokerage, 80);

  const multiSplit = Calc.computeLegSplitCharges(multiLegMetrics);
  assert.strictEqual(multiSplit.buyOrderCount, 2);
  assert.strictEqual(multiSplit.sellOrderCount, 2);
  assert.strictEqual(multiSplit.totalOrderCount, 4);
  assert.strictEqual(multiSplit.buyValue, 22650);
  assert.strictEqual(multiSplit.sellValue, 28500);
  assert.strictEqual(Calc.round2(multiSplit.buy.total + multiSplit.sell.total), multiLegMetrics.charges.total);

  const multiDaySum = Calc.computeDaySummary([multiLegMetrics]);
  assert.strictEqual(multiDaySum.buyValue, 22650);
  assert.strictEqual(multiDaySum.sellValue, 28500);
  assert.strictEqual(multiDaySum.totalQty, 225);

  console.log('2. Testing static HTTP server & absence of local trade data...');
  assert.strictEqual(fs.existsSync(path.join(__dirname, '..', 'data')), false, 'local data directory must not exist');
  const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.strictEqual(appSource.includes('localStorage'), false, 'app.js must not use localStorage');
  assert.strictEqual(appSource.includes('/api/trades'), false, 'app.js must not call local /api/trades');

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes('Option Calculator'));

    const cfgRes = await fetch(`${baseUrl}/charges-config.js`);
    assert.strictEqual(cfgRes.status, 200);
    assert.ok((await cfgRes.text()).includes('OptionChargesConfig'));

    const fbRes = await fetch(`${baseUrl}/firebase-db.js`);
    assert.strictEqual(fbRes.status, 200);
    assert.ok((await fbRes.text()).includes('option-data-629cf'));

    const prodRes = await fetch(`${baseUrl}/production.html`);
    assert.strictEqual(prodRes.status, 200);
    assert.ok((await prodRes.text()).includes('Option Calculator'));

    const apiRes = await fetch(`${baseUrl}/api/trades`);
    assert.strictEqual(apiRes.status, 404, 'local /api/trades endpoint must not exist');
  } finally {
    server.close();
  }

  console.log('3. Testing Firebase-only CRUD flow & day-by-day ledger...');
  const elements = new Map();
  function makeEl(id, tag = 'div') {
    const listeners = {};
    const cls = new Set(id === 'tradeModal' || id === 'chargesModal' ? ['hidden'] : []);
    return {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      textContent: '',
      innerHTML: '',
      placeholder: '',
      disabled: false,
      options: [{ value: 'NIFTY' }, { value: 'SENSEX' }, { value: 'Zerodha' }, { value: 'Dhan' }, { value: 'Groww' }, { value: 'Sahi' }],
      classList: {
        add: (...c) => c.forEach((x) => cls.add(x)),
        remove: (...c) => c.forEach((x) => cls.delete(x)),
        toggle: (c, f) => (f === undefined ? (cls.has(c) ? cls.delete(c) : cls.add(c)) : (f ? cls.add(c) : cls.delete(c))),
        contains: (c) => cls.has(c),
      },
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      dispatchEvent: async (ev) => { for (const fn of (listeners[ev.type] || [])) await fn(ev); },
      getAttribute: (k) => (k === 'data-option-type' ? 'CALL' : null),
      querySelector: () => ({ textContent: '' }),
      focus: () => {},
      appendChild: () => {},
      closest: () => null,
    };
  }

  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  for (const m of html.matchAll(/id="([^"]+)"/g)) {
    elements.set(m[1], makeEl(m[1]));
  }

  function toLocalKey(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const now = new Date();
  const todayKey = toLocalKey(now);
  const yesterdayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 10, 15, 0);
  const yesterdayKey = toLocalKey(yesterdayDate);
  const olderDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 5, 11, 0, 0);
  const olderKey = toLocalKey(olderDate);

  const docListeners = {};
  const remoteDocs = new Map();
  // Seed yesterday's trade before boot to verify day-by-day isolation
  const yesterdayTrade = {
    id: '1001',
    symbol: 'SENSEX',
    strikePrice: 79500,
    optionType: 'PUT',
    quantity: 40,
    buyPrice: 200,
    sellPrice: 225,
    status: 'CLOSED',
    broker: 'Zerodha',
    charges: dayLoss.charges,
    grossPnl: 1000,
    netPnl: Calc.round2(1000 - dayLoss.charges.total),
    entryTime: yesterdayDate.toISOString(),
    exitTime: yesterdayDate.toISOString(),
  };
  remoteDocs.set(yesterdayTrade.id, yesterdayTrade);

  let subscriber = null;
  const sandbox = {
    console, Date, Math, Number, String, Array, Set, Map, JSON, Error, Promise,
    setTimeout, clearTimeout, structuredClone,
    location: { protocol: 'http:' },
    confirm: () => true,
    document: {
      hidden: false,
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl('dyn', tag),
      addEventListener: (ev, fn) => { (docListeners[ev] ||= []).push(fn); },
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'charges-config.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'calculator.js'), 'utf8'), sandbox);
  sandbox.FirebaseTradeStore = {
    async init() {
      return { ok: true, trades: Array.from(remoteDocs.values()) };
    },
    async upsertTrade(trade) {
      remoteDocs.set(trade.id, trade);
      if (subscriber) subscriber(Array.from(remoteDocs.values()));
      return trade;
    },
    async deleteTrade(id) {
      remoteDocs.delete(id);
      if (subscriber) subscriber(Array.from(remoteDocs.values()));
    },
    subscribe(fn) {
      subscriber = fn;
      return () => {};
    },
  };
  vm.runInNewContext(appSource, sandbox);

  for (const fn of (docListeners.DOMContentLoaded || [])) {
    await fn();
  }
  assert.ok(elements.get('ledgerSubtitle').textContent.includes('Cloud Firestore'));
  assert.strictEqual(elements.get('filterDate').value, todayKey, 'Date filter must default to today');
  assert.strictEqual(elements.get('tradesList').innerHTML, '', 'Yesterday trade must not appear on Today view');
  assert.ok(elements.get('daySummary').innerHTML.includes("Today's Total Summary"));
  assert.ok(elements.get('daySummary').innerHTML.includes('0 trades'));

  // Save a new trade for today
  await elements.get('fabNewTrade').dispatchEvent({ type: 'click' });
  await elements.get('tradeForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
  assert.strictEqual(remoteDocs.size, 2);
  assert.strictEqual(elements.get('filterDate').value, todayKey);
  assert.ok(elements.get('tradesList').innerHTML.includes('NIFTY 24500'));
  assert.strictEqual(elements.get('tradesList').innerHTML.includes('SENSEX 79500'), false);
  assert.ok(elements.get('daySummary').innerHTML.includes('1 trade'));

  // Test Day Charges modal via daySummary click
  await elements.get('daySummary').dispatchEvent({
    type: 'click',
    target: { closest: (sel) => (sel.includes('day-charges') ? {} : null) },
  });
  assert.strictEqual(elements.get('chargesModalTitle').textContent, 'Day Charges Breakdown');
  assert.strictEqual(elements.get('chargesModal').classList.contains('hidden'), false);

  // Navigate back 1 day to yesterday and verify only yesterday's card & summary show
  await elements.get('btnPrevDay').dispatchEvent({ type: 'click' });
  assert.strictEqual(elements.get('filterDate').value, yesterdayKey);
  assert.ok(elements.get('tradesList').innerHTML.includes('SENSEX 79500'));
  assert.strictEqual(elements.get('tradesList').innerHTML.includes('NIFTY 24500'), false);
  assert.ok(elements.get('daySummary').innerHTML.includes('Day Total Summary'));
  assert.ok(elements.get('daySummary').innerHTML.includes('1 trade'));

  // Navigate to an empty older date and verify empty state jump buttons appear
  elements.get('filterDate').value = olderKey;
  await elements.get('filterDate').dispatchEvent({ type: 'change' });
  assert.strictEqual(elements.get('tradesList').innerHTML, '');
  assert.strictEqual(elements.get('emptyState').classList.contains('hidden'), false);
  assert.ok(elements.get('emptyActions').innerHTML.includes(yesterdayKey));

  // Return to Today via Today button
  await elements.get('btnToday').dispatchEvent({ type: 'click' });
  assert.strictEqual(elements.get('filterDate').value, todayKey);
  assert.ok(elements.get('tradesList').innerHTML.includes('NIFTY 24500'));

  // Test multi-buy & multi-sell workflow in the modal form
  await elements.get('fabNewTrade').dispatchEvent({ type: 'click' });
  await elements.get('btnAddBuyLeg').dispatchEvent({ type: 'click' });
  // Simulate typing 105.00 into Buy #2 price
  await elements.get('buyLegsList').dispatchEvent({
    type: 'input',
    target: {
      value: '105.00',
      closest: (sel) => {
        if (sel === 'input[data-leg-field]') {
          return {
            value: '105.00',
            getAttribute: () => 'price',
            closest: () => ({ getAttribute: () => '1' }),
          };
        }
        return null;
      },
    },
  });
  assert.strictEqual(elements.get('qtyMismatchBanner').classList.contains('hidden'), false);
  assert.ok(elements.get('buyLegsSummary').textContent.includes('2 orders • 150 qty'));

  // Add Sell #2 (should auto-fill remaining 75 qty) and type 160.00
  await elements.get('btnAddSellLeg').dispatchEvent({ type: 'click' });
  await elements.get('sellLegsList').dispatchEvent({
    type: 'input',
    target: {
      value: '160.00',
      closest: (sel) => {
        if (sel === 'input[data-leg-field]') {
          return {
            value: '160.00',
            getAttribute: () => 'price',
            closest: () => ({ getAttribute: () => '1' }),
          };
        }
        return null;
      },
    },
  });
  assert.strictEqual(elements.get('qtyMismatchBanner').classList.contains('hidden'), true);
  assert.ok(elements.get('sellLegsSummary').textContent.includes('2 orders • 150 qty'));
  assert.ok(elements.get('liveCalcPreview').innerHTML.includes('Est. Charges (4 orders)'));

  await elements.get('tradeForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
  assert.strictEqual(remoteDocs.size, 3);
  const multiSaved = Array.from(remoteDocs.values()).find((t) => Array.isArray(t.buyOrders) && t.buyOrders.length === 2);
  assert.ok(multiSaved, 'Expected multi-buy trade saved to Firestore');
  assert.strictEqual(multiSaved.quantity, 150);
  assert.strictEqual(multiSaved.sellOrders.length, 2);
  assert.strictEqual(multiSaved.orderCount, 4);
  assert.strictEqual(multiSaved.buyPrice, 115);
  assert.strictEqual(multiSaved.sellPrice, 150);
  assert.strictEqual(multiSaved.charges.brokerage, 80);
  const firstTodayTrade = Array.from(remoteDocs.values()).find((t) => t.id !== yesterdayTrade.id && t.id !== multiSaved.id);
  assert.ok(firstTodayTrade, 'Expected initial today trade in Firestore');
  assert.ok(elements.get('tradesList').innerHTML.includes('2B · 2S'));
  assert.ok(elements.get('tradesList').innerHTML.includes('Buys (2)'));
  assert.ok(elements.get('tradesList').innerHTML.includes('Sells (2)'));

  // Trade cards must default to collapsed (header-only)
  const initialLedgerHtml = elements.get('tradesList').innerHTML;
  assert.strictEqual(initialLedgerHtml.includes('is-expanded'), false, 'Trade cards must be collapsed by default');
  assert.strictEqual(initialLedgerHtml.includes('aria-expanded="true"'), false, 'No trade card should start aria-expanded="true"');
  assert.ok(initialLedgerHtml.includes('aria-expanded="false"'));
  assert.ok(initialLedgerHtml.includes('class="trade-card-details hidden"'));

  // Clicking header expands only that card independently
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: {
      closest: () => ({
        getAttribute: (k) => (k === 'data-action' ? 'toggle-details' : k === 'data-id' ? multiSaved.id : null),
      }),
    },
  });
  let afterFirstExpandHtml = elements.get('tradesList').innerHTML;
  assert.ok(afterFirstExpandHtml.includes(`class="trade-card is-expanded" data-trade-id="${multiSaved.id}"`));
  assert.strictEqual(afterFirstExpandHtml.includes(`class="trade-card is-expanded" data-trade-id="${firstTodayTrade.id}"`), false, 'Expanding one card must not expand sibling cards');

  // Clicking sibling header expands both independently
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: {
      closest: () => ({
        getAttribute: (k) => (k === 'data-action' ? 'toggle-details' : k === 'data-id' ? firstTodayTrade.id : null),
      }),
    },
  });
  const afterBothExpandHtml = elements.get('tradesList').innerHTML;
  assert.ok(afterBothExpandHtml.includes(`class="trade-card is-expanded" data-trade-id="${multiSaved.id}"`));
  assert.ok(afterBothExpandHtml.includes(`class="trade-card is-expanded" data-trade-id="${firstTodayTrade.id}"`));
  assert.strictEqual(afterBothExpandHtml.includes('class="trade-card-details hidden"'), false);

  // Clicking multiSaved header again collapses only multiSaved while keeping sibling open
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: {
      closest: () => ({
        getAttribute: (k) => (k === 'data-action' ? 'toggle-details' : k === 'data-id' ? multiSaved.id : null),
      }),
    },
  });
  const afterSecondClickHtml = elements.get('tradesList').innerHTML;
  assert.strictEqual(afterSecondClickHtml.includes(`class="trade-card is-expanded" data-trade-id="${multiSaved.id}"`), false, 'Second click on header must close card');
  assert.ok(afterSecondClickHtml.includes(`class="trade-card is-expanded" data-trade-id="${firstTodayTrade.id}"`), 'Sibling card must stay open independently');

  // Navigating away and back resets cards to header-only collapsed state
  await elements.get('btnPrevDay').dispatchEvent({ type: 'click' });
  await elements.get('btnToday').dispatchEvent({ type: 'click' });
  assert.strictEqual(elements.get('tradesList').innerHTML.includes('is-expanded'), false, 'Date navigation must reset cards to collapsed header-only');

  // Verify in-place DOM branch (when card and details elements exist in real DOM)
  const mockDetailsEl = makeEl('mockDetails');
  mockDetailsEl.classList.add('hidden');
  const mockCardEl = makeEl('mockCard');
  mockCardEl.querySelector = (sel) => (sel === '.trade-card-details' ? mockDetailsEl : null);
  let ariaExpandedVal = 'false';
  const mockToggleBtn = {
    getAttribute: (k) => (k === 'data-action' ? 'toggle-details' : k === 'data-id' ? multiSaved.id : null),
    setAttribute: (k, v) => { if (k === 'aria-expanded') ariaExpandedVal = v; },
    closest: (sel) => (sel === '.trade-card' ? mockCardEl : null),
  };
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: { closest: () => mockToggleBtn },
  });
  assert.strictEqual(mockCardEl.classList.contains('is-expanded'), true);
  assert.strictEqual(mockDetailsEl.classList.contains('hidden'), false);
  assert.strictEqual(ariaExpandedVal, 'true');

  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: { closest: () => mockToggleBtn },
  });
  assert.strictEqual(mockCardEl.classList.contains('is-expanded'), false);
  assert.strictEqual(mockDetailsEl.classList.contains('hidden'), true);
  assert.strictEqual(ariaExpandedVal, 'false');

  // Test Edit & Charges modal on multi-leg card
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: {
      closest: () => ({
        getAttribute: (k) => (k === 'data-action' ? 'edit' : k === 'data-id' ? multiSaved.id : null),
      }),
    },
  });
  assert.strictEqual(elements.get('brokerageOrderInput').value, '20');
  await elements.get('tradesList').dispatchEvent({
    type: 'click',
    target: {
      closest: () => ({
        getAttribute: (k) => (k === 'data-action' ? 'charges' : k === 'data-id' ? multiSaved.id : null),
      }),
    },
  });
  assert.ok(elements.get('chargesModalBody').innerHTML.includes('Executed Orders'));
  assert.ok(elements.get('chargesModalBody').innerHTML.includes('Brokerage (4 orders)'));

  // Test selecting Sahi in the calculator updates brokerage/order to ₹10 and calculates Sahi charges
  await elements.get('fabNewTrade').dispatchEvent({ type: 'click' });
  elements.get('brokerInput').value = 'Sahi';
  await elements.get('brokerInput').dispatchEvent({ type: 'change' });
  assert.strictEqual(elements.get('brokerageOrderInput').value, '10');
  await elements.get('tradeForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
  const sahiSaved = Array.from(remoteDocs.values()).find((t) => t.broker === 'Sahi');
  assert.ok(sahiSaved, 'Expected Sahi trade saved to Firestore');
  assert.strictEqual(sahiSaved.charges.brokerage, 20);
  assert.ok(elements.get('tradesList').innerHTML.includes('Sahi'));

  const newIds = Array.from(remoteDocs.keys()).filter((id) => id !== yesterdayTrade.id);
  for (const id of newIds) {
    const savedDoc = remoteDocs.get(id);
    assert.strictEqual('expiryDate' in savedDoc, false, 'expiryDate must not be stored in DB');
    await sandbox.FirebaseTradeStore.deleteTrade(id);
  }
  await sandbox.FirebaseTradeStore.deleteTrade(yesterdayTrade.id);
  assert.strictEqual(remoteDocs.size, 0);

  console.log('4. Testing self-contained production.html & Firebase Hosting config...');
  const prodPath = path.join(__dirname, '..', 'production.html');
  const hostingPath = path.join(__dirname, '..', 'public', 'index.html');
  assert.strictEqual(fs.existsSync(prodPath), true, 'production.html must exist');
  assert.strictEqual(fs.existsSync(hostingPath), true, 'public/index.html must exist');
  const prodHtml = fs.readFileSync(prodPath, 'utf8');
  assert.strictEqual(prodHtml, buildProductionHtml(), 'production.html must match npm run build output');
  assert.strictEqual(fs.readFileSync(hostingPath, 'utf8'), prodHtml, 'public/index.html must match production.html');
  const firebaseJson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'firebase.json'), 'utf8'));
  const firebaserc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.firebaserc'), 'utf8'));
  assert.strictEqual(firebaseJson.hosting.public, 'public');
  assert.strictEqual(firebaserc.projects.default, 'option-data-629cf');
  assert.strictEqual(prodHtml.includes('<link rel="stylesheet"'), false, 'production.html must inline CSS');
  assert.strictEqual(prodHtml.includes('<script src='), false, 'production.html must inline all scripts');
  assert.strictEqual(prodHtml.includes('localStorage'), false, 'production.html must not use localStorage');

  const inlineScripts = Array.from(prodHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)).map((m) => m[1]);
  assert.strictEqual(inlineScripts.length, 4, 'production.html must contain 4 inline script blocks');

  // Test production.html end-to-end on file:// and content:// using real firebase-db REST adapter
  for (const protocol of ['file:', 'content:']) {
    const prodElements = new Map();
    for (const m of prodHtml.matchAll(/id="([^"]+)"/g)) {
      prodElements.set(m[1], makeEl(m[1]));
    }
    const prodDocListeners = {};
    const restStore = new Map();
    let activeInterval = null;
    const prodSandbox = {
      console, Date, Math, Number, String, Array, Set, Map, JSON, Error, Promise,
      encodeURIComponent,
      setTimeout, clearTimeout,
      setInterval: (fn) => { activeInterval = fn; return 1; },
      clearInterval: () => { activeInterval = null; },
      structuredClone,
      location: { protocol },
      confirm: () => true,
      fetch: async (url, opts = {}) => {
        const parsed = new URL(url);
        const parts = parsed.pathname.split('/documents/trades');
        const tail = parts[1] || '';
        const method = String(opts.method || 'GET').toUpperCase();
        if (method === 'GET') {
          const docs = Array.from(restStore.entries()).map(([id, fields]) => ({
            name: `projects/option-data-629cf/databases/(default)/documents/trades/${id}`,
            fields,
          }));
          return { ok: true, status: 200, json: async () => ({ documents: docs }) };
        }
        if (method === 'PATCH') {
          const id = decodeURIComponent(tail.replace(/^\//, ''));
          const body = JSON.parse(opts.body || '{}');
          restStore.set(id, body.fields);
          return { ok: true, status: 200, json: async () => ({ name: id, fields: body.fields }) };
        }
        if (method === 'DELETE') {
          const id = decodeURIComponent(tail.replace(/^\//, ''));
          restStore.delete(id);
          return { ok: true, status: 200, json: async () => ({}) };
        }
        return { ok: false, status: 405, json: async () => ({ error: { message: 'Method not allowed' } }) };
      },
      document: {
        hidden: false,
        getElementById: (id) => prodElements.get(id) || null,
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('dyn', tag),
        addEventListener: (ev, fn) => { (prodDocListeners[ev] ||= []).push(fn); },
      },
    };
    prodSandbox.globalThis = prodSandbox;
    prodSandbox.window = prodSandbox;

    for (const scriptText of inlineScripts) {
      vm.runInNewContext(scriptText, prodSandbox);
    }
    assert.ok(prodSandbox.FirebaseTradeStore && prodSandbox.FirebaseTradeStore.config.projectId === 'option-data-629cf');

    // Verify codec round-trip for integers, floats, null, arrays, and maps
    const sampleObj = {
      id: '9001',
      quantity: 150,
      netPnl: 1053.42,
      sellPrice: null,
      buyOrders: [{ quantity: 75, price: 120 }, { quantity: 75, price: 100.5 }],
      charges: { brokerage: 60, total: 112.45 },
    };
    const encoded = prodSandbox.FirebaseTradeStore._restCodec.toFirestoreFields(sampleObj);
    const decoded = prodSandbox.FirebaseTradeStore._restCodec.fromFirestoreFields(encoded);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(decoded)), sampleObj);

    for (const fn of (prodDocListeners.DOMContentLoaded || [])) {
      await fn();
    }
    assert.ok(prodElements.get('ledgerSubtitle').textContent.includes('Cloud Firestore'), `Expected connected status on ${protocol}`);
    assert.strictEqual(prodElements.get('filterDate').value, todayKey);
    await prodElements.get('fabNewTrade').dispatchEvent({ type: 'click' });
    await prodElements.get('tradeForm').dispatchEvent({ type: 'submit', preventDefault: () => {} });
    assert.strictEqual(restStore.size, 1, `Expected trade saved via Firestore REST on ${protocol}`);
    assert.ok(prodElements.get('tradesList').innerHTML.includes('NIFTY 24500'));

    // Test delete via REST
    const [savedRestId] = Array.from(restStore.keys());
    await prodSandbox.FirebaseTradeStore.deleteTrade(savedRestId);
    assert.strictEqual(restStore.size, 0);
    assert.strictEqual(typeof activeInterval, 'function');
  }

  console.log('All Firebase-only, calculator, day-by-day, & production.html tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
