(function () {
  'use strict';

  const Calc = window.OptionCalculator;
  const FirebaseStore = window.FirebaseTradeStore;

  function formatDateKey(date = new Date()) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  function parseDateKey(dateKey) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || '').trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const d = new Date(year, month, day);
    if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) {
      return null;
    }
    return d;
  }

  function shiftDateKey(dateKey, deltaDays) {
    const d = parseDateKey(dateKey) || new Date();
    d.setDate(d.getDate() + deltaDays);
    return formatDateKey(d);
  }

  const initialTodayKey = formatDateKey(new Date());

  const state = {
    trades: [],
    firebaseStatus: 'connecting', // 'connecting' | 'connected' | 'error'
    firebaseError: '',
    unsubscribeFirestore: null,
    todayDateKey: initialTodayKey,
    expandedTradeIds: new Set(),
    filters: {
      date: initialTodayKey,
      search: '',
      symbol: 'ALL',
      broker: 'ALL',
    },
    form: {
      buyLegs: [{ quantity: '75', price: '125.00' }],
      sellLegs: [{ quantity: '75', price: '140.00' }],
    },
    toastTimer: null,
  };

  const dom = {};

  function cacheDom() {
    const ids = [
      'fabNewTrade', 'tradeModal', 'formHeading', 'btnCancelEdit', 'tradeForm', 'editingTradeId',
      'symbolInput', 'optionTypeInput', 'strikePriceInput',
      'buyLegsSummary', 'btnAddBuyLeg', 'buyLegsList',
      'sellLegsSummary', 'btnAddSellLeg', 'sellLegsList',
      'qtyMismatchBanner', 'liveCalcPreview',
      'brokerInput', 'brokerageOrderInput',
      'entryTimeInput', 'exitTimeInput',
      'btnSaveTrade', 'btnResetForm',
      'ledgerSubtitle', 'btnPrevDay', 'filterDate', 'btnNextDay', 'btnToday',
      'recordedDaysStrip', 'daySummary',
      'searchInput', 'filterSymbol', 'filterBroker',
      'tradesList', 'emptyState', 'emptyActions',
      'chargesModal', 'chargesModalTitle', 'chargesModalSubtitle', 'chargesModalBody',
      'toast',
    ];
    for (const id of ids) {
      dom[id] = document.getElementById(id);
    }
  }

  // Formatting Helpers
  function formatInr(value, { signed = false } = {}) {
    const num = Number(value) || 0;
    const abs = Math.abs(num);
    const formatted = abs.toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (signed) {
      if (num > 0) return `+₹${formatted}`;
      if (num < 0) return `-₹${formatted}`;
      return `₹${formatted}`;
    }
    return num < 0 ? `-₹${formatted}` : `₹${formatted}`;
  }

  function formatDateTimeShort(isoString) {
    if (!isoString) return '—';
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return isoString;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }

  function formatDateDisplay(dateKey, { short = false } = {}) {
    const d = parseDateKey(dateKey);
    if (!d) return dateKey || '—';
    if (short) {
      const sameYear = d.getFullYear() === (parseDateKey(state.todayDateKey)?.getFullYear() ?? d.getFullYear());
      return d.toLocaleDateString('en-IN', sameYear
        ? { day: '2-digit', month: 'short' }
        : { day: '2-digit', month: 'short', year: '2-digit' });
    }
    return d.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  function getTradeDateKey(trade) {
    const raw = trade?.entryTime || trade?.exitTime;
    if (raw) {
      const d = new Date(raw);
      if (!Number.isNaN(d.getTime())) return formatDateKey(d);
    }
    const idNum = Number(trade?.id);
    if (Number.isFinite(idNum) && idNum > 1000000000000) {
      const d = new Date(idNum);
      if (!Number.isNaN(d.getTime())) return formatDateKey(d);
    }
    return '';
  }

  function setSelectedDate(dateKey, { render = true } = {}) {
    const parsed = parseDateKey(dateKey);
    const nextKey = parsed ? formatDateKey(parsed) : state.todayDateKey;
    if (nextKey !== state.filters.date) {
      state.expandedTradeIds.clear();
    }
    state.filters.date = nextKey;
    if (dom.filterDate) dom.filterDate.value = nextKey;
    if (render) renderLedger();
  }

  function syncCurrentDateRollover() {
    const nowKey = formatDateKey(new Date());
    if (nowKey === state.todayDateKey) return;
    const wasViewingToday = state.filters.date === state.todayDateKey;
    state.todayDateKey = nowKey;
    if (wasViewingToday) {
      setSelectedDate(nowKey, { render: false });
    }
    renderLedger();
  }

  function isoToLocalInputValue(isoString) {
    const date = isoString ? new Date(isoString) : new Date();
    if (Number.isNaN(date.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function localInputValueToIso(val) {
    if (!val) return new Date().toISOString();
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    dom.toast.textContent = message;
    dom.toast.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.add('hidden');
    }, 3200);
  }

  // Storage Layer (Firebase Cloud Firestore Only)
  async function connectFirebase() {
    if (!FirebaseStore) {
      state.firebaseStatus = 'error';
      state.firebaseError = 'Firebase module failed to load';
      renderAll();
      return;
    }

    state.firebaseStatus = 'connecting';
    state.firebaseError = '';
    renderAll();

    const result = await FirebaseStore.init();
    if (!result.ok) {
      state.firebaseStatus = 'error';
      state.firebaseError = result.error?.message || 'Unable to connect to Firebase';
      renderAll();
      showToast(`Firebase error: ${state.firebaseError}`);
      return;
    }

    state.firebaseStatus = 'connected';
    state.firebaseError = '';
    state.trades = result.trades || [];
    renderAll();

    if (typeof state.unsubscribeFirestore === 'function') {
      state.unsubscribeFirestore();
    }
    state.unsubscribeFirestore = FirebaseStore.subscribe(
      (liveTrades) => {
        state.firebaseStatus = 'connected';
        state.firebaseError = '';
        state.trades = liveTrades;
        renderAll();
      },
      (err) => {
        state.firebaseStatus = 'error';
        state.firebaseError = err?.message || 'Firestore connection error';
        renderAll();
      }
    );
  }

  function generateTradeId() {
    let id = String(Date.now());
    while (state.trades.some((t) => t.id === id)) {
      id = String(Number(id) + 1 || Date.now());
    }
    return id;
  }

  function assertFirebaseReady() {
    if (state.firebaseStatus !== 'connected' || !FirebaseStore) {
      throw new Error(state.firebaseError || 'Firebase Cloud Firestore is not connected');
    }
  }

  async function dbCreateTrade(tradePayload) {
    assertFirebaseReady();
    const id = String(tradePayload.id || generateTradeId());
    const saved = await FirebaseStore.upsertTrade({ ...tradePayload, id });
    if (!state.trades.some((t) => t.id === saved.id)) {
      state.trades.unshift(saved);
    }
    return saved;
  }

  async function dbUpdateTrade(tradeId, tradePayload) {
    assertFirebaseReady();
    const saved = await FirebaseStore.upsertTrade({ ...tradePayload, id: tradeId });
    const idx = state.trades.findIndex((t) => t.id === tradeId);
    if (idx !== -1) state.trades[idx] = saved;
    return saved;
  }

  async function dbDeleteTrade(tradeId) {
    assertFirebaseReady();
    await FirebaseStore.deleteTrade(tradeId);
    state.trades = state.trades.filter((t) => t.id !== tradeId);
  }

  // Calculator Form Logic
  function syncSegmentedButtons(groupAttr, value) {
    document.querySelectorAll(`[${groupAttr}]`).forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute(groupAttr) === value);
    });
  }

  function resetCalculatorForm() {
    dom.editingTradeId.value = '';
    dom.formHeading.textContent = 'Option Calculator & New Trade';
    dom.btnSaveTrade.textContent = 'Save Trade';

    dom.symbolInput.value = 'NIFTY';
    dom.optionTypeInput.value = 'CALL';
    syncSegmentedButtons('data-option-type', 'CALL');
    dom.strikePriceInput.value = '24500';
    state.form.buyLegs = [{ quantity: '75', price: '125.00' }];
    state.form.sellLegs = [{ quantity: '75', price: '140.00' }];
    renderLegRows('buy');
    renderLegRows('sell');
    dom.brokerInput.value = 'Dhan';
    dom.brokerageOrderInput.value = String(Calc.getBrokerChargesConfig('Dhan', 'NSE').brokeragePerOrder);
    dom.entryTimeInput.value = isoToLocalInputValue();
    dom.exitTimeInput.value = isoToLocalInputValue();
    updateFormLiveSummary();
  }

  function renderLegRows(side) {
    const isBuy = side === 'buy';
    const legs = isBuy ? state.form.buyLegs : state.form.sellLegs;
    const listEl = isBuy ? dom.buyLegsList : dom.sellLegsList;
    if (!listEl) return;

    const canRemove = legs.length > 1;
    const priceLabel = isBuy ? 'Buy price' : 'Sell price';
    listEl.innerHTML = legs.map((leg, idx) => `
      <div class="leg-row" data-leg-side="${side}" data-leg-index="${idx}">
        <span class="leg-index tabular">#${idx + 1}</span>
        <input
          type="number"
          step="1"
          min="1"
          value="${escapeHtml(leg.quantity)}"
          placeholder="Qty"
          data-leg-field="quantity"
          aria-label="${isBuy ? 'Buy' : 'Sell'} entry ${idx + 1} quantity"
          required
        />
        <input
          type="number"
          step="0.01"
          min="0"
          value="${escapeHtml(leg.price)}"
          placeholder="0.00"
          data-leg-field="price"
          aria-label="${priceLabel} entry ${idx + 1}"
          required
        />
        <button
          type="button"
          class="leg-remove-btn"
          data-remove-leg="${side}"
          data-leg-index="${idx}"
          aria-label="Remove ${side} entry ${idx + 1}"
          ${canRemove ? '' : 'disabled'}
        >&times;</button>
      </div>
    `).join('');
  }

  function summarizeFormLegs(legs) {
    let qty = 0;
    let value = 0;
    for (const leg of legs) {
      const q = Math.max(0, Math.floor(Number(leg.quantity) || 0));
      const p = Math.max(0, Number(leg.price) || 0);
      qty += q;
      value = Calc.round2(value + Calc.round2(q * p));
    }
    const avg = qty > 0 ? Calc.round2(value / qty) : 0;
    return { count: legs.length, qty, value, avg };
  }

  function updateFormLiveSummary() {
    const buySum = summarizeFormLegs(state.form.buyLegs);
    const sellSum = summarizeFormLegs(state.form.sellLegs);

    if (dom.buyLegsSummary) {
      dom.buyLegsSummary.textContent = `${buySum.count} order${buySum.count === 1 ? '' : 's'} • ${buySum.qty} qty • Avg ${formatInr(buySum.avg)}`;
    }
    if (dom.sellLegsSummary) {
      dom.sellLegsSummary.textContent = `${sellSum.count} order${sellSum.count === 1 ? '' : 's'} • ${sellSum.qty} qty • Avg ${formatInr(sellSum.avg)}`;
    }

    if (dom.qtyMismatchBanner) {
      if (buySum.qty === sellSum.qty) {
        dom.qtyMismatchBanner.classList.add('hidden');
        dom.qtyMismatchBanner.innerHTML = '';
      } else {
        dom.qtyMismatchBanner.classList.remove('hidden');
        const diff = buySum.qty - sellSum.qty;
        if (diff > 0) {
          const singleSellBtn = state.form.sellLegs.length === 1
            ? `<button type="button" class="btn-mini" data-fix-qty="match-single-sell">Set Sell = ${buySum.qty}</button>`
            : '';
          dom.qtyMismatchBanner.innerHTML = `
            <span>Buy (${buySum.qty} qty) &gt; Sell (${sellSum.qty} qty) • ${diff} qty remaining</span>
            <div class="qty-mismatch-actions">
              <button type="button" class="btn-mini" data-fix-qty="add-sell">+ Add Sell (${diff})</button>
              ${singleSellBtn}
            </div>
          `;
        } else {
          const singleSellBtn = state.form.sellLegs.length === 1 && buySum.qty > 0
            ? `<button type="button" class="btn-mini" data-fix-qty="match-single-sell">Set Sell = ${buySum.qty}</button>`
            : '';
          dom.qtyMismatchBanner.innerHTML = `
            <span>Sell qty (${sellSum.qty}) exceeds Buy qty (${buySum.qty}) by ${Math.abs(diff)} qty</span>
            <div class="qty-mismatch-actions">${singleSellBtn}</div>
          `;
        }
      }
    }

    if (dom.liveCalcPreview) {
      const previewBuyLegs = state.form.buyLegs.map((l) => ({
        quantity: Math.max(1, Math.floor(Number(l.quantity) || 0)),
        price: Math.max(0, Number(l.price) || 0),
      }));
      const previewSellLegs = state.form.sellLegs
        .map((l) => ({
          quantity: Math.max(0, Math.floor(Number(l.quantity) || 0)),
          price: Math.max(0, Number(l.price) || 0),
        }))
        .filter((l) => l.quantity > 0);
      const preview = Calc.calculateOptionMetrics({
        symbol: dom.symbolInput.value || 'NIFTY',
        strikePrice: dom.strikePriceInput.value || 24500,
        optionType: dom.optionTypeInput.value || 'CALL',
        buyOrders: previewBuyLegs,
        sellOrders: previewSellLegs,
        status: 'CLOSED',
        broker: dom.brokerInput.value || 'Dhan',
        brokeragePerOrder: dom.brokerageOrderInput.value,
      });
      const netCls = preview.netPnl > 0 ? 'profit-text' : preview.netPnl < 0 ? 'loss-text' : '';
      const grossCls = preview.grossPnl > 0 ? 'profit-text' : preview.grossPnl < 0 ? 'loss-text' : '';

      dom.liveCalcPreview.innerHTML = `
        <div class="live-calc-item">
          <div class="live-calc-label">Avg Buy → Avg Sell</div>
          <div class="live-calc-val">${formatInr(preview.buyPrice)} → ${formatInr(preview.sellPrice)}</div>
        </div>
        <div class="live-calc-item">
          <div class="live-calc-label">Est. Charges (${preview.orderCount} orders)</div>
          <div class="live-calc-val">${formatInr(preview.charges.total)}</div>
        </div>
        <div class="live-calc-item">
          <div class="live-calc-label">Gross P&amp;L</div>
          <div class="live-calc-val ${grossCls}">${formatInr(preview.grossPnl, { signed: true })}</div>
        </div>
        <div class="live-calc-item">
          <div class="live-calc-label">Est. Net P&amp;L</div>
          <div class="live-calc-val ${netCls}">${formatInr(preview.netPnl, { signed: true })}</div>
        </div>
      `;
    }
  }

  function openNewTradeModal() {
    resetCalculatorForm();
    dom.tradeModal.classList.remove('hidden');
    dom.symbolInput.focus();
  }

  function loadTradeIntoCalculator(trade) {
    dom.editingTradeId.value = trade.id;
    dom.formHeading.textContent = `Edit Trade #${trade.id}`;
    dom.btnSaveTrade.textContent = 'Update Trade';

    if (![...dom.symbolInput.options].some((o) => o.value === trade.symbol)) {
      const opt = document.createElement('option');
      opt.value = trade.symbol;
      opt.textContent = trade.symbol;
      dom.symbolInput.appendChild(opt);
    }
    dom.symbolInput.value = trade.symbol;
    dom.optionTypeInput.value = trade.optionType;
    syncSegmentedButtons('data-option-type', trade.optionType);
    dom.strikePriceInput.value = String(trade.strikePrice);

    const buyOrders = Array.isArray(trade.buyOrders) && trade.buyOrders.length > 0
      ? trade.buyOrders
      : [{ quantity: trade.quantity, price: trade.buyPrice }];
    const sellOrders = Array.isArray(trade.sellOrders) && trade.sellOrders.length > 0
      ? trade.sellOrders
      : [{
          quantity: trade.sellQuantity ?? trade.quantity,
          price: trade.sellPrice !== null && trade.sellPrice !== undefined ? trade.sellPrice : 0,
        }];

    state.form.buyLegs = buyOrders.map((leg) => ({
      quantity: String(leg.quantity),
      price: String(leg.price),
    }));
    state.form.sellLegs = sellOrders.map((leg) => ({
      quantity: String(leg.quantity),
      price: String(leg.price),
    }));
    renderLegRows('buy');
    renderLegRows('sell');

    // Add custom broker option dynamically if needed
    if (![...dom.brokerInput.options].some((o) => o.value === trade.broker)) {
      const opt = document.createElement('option');
      opt.value = trade.broker;
      opt.textContent = trade.broker;
      dom.brokerInput.appendChild(opt);
    }
    dom.brokerInput.value = trade.broker;

    const orderDivisor = Math.max(1, buyOrders.length + sellOrders.length);
    dom.brokerageOrderInput.value = String(Calc.round2((trade.charges?.brokerage || 20) / orderDivisor));

    dom.entryTimeInput.value = isoToLocalInputValue(trade.entryTime);
    dom.exitTimeInput.value = trade.exitTime ? isoToLocalInputValue(trade.exitTime) : isoToLocalInputValue();
    updateFormLiveSummary();

    dom.tradeModal.classList.remove('hidden');
    dom.symbolInput.focus();
  }

  // Rendering Ledger
  function populateFilterDropdowns() {
    const symbols = Array.from(new Set(state.trades.map((t) => t.symbol))).sort();
    const brokers = Array.from(new Set(state.trades.map((t) => t.broker))).sort();

    const prevSym = dom.filterSymbol.value;
    dom.filterSymbol.innerHTML = '<option value="ALL">All Symbols</option>' +
      symbols.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    if (symbols.includes(prevSym)) dom.filterSymbol.value = prevSym;

    const prevBrk = dom.filterBroker.value;
    dom.filterBroker.innerHTML = '<option value="ALL">All Brokers</option>' +
      brokers.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('');
    if (brokers.includes(prevBrk)) dom.filterBroker.value = prevBrk;
  }

  function getDayTrades(dateKey = state.filters.date) {
    return state.trades.filter((t) => getTradeDateKey(t) === dateKey);
  }

  function getFilteredTrades(dayTrades = getDayTrades(state.filters.date)) {
    const q = state.filters.search.trim().toLowerCase();
    const filtered = dayTrades.filter((t) => {
      if (state.filters.symbol !== 'ALL' && t.symbol !== state.filters.symbol) return false;
      if (state.filters.broker !== 'ALL' && t.broker !== state.filters.broker) return false;
      if (q) {
        const hay = `${t.symbol} ${t.strikePrice} ${t.optionType} ${t.broker}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => Date.parse(b.entryTime) - Date.parse(a.entryTime));
    return filtered;
  }

  function getRecordedDayStats() {
    const dayMap = new Map();
    for (const trade of state.trades) {
      const key = getTradeDateKey(trade);
      if (!key) continue;
      const entry = dayMap.get(key) || { dateKey: key, count: 0, netPnl: 0 };
      entry.count += 1;
      entry.netPnl = Calc.round2(entry.netPnl + (Number(trade.netPnl) || 0));
      dayMap.set(key, entry);
    }
    return dayMap;
  }

  function renderDateControls(dayStatsMap) {
    const selectedDate = state.filters.date;
    if (dom.filterDate) dom.filterDate.value = selectedDate;

    const isToday = selectedDate === state.todayDateKey;
    if (dom.btnToday) {
      dom.btnToday.classList.toggle('is-today', isToday);
      dom.btnToday.textContent = 'Today';
    }

    let maxNavDate = state.todayDateKey;
    for (const key of dayStatsMap.keys()) {
      if (key > maxNavDate) maxNavDate = key;
    }
    if (dom.btnNextDay) {
      dom.btnNextDay.disabled = selectedDate >= maxNavDate;
    }

    if (!dom.recordedDaysStrip) return;
    if (state.trades.length === 0) {
      dom.recordedDaysStrip.classList.add('hidden');
      dom.recordedDaysStrip.innerHTML = '';
      return;
    }

    const sortedRecordedKeys = Array.from(dayStatsMap.keys())
      .filter((k) => k !== state.todayDateKey)
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 20);

    const pillKeys = [state.todayDateKey, ...sortedRecordedKeys];
    if (!pillKeys.includes(selectedDate) && dayStatsMap.has(selectedDate)) {
      pillKeys.push(selectedDate);
    }

    dom.recordedDaysStrip.classList.remove('hidden');
    dom.recordedDaysStrip.innerHTML = pillKeys.map((key) => {
      const stats = dayStatsMap.get(key) || { count: 0, netPnl: 0 };
      const activeClass = key === selectedDate ? 'active' : '';
      const dotClass = stats.count === 0
        ? ''
        : stats.netPnl > 0
          ? 'profit'
          : stats.netPnl < 0
            ? 'loss'
            : '';
      const label = key === state.todayDateKey
        ? 'Today'
        : formatDateDisplay(key, { short: true });
      return `
        <button type="button" class="day-pill ${activeClass}" data-date-key="${escapeHtml(key)}">
          <span class="day-pill-dot ${dotClass}" aria-hidden="true"></span>
          <span>${escapeHtml(label)}</span>
          <span class="day-pill-count tabular">(${stats.count})</span>
        </button>
      `;
    }).join('');
  }

  function renderDaySummary(dayAllTrades, visibleTrades) {
    if (!dom.daySummary) return;
    if (state.firebaseStatus !== 'connected') {
      dom.daySummary.classList.add('hidden');
      dom.daySummary.innerHTML = '';
      return;
    }

    dom.daySummary.classList.remove('hidden');
    const summary = Calc.computeDaySummary(visibleTrades);
    const isToday = state.filters.date === state.todayDateKey;
    const hasSubFilter = state.filters.symbol !== 'ALL' ||
      state.filters.broker !== 'ALL' ||
      state.filters.search.trim() !== '';

    const kicker = isToday ? "Today's Total Summary" : 'Day Total Summary';
    const dateLabel = formatDateDisplay(state.filters.date);
    const countText = hasSubFilter
      ? `${summary.tradeCount} of ${dayAllTrades.length} trades • Filtered`
      : `${summary.tradeCount} trade${summary.tradeCount === 1 ? '' : 's'}`;

    const netCls = summary.netPnl > 0 ? 'profit-text' : summary.netPnl < 0 ? 'loss-text' : '';
    const grossCls = summary.grossPnl > 0 ? 'profit-text' : summary.grossPnl < 0 ? 'loss-text' : '';
    const winSubParts = [`${summary.winCount}W`, `${summary.lossCount}L`];
    if (summary.breakevenCount > 0) winSubParts.push(`${summary.breakevenCount}BE`);

    const chargesCellHtml = summary.tradeCount > 0
      ? `
        <button type="button" class="metric-box metric-box-btn" data-action="day-charges">
          <div class="metric-label">Total Charges</div>
          <div class="metric-value">${formatInr(summary.charges.total)}</div>
          <div class="metric-sub">Tap for breakdown ›</div>
        </button>
      `
      : `
        <div class="metric-box">
          <div class="metric-label">Total Charges</div>
          <div class="metric-value">${formatInr(0)}</div>
          <div class="metric-sub">No trades</div>
        </div>
      `;

    dom.daySummary.innerHTML = `
      <div class="day-summary-top">
        <div>
          <div class="day-summary-title-row">
            <span class="day-summary-kicker">${kicker}</span>
          </div>
          <div class="day-summary-date">${escapeHtml(dateLabel)}</div>
          <div class="day-summary-meta">
            <span class="meta-pill tabular">${escapeHtml(countText)}</span>
            ${summary.tradeCount > 0 ? `<span class="meta-pill tabular">${winSubParts.join(' · ')}</span>` : ''}
          </div>
        </div>
        <div class="day-summary-pnl tabular">
          <div class="day-summary-pnl-label">Total Net P&amp;L</div>
          <div class="net-pnl-big ${netCls}">${formatInr(summary.netPnl, { signed: true })}</div>
        </div>
      </div>

      <div class="day-summary-grid tabular">
        <div class="metric-box">
          <div class="metric-label">Gross P&amp;L</div>
          <div class="metric-value ${grossCls}">${formatInr(summary.grossPnl, { signed: true })}</div>
          <div class="metric-sub">${summary.tradeCount > 0 ? `${summary.totalQty} total qty` : 'No trades'}</div>
        </div>
        ${chargesCellHtml}
        <div class="metric-box">
          <div class="metric-label">Win Rate</div>
          <div class="metric-value">${summary.tradeCount > 0 ? `${summary.winRatePct}%` : '—'}</div>
          <div class="metric-sub">${summary.tradeCount > 0 ? `${summary.winCount} win${summary.winCount === 1 ? '' : 's'} / ${summary.lossCount} loss${summary.lossCount === 1 ? '' : 'es'}` : 'No settled trades'}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Turnover</div>
          <div class="metric-value">${formatInr(summary.turnover)}</div>
          <div class="metric-sub">Buy ${formatInr(summary.buyValue)}</div>
        </div>
      </div>
    `;
  }

  function renderEmptyState(dayAllTrades, visibleTrades, dayStatsMap) {
    dom.emptyState.classList.toggle('hidden', visibleTrades.length > 0);
    const emptyMsg = dom.emptyState.querySelector('p');
    if (dom.emptyActions) {
      dom.emptyActions.innerHTML = '';
      dom.emptyActions.classList.add('hidden');
    }
    if (visibleTrades.length > 0 || !emptyMsg) return;

    if (state.firebaseStatus === 'connecting') {
      emptyMsg.textContent = 'Connecting to Firebase Cloud Firestore…';
      return;
    }
    if (state.firebaseStatus === 'error') {
      emptyMsg.textContent = `Unable to connect to Firebase Cloud Firestore (${state.firebaseError || 'check network or Firestore rules'}).`;
      return;
    }

    if (dayAllTrades.length > 0) {
      emptyMsg.textContent = `No trades match the current filters on ${formatDateDisplay(state.filters.date)}.`;
      if (dom.emptyActions) {
        dom.emptyActions.classList.remove('hidden');
        dom.emptyActions.innerHTML = '<button type="button" class="btn btn-secondary" data-action="clear-subfilters">Clear Filters</button>';
      }
      return;
    }

    if (state.trades.length === 0) {
      emptyMsg.textContent = 'No trades recorded yet. Click the + button to add your first trade.';
      return;
    }

    const isToday = state.filters.date === state.todayDateKey;
    emptyMsg.textContent = isToday
      ? `No trades recorded for today (${formatDateDisplay(state.filters.date)}). Click + to add today's trade.`
      : `No trades recorded for ${formatDateDisplay(state.filters.date)}.`;

    if (dom.emptyActions) {
      const recordedKeys = Array.from(dayStatsMap.keys()).sort();
      const prevKey = recordedKeys.filter((k) => k < state.filters.date).pop();
      const nextKey = recordedKeys.find((k) => k > state.filters.date);
      const buttons = [];

      if (prevKey) {
        const prevCount = dayStatsMap.get(prevKey)?.count || 0;
        buttons.push(`<button type="button" class="btn btn-secondary" data-jump-date="${escapeHtml(prevKey)}">View ${escapeHtml(formatDateDisplay(prevKey, { short: true }))} (${prevCount})</button>`);
      }
      if (nextKey) {
        const nextCount = dayStatsMap.get(nextKey)?.count || 0;
        buttons.push(`<button type="button" class="btn btn-secondary" data-jump-date="${escapeHtml(nextKey)}">View ${escapeHtml(formatDateDisplay(nextKey, { short: true }))} (${nextCount})</button>`);
      }
      if (!isToday) {
        buttons.push(`<button type="button" class="btn btn-primary" data-jump-date="${escapeHtml(state.todayDateKey)}">Go to Today</button>`);
      }

      if (buttons.length > 0) {
        dom.emptyActions.classList.remove('hidden');
        dom.emptyActions.innerHTML = buttons.join('');
      }
    }
  }

  function renderLedger() {
    populateFilterDropdowns();
    const dayStatsMap = getRecordedDayStats();
    renderDateControls(dayStatsMap);

    const dayAllTrades = getDayTrades(state.filters.date);
    const visible = getFilteredTrades(dayAllTrades);
    renderDaySummary(dayAllTrades, visible);

    const storageLabel = state.firebaseStatus === 'connected'
      ? 'Cloud Firestore'
      : state.firebaseStatus === 'connecting'
        ? 'Connecting to Cloud Firestore…'
        : `Cloud Firestore unavailable (${state.firebaseError || 'error'})`;
    const selectedLabel = state.filters.date === state.todayDateKey
      ? 'Today'
      : formatDateDisplay(state.filters.date, { short: true });
    dom.ledgerSubtitle.textContent = state.firebaseStatus === 'connected'
      ? `${selectedLabel}: ${dayAllTrades.length} trade${dayAllTrades.length === 1 ? '' : 's'} (${state.trades.length} total) • ${storageLabel}`
      : storageLabel;

    renderEmptyState(dayAllTrades, visible, dayStatsMap);

    const cardsHtml = visible.map((trade) => {
      const optClass = trade.optionType === 'CALL' ? 'call' : 'put';
      const optLabel = trade.optionType === 'CALL' ? 'CE' : 'PE';
      const sellStr = trade.sellPrice === null ? '—' : `₹${Number(trade.sellPrice).toFixed(2)}`;
      const ptsDiff = trade.sellPrice !== null ? Number(trade.sellPrice) - Number(trade.buyPrice) : null;
      const ptsStr = ptsDiff === null
        ? '—'
        : `${ptsDiff >= 0 ? '+' : ''}${ptsDiff.toFixed(2)} pts`;

      const buyOrders = Array.isArray(trade.buyOrders) && trade.buyOrders.length > 0
        ? trade.buyOrders
        : [{ quantity: Number(trade.quantity) || 0, price: Number(trade.buyPrice) || 0 }];
      const sellOrders = Array.isArray(trade.sellOrders) && trade.sellOrders.length > 0
        ? trade.sellOrders
        : trade.sellPrice !== null && trade.sellPrice !== undefined
          ? [{ quantity: Number(trade.sellQuantity ?? trade.quantity) || 0, price: Number(trade.sellPrice) || 0 }]
          : [];
      const isMultiLeg = buyOrders.length > 1 || sellOrders.length > 1;
      const totalBuyQty = buyOrders.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0) || Number(trade.quantity) || 0;
      const totalSellQty = sellOrders.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0);
      const qtyPillText = totalSellQty > 0 && totalBuyQty !== totalSellQty
        ? `${totalBuyQty}B / ${totalSellQty}S qty`
        : `${totalBuyQty} qty`;

      const legsStripHtml = isMultiLeg
        ? `
          <div class="trade-legs-strip tabular">
            <div class="trade-legs-row">
              <span class="legs-tag buy">Buys (${buyOrders.length})</span>
              <span class="legs-items">${buyOrders.map((l) => `${Number(l.quantity)} @ ₹${Number(l.price).toFixed(2)}`).join(' · ')}</span>
            </div>
            ${sellOrders.length > 0 ? `
              <div class="trade-legs-row">
                <span class="legs-tag sell">Sells (${sellOrders.length})</span>
                <span class="legs-items">${sellOrders.map((l) => `${Number(l.quantity)} @ ₹${Number(l.price).toFixed(2)}`).join(' · ')}</span>
              </div>
            ` : ''}
          </div>
        `
        : '';

      const pnlClass = trade.netPnl > 0
        ? 'profit-text'
        : trade.netPnl < 0
          ? 'loss-text'
          : '';
      const isExpanded = state.expandedTradeIds.has(trade.id);
      const safeDomId = String(trade.id).replace(/[^a-zA-Z0-9_-]/g, '_');

      return `
        <article class="trade-card${isExpanded ? ' is-expanded' : ''}" data-trade-id="${escapeHtml(trade.id)}">
          <button
            type="button"
            class="trade-card-toggle"
            data-action="toggle-details"
            data-id="${escapeHtml(trade.id)}"
            aria-expanded="${isExpanded ? 'true' : 'false'}"
            aria-controls="trade-details-${escapeHtml(safeDomId)}"
          >
            <div class="trade-card-identity">
              <div class="contract-title">
                <span>${escapeHtml(trade.symbol)} ${escapeHtml(trade.strikePrice)}</span>
                <span class="opt-tag ${optClass}">${optLabel}</span>
              </div>
              <div class="trade-card-meta">
                <span class="meta-pill">${escapeHtml(trade.broker)}</span>
                <span class="meta-pill tabular">${escapeHtml(qtyPillText)}</span>
                ${isMultiLeg ? `<span class="meta-pill meta-pill-accent tabular">${buyOrders.length}B · ${sellOrders.length}S</span>` : ''}
              </div>
            </div>
            <div class="trade-card-summary-right">
              <div class="trade-card-pnl tabular">
                <div class="net-pnl-big ${pnlClass}">${formatInr(trade.netPnl, { signed: true })}</div>
                <div class="gross-pnl-sub">Gross ${formatInr(trade.grossPnl, { signed: true })}</div>
              </div>
              <span class="trade-card-chevron" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="6 9 12 15 18 9"></polyline>
                </svg>
              </span>
            </div>
          </button>

          <div id="trade-details-${escapeHtml(safeDomId)}" class="trade-card-details${isExpanded ? '' : ' hidden'}">
            <div class="trade-card-grid tabular">
              <div class="metric-box">
                <div class="metric-label">${isMultiLeg ? 'Avg Buy → Avg Sell' : 'Buy → Sell'}</div>
                <div class="metric-value">₹${Number(trade.buyPrice).toFixed(2)} → ${sellStr}</div>
                <div class="metric-sub">${ptsStr}</div>
              </div>
              <button type="button" class="metric-box metric-box-btn" data-action="charges" data-id="${escapeHtml(trade.id)}">
                <div class="metric-label">Total Charges</div>
                <div class="metric-value">${formatInr(trade.charges.total)}</div>
                <div class="metric-sub">Tap for breakdown ›</div>
              </button>
              <div class="metric-box">
                <div class="metric-label">Entry Time</div>
                <div class="metric-value">${formatDateTimeShort(trade.entryTime)}</div>
              </div>
              <div class="metric-box">
                <div class="metric-label">Exit Time</div>
                <div class="metric-value">${formatDateTimeShort(trade.exitTime)}</div>
              </div>
            </div>

            ${legsStripHtml}

            <div class="trade-card-actions">
              <button type="button" class="act-btn" data-action="edit" data-id="${escapeHtml(trade.id)}">Edit</button>
              <button type="button" class="act-btn danger" data-action="delete" data-id="${escapeHtml(trade.id)}">Delete</button>
            </div>
          </div>
        </article>
      `;
    }).join('');

    dom.tradesList.innerHTML = cardsHtml;
  }

  function renderChargesModalContent({
    title,
    subtitle,
    sideTitle,
    buyValue,
    sellValue,
    hasSell,
    charges,
    grossPnl,
    netPnl,
    labels,
    ordersSectionHtml = '',
  }) {
    if (dom.chargesModalTitle) dom.chargesModalTitle.textContent = title;
    dom.chargesModalSubtitle.textContent = subtitle;

    const netCls = netPnl > 0 ? 'profit-text' : netPnl < 0 ? 'loss-text' : '';

    dom.chargesModalBody.innerHTML = `
      <div class="charges-split-list tabular">
        <section class="charges-side-card">
          <div class="charges-side-head">
            <span class="charges-side-title">${escapeHtml(sideTitle)}</span>
            <span class="charges-side-val">Turnover: <strong>${formatInr(buyValue + sellValue)}</strong></span>
          </div>
          <div class="charges-row">
            <span>Buy Value</span>
            <strong>${formatInr(buyValue)}</strong>
          </div>
          <div class="charges-row">
            <span>Sell Value</span>
            <strong>${hasSell ? formatInr(sellValue) : '—'}</strong>
          </div>
          <div class="charges-row subtotal">
            <span>${escapeHtml(labels.brokerage || 'Brokerage')}</span>
            <strong>${formatInr(charges.brokerage)}</strong>
          </div>
          <div class="charges-row">
            <span>${escapeHtml(labels.stt)}</span>
            <strong>${formatInr(charges.stt)}</strong>
          </div>
          <div class="charges-row">
            <span>${escapeHtml(labels.exchTxn)}</span>
            <strong>${formatInr(charges.exchangeTxnCharge)}</strong>
          </div>
          <div class="charges-row">
            <span>${escapeHtml(labels.sebi)}</span>
            <strong>${formatInr(charges.sebiCharge)}</strong>
          </div>
          <div class="charges-row">
            <span>${escapeHtml(labels.stampDuty)}</span>
            <strong>${formatInr(charges.stampDuty)}</strong>
          </div>
          <div class="charges-row">
            <span>${escapeHtml(labels.gst)}</span>
            <strong>${formatInr(charges.gst)}</strong>
          </div>
          <div class="charges-row subtotal">
            <span>Total Charges</span>
            <strong>${formatInr(charges.total)}</strong>
          </div>
          <div class="charges-row">
            <span>Gross P&amp;L</span>
            <strong>${formatInr(grossPnl, { signed: true })}</strong>
          </div>
          <div class="charges-row subtotal">
            <span>Net P&amp;L</span>
            <strong class="${netCls}">${formatInr(netPnl, { signed: true })}</strong>
          </div>
        </section>
        ${ordersSectionHtml}
      </div>
    `;

    dom.chargesModal.classList.remove('hidden');
  }

  function openChargesModal(trade) {
    const split = Calc.computeLegSplitCharges(trade);
    const optLabel = trade.optionType === 'CALL' ? 'CE' : 'PE';
    const isMultiLeg = split.buyOrders.length > 1 || split.sellOrders.length > 1;
    const qtySubtitle = split.hasSell && split.buyOrders.length && split.sellOrders.length && trade.buyQuantity && trade.sellQuantity && trade.buyQuantity !== trade.sellQuantity
      ? `${trade.buyQuantity}B / ${trade.sellQuantity}S qty`
      : `${trade.quantity} qty`;

    let ordersSectionHtml = '';
    if (isMultiLeg) {
      const buyRows = split.buyOrders.map((l, idx) => `
        <div class="charges-row">
          <span>Buy #${idx + 1} (${l.quantity} @ ₹${Number(l.price).toFixed(2)})</span>
          <strong>${formatInr(Calc.round2(l.quantity * l.price))}</strong>
        </div>
      `).join('');
      const sellRows = split.sellOrders.map((l, idx) => `
        <div class="charges-row">
          <span>Sell #${idx + 1} (${l.quantity} @ ₹${Number(l.price).toFixed(2)})</span>
          <strong>${formatInr(Calc.round2(l.quantity * l.price))}</strong>
        </div>
      `).join('');
      ordersSectionHtml = `
        <section class="charges-side-card">
          <div class="charges-side-head">
            <span class="charges-side-title">Executed Orders</span>
            <span class="charges-side-val"><strong>${split.totalOrderCount}</strong> total orders</span>
          </div>
          ${buyRows}
          ${sellRows}
        </section>
      `;
    }

    renderChargesModalContent({
      title: 'Charges Breakdown',
      subtitle: `${trade.symbol} ${trade.strikePrice} ${optLabel} • ${qtySubtitle} • ${trade.broker}`,
      sideTitle: 'Summary (Buy & Sell)',
      buyValue: split.buyValue,
      sellValue: split.sellValue,
      hasSell: split.hasSell,
      charges: split.combined,
      grossPnl: trade.grossPnl,
      netPnl: trade.netPnl,
      labels: {
        brokerage: `Brokerage (${split.totalOrderCount} order${split.totalOrderCount === 1 ? '' : 's'})`,
        stt: `STT (${split.ratesPct.sttSellPct}% sell)`,
        exchTxn: `${split.exchange} Txn (${split.ratesPct.exchTxnPct}%)`,
        sebi: `SEBI Fee (${split.ratesPct.sebiPct}%)`,
        stampDuty: `Stamp Duty (${split.ratesPct.stampDutyBuyPct}% buy)`,
        gst: `GST (${split.ratesPct.gstPct}%)`,
      },
      ordersSectionHtml,
    });
  }

  function openDayChargesModal(trades, dateKey) {
    const summary = Calc.computeDaySummary(trades);
    renderChargesModalContent({
      title: 'Day Charges Breakdown',
      subtitle: `${formatDateDisplay(dateKey)} • ${summary.tradeCount} trade${summary.tradeCount === 1 ? '' : 's'}`,
      sideTitle: 'Day Total (All Trades)',
      buyValue: summary.buyValue,
      sellValue: summary.sellValue,
      hasSell: summary.sellValue > 0 || summary.tradeCount > 0,
      charges: summary.charges,
      grossPnl: summary.grossPnl,
      netPnl: summary.netPnl,
      labels: {
        stt: 'STT',
        exchTxn: 'Exchange Txn',
        sebi: 'SEBI Fee',
        stampDuty: 'Stamp Duty',
        gst: 'GST',
      },
    });
  }

  function renderAll() {
    renderLedger();
  }

  function syncFormLegsFromDom(side) {
    const listEl = side === 'buy' ? dom.buyLegsList : dom.sellLegsList;
    const legs = side === 'buy' ? state.form.buyLegs : state.form.sellLegs;
    if (!listEl || typeof listEl.querySelectorAll !== 'function') return;
    listEl.querySelectorAll('[data-leg-index]').forEach((row) => {
      const idx = Number(row.getAttribute('data-leg-index'));
      if (!Number.isInteger(idx) || !legs[idx]) return;
      const qtyInput = row.querySelector('input[data-leg-field="quantity"]');
      const priceInput = row.querySelector('input[data-leg-field="price"]');
      if (qtyInput) legs[idx].quantity = qtyInput.value;
      if (priceInput) legs[idx].price = priceInput.value;
    });
  }

  function validateFormLegs(legs, label) {
    const parsed = [];
    for (let i = 0; i < legs.length; i += 1) {
      const rawQty = String(legs[i]?.quantity ?? '').trim();
      const qty = Number(rawQty);
      if (rawQty === '' || !Number.isFinite(qty) || qty <= 0 || !Number.isInteger(qty)) {
        return { ok: false, error: `Please enter a positive integer quantity for ${label} #${i + 1}`, index: i, field: 'quantity' };
      }
      const rawPrice = String(legs[i]?.price ?? '').trim();
      const price = Number(rawPrice);
      if (rawPrice === '' || !Number.isFinite(price) || price < 0) {
        return { ok: false, error: `Please enter a valid non-negative price for ${label} #${i + 1}`, index: i, field: 'price' };
      }
      parsed.push({ quantity: qty, price: Calc.round2(price) });
    }
    return { ok: true, legs: parsed };
  }

  function focusLegField(side, index, field) {
    const listEl = side === 'buy' ? dom.buyLegsList : dom.sellLegsList;
    if (!listEl || typeof listEl.querySelector !== 'function') return;
    const input = listEl.querySelector(`[data-leg-index="${index}"] input[data-leg-field="${field}"]`);
    if (input && typeof input.focus === 'function') input.focus();
  }

  // Event Binding
  function bindEvents() {
    // Segmented Option Type
    document.querySelectorAll('[data-option-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-option-type');
        dom.optionTypeInput.value = val;
        syncSegmentedButtons('data-option-type', val);
        updateFormLiveSummary();
      });
    });

    dom.symbolInput.addEventListener('change', updateFormLiveSummary);
    dom.strikePriceInput.addEventListener('input', updateFormLiveSummary);
    dom.brokerageOrderInput.addEventListener('input', updateFormLiveSummary);

    dom.brokerInput.addEventListener('change', () => {
      const preset = Calc.BROKER_PRESETS[dom.brokerInput.value];
      if (preset) {
        dom.brokerageOrderInput.value = String(preset.brokeragePerOrder);
      }
      updateFormLiveSummary();
    });

    function handleLegInput(side, e) {
      const input = e.target?.closest?.('input[data-leg-field]');
      if (!input) return;
      const row = input.closest('[data-leg-index]');
      if (!row) return;
      const idx = Number(row.getAttribute('data-leg-index'));
      const field = input.getAttribute('data-leg-field');
      const legs = side === 'buy' ? state.form.buyLegs : state.form.sellLegs;
      if (!legs[idx] || (field !== 'quantity' && field !== 'price')) return;
      legs[idx][field] = input.value;
      updateFormLiveSummary();
    }

    function handleLegClick(side, e) {
      const btn = e.target?.closest?.('button[data-remove-leg]');
      if (!btn) return;
      const legs = side === 'buy' ? state.form.buyLegs : state.form.sellLegs;
      if (legs.length <= 1) return;
      const idx = Number(btn.getAttribute('data-leg-index'));
      if (!Number.isInteger(idx) || idx < 0 || idx >= legs.length) return;
      legs.splice(idx, 1);
      renderLegRows(side);
      updateFormLiveSummary();
    }

    dom.buyLegsList.addEventListener('input', (e) => handleLegInput('buy', e));
    dom.buyLegsList.addEventListener('click', (e) => handleLegClick('buy', e));
    dom.sellLegsList.addEventListener('input', (e) => handleLegInput('sell', e));
    dom.sellLegsList.addEventListener('click', (e) => handleLegClick('sell', e));

    dom.btnAddBuyLeg.addEventListener('click', () => {
      syncFormLegsFromDom('buy');
      const last = state.form.buyLegs[state.form.buyLegs.length - 1];
      state.form.buyLegs.push({
        quantity: last?.quantity || '75',
        price: '',
      });
      renderLegRows('buy');
      updateFormLiveSummary();
      focusLegField('buy', state.form.buyLegs.length - 1, 'price');
    });

    dom.btnAddSellLeg.addEventListener('click', () => {
      syncFormLegsFromDom('buy');
      syncFormLegsFromDom('sell');
      const buySum = summarizeFormLegs(state.form.buyLegs);
      const sellSum = summarizeFormLegs(state.form.sellLegs);
      const remaining = buySum.qty - sellSum.qty;
      const last = state.form.sellLegs[state.form.sellLegs.length - 1];
      state.form.sellLegs.push({
        quantity: remaining > 0 ? String(remaining) : (last?.quantity || '75'),
        price: '',
      });
      renderLegRows('sell');
      updateFormLiveSummary();
      focusLegField('sell', state.form.sellLegs.length - 1, 'price');
    });

    dom.qtyMismatchBanner.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('button[data-fix-qty]');
      if (!btn) return;
      const action = btn.getAttribute('data-fix-qty');
      syncFormLegsFromDom('buy');
      syncFormLegsFromDom('sell');
      const buySum = summarizeFormLegs(state.form.buyLegs);
      const sellSum = summarizeFormLegs(state.form.sellLegs);

      if (action === 'add-sell') {
        const diff = buySum.qty - sellSum.qty;
        if (diff <= 0) return;
        state.form.sellLegs.push({ quantity: String(diff), price: '' });
        renderLegRows('sell');
        updateFormLiveSummary();
        focusLegField('sell', state.form.sellLegs.length - 1, 'price');
      } else if (action === 'match-single-sell' && state.form.sellLegs.length === 1 && buySum.qty > 0) {
        state.form.sellLegs[0].quantity = String(buySum.qty);
        renderLegRows('sell');
        updateFormLiveSummary();
      }
    });

    // Save / Update Trade
    dom.tradeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      syncFormLegsFromDom('buy');
      syncFormLegsFromDom('sell');

      const editingId = dom.editingTradeId.value;
      const buyCheck = validateFormLegs(state.form.buyLegs, 'Buy');
      if (!buyCheck.ok) {
        showToast(buyCheck.error);
        focusLegField('buy', buyCheck.index, buyCheck.field);
        return;
      }

      const sellCheck = validateFormLegs(state.form.sellLegs, 'Sell');
      if (!sellCheck.ok) {
        showToast(sellCheck.error);
        focusLegField('sell', sellCheck.index, sellCheck.field);
        return;
      }

      const totalBuyQty = buyCheck.legs.reduce((sum, l) => sum + l.quantity, 0);
      const totalSellQty = sellCheck.legs.reduce((sum, l) => sum + l.quantity, 0);
      if (totalSellQty > totalBuyQty) {
        showToast(`Total sell qty (${totalSellQty}) cannot exceed total buy qty (${totalBuyQty})`);
        return;
      }

      const metrics = Calc.calculateOptionMetrics({
        symbol: dom.symbolInput.value,
        strikePrice: dom.strikePriceInput.value,
        optionType: dom.optionTypeInput.value,
        buyOrders: buyCheck.legs,
        sellOrders: sellCheck.legs,
        status: 'CLOSED',
        broker: dom.brokerInput.value,
        brokeragePerOrder: dom.brokerageOrderInput.value,
      });

      if (!metrics.symbol) {
        showToast('Please select a valid symbol');
        dom.symbolInput.focus();
        return;
      }
      if (metrics.strikePrice <= 0) {
        showToast('Please enter a positive strike price');
        dom.strikePriceInput.focus();
        return;
      }

      const payload = {
        symbol: metrics.symbol,
        strikePrice: metrics.strikePrice,
        optionType: metrics.optionType,
        quantity: metrics.quantity,
        buyQuantity: metrics.buyQuantity,
        sellQuantity: metrics.sellQuantity,
        buyOrders: metrics.buyOrders,
        sellOrders: metrics.sellOrders,
        orderCount: metrics.orderCount,
        buyValue: metrics.buyValue,
        sellValue: metrics.sellValue,
        buyPrice: metrics.buyPrice,
        sellPrice: metrics.sellPrice,
        status: 'CLOSED',
        broker: metrics.broker,
        charges: metrics.charges,
        grossPnl: metrics.grossPnl,
        netPnl: metrics.netPnl,
        entryTime: localInputValueToIso(dom.entryTimeInput.value),
        exitTime: localInputValueToIso(dom.exitTimeInput.value),
      };

      try {
        let savedTrade;
        if (editingId) {
          savedTrade = await dbUpdateTrade(editingId, payload);
          showToast(`Updated trade #${editingId}`);
        } else {
          savedTrade = await dbCreateTrade(payload);
          showToast(`Saved trade #${savedTrade.id} to Firebase`);
        }
        const savedDateKey = getTradeDateKey(savedTrade);
        if (savedDateKey) {
          setSelectedDate(savedDateKey, { render: false });
        }
        dom.tradeModal.classList.add('hidden');
        resetCalculatorForm();
        renderAll();
      } catch (err) {
        showToast(`Save failed: ${err.message}`);
      }
    });

    dom.fabNewTrade.addEventListener('click', openNewTradeModal);
    dom.btnResetForm.addEventListener('click', resetCalculatorForm);

    // Date Navigation (Day-by-Day Only)
    dom.btnPrevDay.addEventListener('click', () => {
      setSelectedDate(shiftDateKey(state.filters.date, -1));
    });

    dom.btnNextDay.addEventListener('click', () => {
      setSelectedDate(shiftDateKey(state.filters.date, 1));
    });

    dom.btnToday.addEventListener('click', () => {
      state.todayDateKey = formatDateKey(new Date());
      setSelectedDate(state.todayDateKey);
    });

    dom.filterDate.addEventListener('change', () => {
      setSelectedDate(dom.filterDate.value);
    });

    dom.recordedDaysStrip.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-date-key]');
      if (!btn) return;
      setSelectedDate(btn.getAttribute('data-date-key'));
    });

    dom.daySummary.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="day-charges"]');
      if (!btn) return;
      const visible = getFilteredTrades();
      if (visible.length === 0) return;
      openDayChargesModal(visible, state.filters.date);
    });

    dom.emptyActions.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('button[data-jump-date]');
      if (jumpBtn) {
        setSelectedDate(jumpBtn.getAttribute('data-jump-date'));
        return;
      }
      const clearBtn = e.target.closest('button[data-action="clear-subfilters"]');
      if (clearBtn) {
        state.filters.search = '';
        state.filters.symbol = 'ALL';
        state.filters.broker = 'ALL';
        dom.searchInput.value = '';
        dom.filterSymbol.value = 'ALL';
        dom.filterBroker.value = 'ALL';
        renderLedger();
      }
    });

    // Filters
    dom.searchInput.addEventListener('input', () => {
      state.filters.search = dom.searchInput.value;
      renderLedger();
    });

    dom.filterSymbol.addEventListener('change', () => {
      state.filters.symbol = dom.filterSymbol.value;
      renderLedger();
    });

    dom.filterBroker.addEventListener('change', () => {
      state.filters.broker = dom.filterBroker.value;
      renderLedger();
    });

    // Trade Card Actions
    dom.tradesList.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const id = btn.getAttribute('data-id');
      const trade = state.trades.find((t) => t.id === id);
      if (!trade) return;

      if (action === 'toggle-details') {
        const nextExpanded = !state.expandedTradeIds.has(id);
        if (nextExpanded) {
          state.expandedTradeIds.add(id);
        } else {
          state.expandedTradeIds.delete(id);
        }
        const card = typeof btn.closest === 'function' ? btn.closest('.trade-card') : null;
        const detailsEl = card && typeof card.querySelector === 'function'
          ? card.querySelector('.trade-card-details')
          : null;
        if (card && detailsEl && typeof btn.setAttribute === 'function') {
          card.classList.toggle('is-expanded', nextExpanded);
          btn.setAttribute('aria-expanded', String(nextExpanded));
          detailsEl.classList.toggle('hidden', !nextExpanded);
        } else {
          renderLedger();
        }
      } else if (action === 'charges') {
        openChargesModal(trade);
      } else if (action === 'edit') {
        loadTradeIntoCalculator(trade);
      } else if (action === 'delete') {
        const label = `${trade.symbol} ${trade.strikePrice} ${trade.optionType}`;
        if (!window.confirm(`Delete trade "${label}" (#${id})?`)) return;
        try {
          await dbDeleteTrade(id);
          state.expandedTradeIds.delete(id);
          if (dom.editingTradeId.value === id) resetCalculatorForm();
          renderAll();
          showToast(`Deleted trade #${id}`);
        } catch (err) {
          showToast(`Delete failed: ${err.message}`);
        }
      }
    });

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const modalId = btn.getAttribute('data-close-modal');
        document.getElementById(modalId).classList.add('hidden');
      });
    });

    [dom.tradeModal, dom.chargesModal].forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        dom.tradeModal.classList.add('hidden');
        dom.chargesModal.classList.add('hidden');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncCurrentDateRollover();
    });

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', syncCurrentDateRollover);
    }
  }

  async function boot() {
    cacheDom();
    bindEvents();
    state.todayDateKey = formatDateKey(new Date());
    setSelectedDate(state.todayDateKey, { render: false });
    resetCalculatorForm();
    await connectFirebase();
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
