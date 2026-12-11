/* CRYPTO TERMINAL SZ — realtime spot/futures terminal with whale detection.
   Data: Binance public REST + WebSocket (no API key), Kraken, Coinbase,
   CoinGecko, alternative.me. Education only — no real orders are placed. */
'use strict';
const I = window.SZInd;
const $ = id => document.getElementById(id);
const $$ = sel => [...document.querySelectorAll(sel)];

/* ---------------- config & state ---------------- */
const API = {
  /* data-api.binance.vision = official public market-data mirror, reachable
     even where api.binance.com returns HTTP 451. */
  spot:   { rest: 'https://data-api.binance.vision/api/v3', ws: 'wss://stream.binance.com:9443/stream?streams=' },
  futures:{ rest: 'https://fapi.binance.com/fapi/v1',      ws: 'wss://fstream.binance.com/stream?streams=', data: 'https://fapi.binance.com/futures/data' }
};
/* Bybit fallback provider — used automatically when Binance is unreachable
   (e.g. HTTP 451 geo-block) so the terminal keeps working on any network. */
const BYBIT = {
  rest: 'https://api.bybit.com/v5/market',
  wsSpot: 'wss://stream.bybit.com/v5/public/spot',
  wsLinear: 'wss://stream.bybit.com/v5/public/linear',
  interval: { '1m': '1', '3m': '3', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D', '1w': 'W' }
};
function bybitCategory() { return state.market === 'futures' ? 'linear' : 'spot'; }
const WHALE_SCAN_SYMBOLS = ['BTCUSDT','ETHUSDT','SOLUSDT','XRPUSDT','DOGEUSDT','BNBUSDT','ADAUSDT','AVAXUSDT','LINKUSDT','LTCUSDT'];
const VENUE_MAP = {
  BTCUSDT:  { kraken: 'XBTUSD', coinbase: 'BTC-USD' },
  ETHUSDT:  { kraken: 'ETHUSD', coinbase: 'ETH-USD' },
  SOLUSDT:  { kraken: 'SOLUSD', coinbase: 'SOL-USD' },
  XRPUSDT:  { kraken: 'XRPUSD', coinbase: 'XRP-USD' },
  DOGEUSDT: { kraken: 'XDGUSD', coinbase: 'DOGE-USD' },
  LTCUSDT:  { kraken: 'LTCUSD', coinbase: 'LTC-USD' },
  ADAUSDT:  { kraken: 'ADAUSD', coinbase: 'ADA-USD' },
  LINKUSDT: { kraken: 'LINKUSD', coinbase: 'LINK-USD' },
  AVAXUSDT: { kraken: 'AVAXUSD', coinbase: 'AVAX-USD' }
};
const TFS = ['1m','3m','5m','15m','1h','4h','1d','1w'];

const state = {
  provider: 'binance',     // 'binance' | 'bybit' (auto-fallback)
  providerMode: 'auto',    // 'auto' | 'binance' | 'bybit'
  market: 'futures',
  symbol: 'BTCUSDT',
  tf: '15m',
  tickers: new Map(),      // symbol -> normalized 24h ticker
  sort: 'volume',
  search: '',
  favorites: new Set(JSON.parse(localStorage.getItem('sz_favs') || '["BTCUSDT","ETHUSDT","SOLUSDT"]')),
  candles: [],
  htf: { ema21: null, ema55: null, swingHigh: null, swingLow: null },
  lastPrice: null,
  book: { bids: [], asks: [] },
  walls: new Map(),        // key side+price -> {firstSeen, usd, notified}
  wallNotify: localStorage.getItem('sz_wall_notify') === '1', // popup wall OFF by default
  wallToastAt: {},
  whaleEvents: [],         // {t, symbol, side, price, qty, usd, tier, market}
  whaleThreshold: 100000,
  sound: false,
  cvd: 0,
  cvdSeries: [],           // {t, v}
  trades: [],
  liquidations: [],        // {t, symbol, side, price, qty, usd}
  futures: {},
  sparklines: new Map(),
  alerts: JSON.parse(localStorage.getItem('sz_alerts') || '[]'),
  paper: JSON.parse(localStorage.getItem('sz_paper') || '{"equity":1000,"position":null,"journal":[]}'),
  ws: { main: null, whale: null, liq: null, retries: 0 },
  timers: []
};
let chartRefs = { chart: null, candle: null, volume: null, ema: {}, vwap: null, bb: {}, rsiChart: null, rsi: null, macdChart: null, macd: null, macdSig: null, macdHist: null, supertrend: null, ichi: {}, proj: {}, levelLines: [], adxChart: null, adx: null, plusDI: null, minusDI: null, stochChart: null, stochK: null, stochD: null, obvChart: null, obv: null };
const TF_SECONDS = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800 };
const TF_MINUTES = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440, '1w': 10080 };

/* ---------------- utils ---------------- */
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function baseOf(sym) { return sym.replace(/USDT$/, ''); }
function timeWib(ts) { return new Date(ts).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }); }
function savePaper() { localStorage.setItem('sz_paper', JSON.stringify(state.paper)); }
function saveAlerts() { localStorage.setItem('sz_alerts', JSON.stringify(state.alerts)); }
function saveFavs() { localStorage.setItem('sz_favs', JSON.stringify([...state.favorites])); }

async function fetchJson(url, timeoutMs) {
  const ctrl = new AbortController();
  const t0 = performance.now();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 10000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    $('latency').textContent = Math.round(performance.now() - t0) + ' ms';
    return data;
  } finally { clearTimeout(timer); }
}
async function fetchJsonSafe(url, timeoutMs) {
  try { return await fetchJson(url, timeoutMs); } catch (e) { return null; }
}

function toast(title, body, kind) {
  const toastKind = kind || 'info';
  if (toastKind === 'wall' && !state.wallNotify) return; // wall popups are opt-in, default off
  const box = $('toasts');
  while (box.children.length >= 4) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.dataset.kind = toastKind;
  el.innerHTML = '<b>' + esc(title) + '</b>' + esc(body);
  box.appendChild(el);
  setTimeout(() => el.remove(), 9000);
  if (state.sound) beep();
  if (window.Notification && Notification.permission === 'granted') {
    try { new Notification(title, { body }); } catch (e) { /* ignore */ }
  }
}
function setWallNotify(on) {
  state.wallNotify = !!on;
  localStorage.setItem('sz_wall_notify', state.wallNotify ? '1' : '0');
  const toggle = $('wallNotifyToggle');
  if (toggle) toggle.checked = state.wallNotify;
  const status = $('wallNotifyStatus');
  if (status) status.textContent = state.wallNotify
    ? 'Popup wall: NYALA (anti-spam ≥3 dtk + cooldown 60 dtk)'
    : 'Popup wall: MATI — wall hanya tampil di daftar bawah.';
  if (!state.wallNotify) document.querySelectorAll('.toast[data-kind="wall"]').forEach(el => el.remove());
}
function beep() {
  try {
    const ctx = beep.ctx || (beep.ctx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; g.gain.value = 0.06;
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.18);
  } catch (e) { /* ignore */ }
}
function downloadCsv(name, rows) {
  const csv = rows.map(r => r.map(v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* ---------------- clock ---------------- */
function tickClock() {
  const now = new Date();
  $('clockWib').textContent = 'WIB ' + now.toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false });
  $('clockUtc').textContent = 'UTC ' + now.toISOString().slice(11, 19);
}
setInterval(tickClock, 1000); tickClock();

/* ---------------- market data: tickers ---------------- */
function normalizeTicker(t, market) {
  return {
    symbol: t.symbol,
    price: parseFloat(t.lastPrice),
    changePct: parseFloat(t.priceChangePercent),
    high: parseFloat(t.highPrice),
    low: parseFloat(t.lowPrice),
    volumeUsd: parseFloat(t.quoteVolume),
    volume: parseFloat(t.volume),
    open: parseFloat(t.openPrice)
  };
}
function isUsdtPair(sym) {
  if (!sym.endsWith('USDT')) return false;
  const base = baseOf(sym);
  if (/(UP|DOWN|BULL|BEAR)$/.test(base)) return false;
  if (['USDC','FDUSD','TUSD','BUSD','DAI','USDP'].includes(base)) return false;
  return true;
}
async function loadTickers() {
  if (state.provider === 'bybit') return loadTickersBybit();
  const data = await fetchJsonSafe(API[state.market].rest + '/ticker/24hr');
  if (!data) {
    if (state.providerMode === 'auto') return switchProvider('bybit', 'Binance REST tidak terjangkau (kemungkinan geo-block 451)');
    toast('Feed REST gagal', 'Tidak bisa memuat daftar coin. Cek koneksi lalu refresh.');
    return;
  }
  state.tickers.clear();
  data.forEach(t => { if (isUsdtPair(t.symbol)) state.tickers.set(t.symbol, normalizeTicker(t, state.market)); });
  $('wlCount').textContent = state.tickers.size + ' pair USDT · Binance';
  renderWatchlist(); renderTape(); renderHeatmap(); renderScanner();
  loadSparklines();
}
async function loadTickersBybit() {
  const data = await fetchJsonSafe(BYBIT.rest + '/tickers?category=' + bybitCategory());
  if (!data || !data.result || !data.result.list) { toast('Feed Bybit gagal', 'Tidak bisa memuat daftar coin dari Bybit.'); return; }
  state.tickers.clear();
  data.result.list.forEach(t => {
    if (!isUsdtPair(t.symbol)) return;
    const price = parseFloat(t.lastPrice);
    const pct = parseFloat(t.price24hPcnt) * 100;
    state.tickers.set(t.symbol, {
      symbol: t.symbol, price, changePct: pct,
      high: parseFloat(t.highPrice24h), low: parseFloat(t.lowPrice24h),
      volumeUsd: parseFloat(t.turnover24h), volume: parseFloat(t.volume24h),
      open: pct > -100 ? price / (1 + pct / 100) : price,
      fundingRate: t.fundingRate != null ? parseFloat(t.fundingRate) : null,
      openInterest: t.openInterest != null ? parseFloat(t.openInterest) : null,
      markPrice: t.markPrice != null ? parseFloat(t.markPrice) : null,
      indexPrice: t.indexPrice != null ? parseFloat(t.indexPrice) : null,
      nextFundingTime: t.nextFundingTime != null ? parseInt(t.nextFundingTime, 10) : null
    });
  });
  $('wlCount').textContent = state.tickers.size + ' pair USDT · Bybit';
  renderWatchlist(); renderTape(); renderHeatmap(); renderScanner();
  loadSparklines();
}
async function switchProvider(provider, reason) {
  if (state.provider === provider) return;
  state.provider = provider;
  toast('Provider diganti ke ' + provider.toUpperCase(), reason + '. Terminal lanjut dengan data ' + provider + '.');
  setWsState(false, provider + ' connecting');
  await loadTickers();
  if (!state.tickers.has(state.symbol)) state.symbol = 'BTCUSDT';
  await selectSymbol(state.symbol);
  connectWhaleWs(); connectLiqWs(); loadFundingScanner();
}

function sortedTickers() {
  let arr = [...state.tickers.values()];
  if (state.search) arr = arr.filter(t => t.symbol.includes(state.search));
  const range = t => t.low > 0 ? (t.high - t.low) / t.low : 0;
  switch (state.sort) {
    case 'gainers': arr.sort((a, b) => b.changePct - a.changePct); break;
    case 'losers': arr.sort((a, b) => a.changePct - b.changePct); break;
    case 'volatility': arr.sort((a, b) => range(b) - range(a)); break;
    case 'favorites': arr = arr.filter(t => state.favorites.has(t.symbol)); arr.sort((a, b) => b.volumeUsd - a.volumeUsd); break;
    default: arr.sort((a, b) => b.volumeUsd - a.volumeUsd);
  }
  return arr;
}

function renderWatchlist() {
  const arr = sortedTickers().slice(0, 150);
  $('watchlist').innerHTML = arr.map(t => {
    const fav = state.favorites.has(t.symbol);
    const chgCls = t.changePct >= 0 ? 'up' : 'down';
    return '<div class="wl-row' + (t.symbol === state.symbol ? ' active' : '') + '" data-sym="' + t.symbol + '">' +
      '<span class="fav' + (fav ? ' on' : '') + '" data-fav="' + t.symbol + '" title="Favorit">★</span>' +
      '<span class="sym">' + baseOf(t.symbol) + '<small>USDT · vol ' + I.fmtUsd(t.volumeUsd) + '</small></span>' +
      '<span class="px">' + I.fmtPrice(t.price) + '<small class="' + chgCls + '">' + I.fmtPct(t.changePct) + '</small></span>' +
      '</div>';
  }).join('') || '<div class="muted" style="padding:8px">Tidak ada coin cocok.</div>';
  $$('#watchlist .wl-row').forEach(row => {
    row.addEventListener('click', e => {
      const favEl = e.target.closest('[data-fav]');
      if (favEl) {
        const s = favEl.getAttribute('data-fav');
        state.favorites.has(s) ? state.favorites.delete(s) : state.favorites.add(s);
        saveFavs(); renderWatchlist(); return;
      }
      selectSymbol(row.getAttribute('data-sym'));
    });
  });
}

function renderTape() {
  const top = [...state.tickers.values()].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, 20);
  const html = top.map(t =>
    '<span data-sym="' + t.symbol + '">' + baseOf(t.symbol) + ' <b>' + I.fmtPrice(t.price) + '</b> <span class="' + (t.changePct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(t.changePct) + '</span></span>'
  ).join('');
  $('tape').innerHTML = html + html;
  $$('#tape span[data-sym]').forEach(el => el.addEventListener('click', () => selectSymbol(el.getAttribute('data-sym'))));
}

function renderHeatmap() {
  const top = [...state.tickers.values()].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, 24);
  $('heatmap').innerHTML = top.map(t => {
    const intensity = Math.min(0.85, Math.abs(t.changePct) / 10 + 0.12);
    const bg = t.changePct >= 0 ? 'rgba(22,199,132,' + intensity + ')' : 'rgba(234,57,67,' + intensity + ')';
    return '<div class="tile" data-sym="' + t.symbol + '" style="background:' + bg + '"><b>' + baseOf(t.symbol) + '</b><small>' + I.fmtPct(t.changePct) + '</small></div>';
  }).join('');
  $$('#heatmap .tile').forEach(el => el.addEventListener('click', () => selectSymbol(el.getAttribute('data-sym'))));
}

function scanRow(t, valueHtml) {
  return '<tr class="clickable" data-sym="' + t.symbol + '"><td><b>' + baseOf(t.symbol) + '</b></td><td>' + I.fmtPrice(t.price) + '</td><td>' + valueHtml + '</td></tr>';
}
function renderScanner() {
  const arr = [...state.tickers.values()];
  const gainers = [...arr].sort((a, b) => b.changePct - a.changePct).slice(0, 6);
  const losers = [...arr].sort((a, b) => a.changePct - b.changePct).slice(0, 6);
  $('scanGainers').innerHTML = gainers.map(t => scanRow(t, '<span class="up">' + I.fmtPct(t.changePct) + '</span>')).join('');
  $('scanLosers').innerHTML = losers.map(t => scanRow(t, '<span class="down">' + I.fmtPct(t.changePct) + '</span>')).join('');
  $$('#scanGainers tr, #scanLosers tr').forEach(tr => tr.addEventListener('click', () => selectSymbol(tr.getAttribute('data-sym'))));
}
async function loadFundingScanner() {
  if (state.provider === 'bybit') {
    const data = await fetchJsonSafe(BYBIT.rest + '/tickers?category=linear');
    if (!data || !data.result) return;
    const rows = data.result.list.filter(d => isUsdtPair(d.symbol) && d.fundingRate != null)
      .map(d => ({ symbol: d.symbol, funding: parseFloat(d.fundingRate) * 100 }))
      .sort((a, b) => Math.abs(b.funding) - Math.abs(a.funding)).slice(0, 6);
    $('scanFunding').innerHTML = rows.map(r =>
      '<tr class="clickable" data-sym="' + r.symbol + '"><td><b>' + baseOf(r.symbol) + '</b></td><td class="' + (r.funding >= 0 ? 'up' : 'down') + '">' + I.fmtPct(r.funding, 3) + '</td><td class="muted">' + (r.funding >= 0.05 ? 'long crowded' : r.funding <= -0.02 ? 'short crowded' : 'netral') + '</td></tr>'
    ).join('');
    $$('#scanFunding tr').forEach(tr => tr.addEventListener('click', () => { setMarket('futures'); selectSymbol(tr.getAttribute('data-sym')); }));
    return;
  }
  const data = await fetchJsonSafe(API.futures.rest + '/premiumIndex');
  if (!data) return;
  const rows = data.filter(d => isUsdtPair(d.symbol))
    .map(d => ({ symbol: d.symbol, funding: parseFloat(d.lastFundingRate) * 100 }))
    .sort((a, b) => Math.abs(b.funding) - Math.abs(a.funding)).slice(0, 6);
  $('scanFunding').innerHTML = rows.map(r =>
    '<tr class="clickable" data-sym="' + r.symbol + '"><td><b>' + baseOf(r.symbol) + '</b></td><td class="' + (r.funding >= 0 ? 'up' : 'down') + '">' + I.fmtPct(r.funding, 3) + '</td><td class="muted">' + (r.funding >= 0.05 ? 'long crowded' : r.funding <= -0.02 ? 'short crowded' : 'netral') + '</td></tr>'
  ).join('');
  $$('#scanFunding tr').forEach(tr => tr.addEventListener('click', () => { setMarket('futures'); selectSymbol(tr.getAttribute('data-sym')); }));
}

async function fetchKlines(symbol, tf, limit) {
  if (state.provider === 'bybit') {
    const data = await fetchJsonSafe(BYBIT.rest + '/kline?category=' + bybitCategory() + '&symbol=' + symbol + '&interval=' + BYBIT.interval[tf] + '&limit=' + limit);
    if (!data || !data.result || !data.result.list) return null;
    return data.result.list.map(k => ({ t: Math.floor(parseInt(k[0], 10) / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).reverse();
  }
  const data = await fetchJsonSafe(API[state.market].rest + '/klines?symbol=' + symbol + '&interval=' + tf + '&limit=' + limit);
  if (!data) return null;
  return data.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
}
async function loadSparklines() {
  const top = [...state.tickers.values()].sort((a, b) => b.volumeUsd - a.volumeUsd).slice(0, 15);
  for (const t of top) {
    if (state.sparklines.has(t.symbol + state.market)) continue;
    const k = await fetchKlines(t.symbol, '1h', 24);
    if (k) state.sparklines.set(t.symbol + state.market, k.map(c => c.c));
  }
}

/* ---------------- global market context ---------------- */
async function loadGlobal() {
  const [fng, global, trending] = await Promise.all([
    fetchJsonSafe('https://api.alternative.me/fng/?limit=1'),
    fetchJsonSafe('https://api.coingecko.com/api/v3/global'),
    fetchJsonSafe('https://api.coingecko.com/api/v3/search/trending')
  ]);
  if (fng && fng.data && fng.data[0]) {
    const v = parseInt(fng.data[0].value, 10);
    $('fng').innerHTML = v + ' <small class="muted">' + esc(fng.data[0].value_classification) + '</small>';
    $('fng').className = v >= 55 ? 'up' : v <= 45 ? 'down' : 'amber';
  }
  if (global && global.data) {
    $('btcDom').textContent = global.data.market_cap_percentage.btc.toFixed(1) + '%';
    $('totalMcap').innerHTML = I.fmtUsd(global.data.total_market_cap.usd) +
      ' <small class="' + (global.data.market_cap_change_percentage_24h_usd >= 0 ? 'up' : 'down') + '">' +
      I.fmtPct(global.data.market_cap_change_percentage_24h_usd) + '</small>';
  }
  if (trending && trending.coins) {
    $('trending').innerHTML = trending.coins.slice(0, 7).map(c =>
      '<span class="chip">' + esc(c.item.symbol.toUpperCase()) + ' #' + c.item.market_cap_rank + '</span>').join('');
  }
}

/* ---------------- chart ---------------- */
function chartTheme() {
  return {
    layout: { background: { color: '#121a2e' }, textColor: '#8b98b8', fontFamily: 'Consolas, monospace' },
    grid: { vertLines: { color: '#1b2742' }, horzLines: { color: '#1b2742' } },
    timeScale: { borderColor: '#22304f', timeVisible: true, secondsVisible: false },
    rightPriceScale: { borderColor: '#22304f' },
    crosshair: { mode: 0 }
  };
}
function initCharts() {
  if (!window.LightweightCharts) { $('chartFallback').style.display = 'block'; return; }
  const L = window.LightweightCharts;
  chartRefs.chart = L.createChart($('chart'), { ...chartTheme(), height: 420, width: $('chart').clientWidth });
  chartRefs.candle = chartRefs.chart.addCandlestickSeries({
    upColor: '#16c784', downColor: '#ea3943', wickUpColor: '#16c784', wickDownColor: '#ea3943', borderVisible: false
  });
  chartRefs.volume = chartRefs.chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' } });
  chartRefs.chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  const emaColors = { 9: '#38bdf8', 21: '#e8b64c', 55: '#9b7bff', 200: '#ea3943' };
  [9, 21, 55, 200].forEach(p => {
    chartRefs.ema[p] = chartRefs.chart.addLineSeries({ color: emaColors[p], lineWidth: p === 21 ? 2 : 1, priceLineVisible: false, lastValueVisible: false });
  });
  chartRefs.vwap = chartRefs.chart.addLineSeries({ color: '#f5a623', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
  ['upper', 'mid', 'lower'].forEach(k => {
    chartRefs.bb[k] = chartRefs.chart.addLineSeries({ color: '#5b6b8c', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  });
  chartRefs.supertrend = chartRefs.chart.addLineSeries({ color: '#16c784', lineWidth: 2, priceLineVisible: false, lastValueVisible: false });
  chartRefs.ichi.tenkan = chartRefs.chart.addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  chartRefs.ichi.kijun = chartRefs.chart.addLineSeries({ color: '#ea3943', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  chartRefs.ichi.spanA = chartRefs.chart.addLineSeries({ color: 'rgba(22,199,132,.55)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  chartRefs.ichi.spanB = chartRefs.chart.addLineSeries({ color: 'rgba(234,57,67,.55)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
  chartRefs.proj.mid = chartRefs.chart.addLineSeries({ color: '#e8b64c', lineWidth: 2, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
  chartRefs.proj.high = chartRefs.chart.addLineSeries({ color: 'rgba(22,199,132,.6)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
  chartRefs.proj.low = chartRefs.chart.addLineSeries({ color: 'rgba(234,57,67,.6)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
  chartRefs.rsiChart = L.createChart($('rsiChart'), { ...chartTheme(), height: 90, width: $('rsiChart').clientWidth });
  chartRefs.rsi = chartRefs.rsiChart.addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false });
  chartRefs.rsi.createPriceLine({ price: 70, color: '#ea3943', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  chartRefs.rsi.createPriceLine({ price: 30, color: '#16c784', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  chartRefs.macdChart = L.createChart($('macdChart'), { ...chartTheme(), height: 90, width: $('macdChart').clientWidth });
  chartRefs.macdHist = chartRefs.macdChart.addHistogramSeries({ priceLineVisible: false });
  chartRefs.macd = chartRefs.macdChart.addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false });
  chartRefs.macdSig = chartRefs.macdChart.addLineSeries({ color: '#e8b64c', lineWidth: 1, priceLineVisible: false });
  chartRefs.adxChart = L.createChart($('adxChart'), { ...chartTheme(), height: 90, width: $('adxChart').clientWidth });
  chartRefs.adx = chartRefs.adxChart.addLineSeries({ color: '#e8b64c', lineWidth: 2, priceLineVisible: false });
  chartRefs.plusDI = chartRefs.adxChart.addLineSeries({ color: '#16c784', lineWidth: 1, priceLineVisible: false });
  chartRefs.minusDI = chartRefs.adxChart.addLineSeries({ color: '#ea3943', lineWidth: 1, priceLineVisible: false });
  chartRefs.adx.createPriceLine({ price: 25, color: '#8b98b8', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  chartRefs.stochChart = L.createChart($('stochChart'), { ...chartTheme(), height: 90, width: $('stochChart').clientWidth });
  chartRefs.stochK = chartRefs.stochChart.addLineSeries({ color: '#38bdf8', lineWidth: 1, priceLineVisible: false });
  chartRefs.stochD = chartRefs.stochChart.addLineSeries({ color: '#e8b64c', lineWidth: 1, priceLineVisible: false });
  chartRefs.stochK.createPriceLine({ price: 80, color: '#ea3943', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  chartRefs.stochK.createPriceLine({ price: 20, color: '#16c784', lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
  chartRefs.obvChart = L.createChart($('obvChart'), { ...chartTheme(), height: 90, width: $('obvChart').clientWidth });
  chartRefs.obv = chartRefs.obvChart.addLineSeries({ color: '#9b7bff', lineWidth: 1, priceLineVisible: false });
  const allCharts = () => [chartRefs.chart, chartRefs.rsiChart, chartRefs.macdChart, chartRefs.adxChart, chartRefs.stochChart, chartRefs.obvChart].filter(Boolean);
  const sync = src => {
    src.timeScale().subscribeVisibleLogicalRangeChange(range => {
      if (!range) return;
      allCharts().forEach(c => { if (c !== src) c.timeScale().setVisibleLogicalRange(range); });
    });
  };
  allCharts().forEach(sync);
  window.addEventListener('resize', () => {
    const map = [[chartRefs.chart, 'chart'], [chartRefs.rsiChart, 'rsiChart'], [chartRefs.macdChart, 'macdChart'], [chartRefs.adxChart, 'adxChart'], [chartRefs.stochChart, 'stochChart'], [chartRefs.obvChart, 'obvChart']];
    map.forEach(([c, id]) => { if (c) c.applyOptions({ width: $(id).clientWidth }); });
  });
}
function toSeries(values, candles) {
  const out = [];
  values.forEach((v, i) => { if (v != null && isFinite(v)) out.push({ time: candles[i].t, value: v }); });
  return out;
}
function renderIndicators() {
  const cs = state.candles;
  if (!cs.length) return;
  const closes = cs.map(c => c.c);
  const ema9 = I.ema(closes, 9), ema21 = I.ema(closes, 21), ema55 = I.ema(closes, 55), ema200 = I.ema(closes, 200);
  const vwap = I.vwapSeries(cs);
  const bb = I.bollinger(closes, 20, 2);
  const rsi = I.rsi(closes, 14);
  const macd = I.macd(closes);
  const atr = I.atr(cs, 14);
  const st = I.supertrend(cs, 10, 3);
  const ichi = I.ichimoku(cs);
  const adx = I.adx(cs, 14);
  const stoch = I.stochastic(cs, 14, 3);
  const obv = I.obv(cs);
  state.ind = { ema9, ema21, ema55, ema200, vwap, bb, rsi, macd, atr, st, ichi, adx, stoch, obv };
  if (chartRefs.chart) {
    const showEma = $('indEma').checked, showVwap = $('indVwap').checked, showBb = $('indBb').checked;
    chartRefs.ema[9].setData(showEma ? toSeries(ema9, cs) : []);
    chartRefs.ema[21].setData(showEma ? toSeries(ema21, cs) : []);
    chartRefs.ema[55].setData(showEma ? toSeries(ema55, cs) : []);
    chartRefs.ema[200].setData(showEma ? toSeries(ema200, cs) : []);
    chartRefs.vwap.setData(showVwap ? toSeries(vwap, cs) : []);
    chartRefs.bb.upper.setData(showBb ? toSeries(bb.upper, cs) : []);
    chartRefs.bb.mid.setData(showBb ? toSeries(bb.mid, cs) : []);
    chartRefs.bb.lower.setData(showBb ? toSeries(bb.lower, cs) : []);
    $('rsiChart').style.display = $('indRsi').checked ? '' : 'none';
    $('macdChart').style.display = $('indMacd').checked ? '' : 'none';
    chartRefs.rsi.setData(toSeries(rsi, cs));
    chartRefs.macd.setData(toSeries(macd.macd, cs));
    chartRefs.macdSig.setData(toSeries(macd.signal, cs));
    chartRefs.macdHist.setData(macd.hist.map((v, i) => v == null ? null : { time: cs[i].t, value: v, color: v >= 0 ? '#16c784' : '#ea3943' }).filter(Boolean));
    const showSt = $('indSupertrend').checked, showIchi = $('indIchimoku').checked;
    chartRefs.supertrend.setData(showSt ? st.line.map((v, i) => v == null ? null : { time: cs[i].t, value: v, color: st.dir[i] > 0 ? '#16c784' : '#ea3943' }).filter(Boolean) : []);
    const shift = 26 * (TF_SECONDS[state.tf] || 900);
    chartRefs.ichi.tenkan.setData(showIchi ? toSeries(ichi.tenkan, cs) : []);
    chartRefs.ichi.kijun.setData(showIchi ? toSeries(ichi.kijun, cs) : []);
    chartRefs.ichi.spanA.setData(showIchi ? ichi.spanA.map((v, i) => v == null ? null : { time: cs[i].t + shift, value: v }).filter(Boolean) : []);
    chartRefs.ichi.spanB.setData(showIchi ? ichi.spanB.map((v, i) => v == null ? null : { time: cs[i].t + shift, value: v }).filter(Boolean) : []);
    $('adxChart').style.display = $('indAdx').checked ? '' : 'none';
    $('stochChart').style.display = $('indStoch').checked ? '' : 'none';
    $('obvChart').style.display = $('indObv').checked ? '' : 'none';
    chartRefs.adx.setData(toSeries(adx.adx, cs));
    chartRefs.plusDI.setData(toSeries(adx.plusDI, cs));
    chartRefs.minusDI.setData(toSeries(adx.minusDI, cs));
    chartRefs.stochK.setData(toSeries(stoch.k, cs));
    chartRefs.stochD.setData(toSeries(stoch.d, cs));
    chartRefs.obv.setData(toSeries(obv, cs));
    renderLevels();
  } else {
    drawFallbackChart(cs);
  }
  const last = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };
  $('indLegend').innerHTML =
    'EMA9 <b class="cyan">' + I.fmtPrice(last(ema9)) + '</b> · EMA21 <b class="gold">' + I.fmtPrice(last(ema21)) + '</b> · EMA55 <b class="purple">' + I.fmtPrice(last(ema55)) + '</b> · EMA200 <b class="down">' + I.fmtPrice(last(ema200)) + '</b> · VWAP <b class="amber">' + I.fmtPrice(last(vwap)) + '</b><br>' +
    'RSI14 <b>' + (last(rsi) == null ? '-' : last(rsi).toFixed(1)) + '</b> · MACD hist <b>' + (last(macd.hist) == null ? '-' : last(macd.hist).toFixed(4)) + '</b> · ATR14 <b>' + I.fmtPrice(last(atr)) + '</b> · BB ' + I.fmtPrice(last(bb.lower)) + ' – ' + I.fmtPrice(last(bb.upper)) + '<br>' +
    'Supertrend <b class="' + (last(st.dir) > 0 ? 'up' : 'down') + '">' + (last(st.dir) > 0 ? 'NAIK' : 'TURUN') + ' @ ' + I.fmtPrice(last(st.line)) + '</b> · ADX <b>' + (last(adx.adx) == null ? '-' : last(adx.adx).toFixed(1)) + '</b> (+DI ' + (last(adx.plusDI) == null ? '-' : last(adx.plusDI).toFixed(1)) + ' / −DI ' + (last(adx.minusDI) == null ? '-' : last(adx.minusDI).toFixed(1)) + ') · Stochastic %K <b>' + (last(stoch.k) == null ? '-' : last(stoch.k).toFixed(1)) + '</b>';
  renderVerdict();
  renderPrediction();
}
function drawFallbackChart(cs) {
  const cv = $('chartFallback'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#121a2e'; ctx.fillRect(0, 0, W, H);
  const data = cs.slice(-120);
  const min = Math.min(...data.map(c => c.l)), max = Math.max(...data.map(c => c.h));
  const pad = (max - min) * 0.08 || 1;
  const y = v => H - ((v - (min - pad)) / ((max + pad) - (min - pad))) * H;
  const step = W / data.length;
  data.forEach((c, i) => {
    const x = i * step + step / 2;
    ctx.strokeStyle = c.c >= c.o ? '#16c784' : '#ea3943';
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath(); ctx.moveTo(x, y(c.h)); ctx.lineTo(x, y(c.l)); ctx.stroke();
    const top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
    ctx.fillRect(x - step * 0.3, top, step * 0.6, Math.max(1, bot - top));
  });
  ctx.fillStyle = '#8b98b8'; ctx.font = '12px monospace';
  ctx.fillText('Fallback chart (CDN chart tidak termuat) · ' + I.fmtPrice(data.at(-1).c), 10, 18);
}
function setChartData() {
  if (!chartRefs.chart) { renderIndicators(); return; }
  chartRefs.candle.setData(state.candles.map(c => ({ time: c.t, open: c.o, high: c.h, low: c.l, close: c.c })));
  chartRefs.volume.setData(state.candles.map(c => ({ time: c.t, value: c.v, color: c.c >= c.o ? 'rgba(22,199,132,.5)' : 'rgba(234,57,67,.5)' })));
  chartRefs.chart.timeScale().fitContent();
  renderIndicators();
}
async function loadKlines() {
  const cs = await fetchKlines(state.symbol, state.tf, 500);
  if (!cs || !cs.length) return;
  state.candles = cs;
  state.lastPrice = state.candles.at(-1).c;
  setChartData(); updatePairHeader(); loadHtf();
}
async function loadHtf() {
  const cs = await fetchKlines(state.symbol, '4h', 200);
  if (!cs || !cs.length) return;
  const closes = cs.map(c => c.c);
  const lastVal = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };
  state.htf.ema21 = lastVal(I.ema(closes, 21));
  state.htf.ema55 = lastVal(I.ema(closes, 55));
  const last6 = cs.slice(-6);
  state.htf.swingHigh = Math.max(...last6.map(c => c.h));
  state.htf.swingLow = Math.min(...last6.map(c => c.l));
  renderVerdict();
}

/* ---------------- pair header & verdict ---------------- */
function updatePairHeader() {
  const t = state.tickers.get(state.symbol);
  $('pairName').textContent = state.symbol;
  $('marketChip').textContent = state.market.toUpperCase();
  $('bookSymbol').textContent = state.symbol + ' · ' + state.market;
  if (state.lastPrice != null) $('lastPrice').textContent = I.fmtPrice(state.lastPrice);
  if (t) {
    $('chg24').innerHTML = '<span class="' + (t.changePct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(t.changePct) + ' 24h</span>';
    $('statHigh').textContent = I.fmtPrice(t.high);
    $('statLow').textContent = I.fmtPrice(t.low);
    $('statVol').textContent = I.fmtUsd(t.volumeUsd);
    $('statRange').textContent = t.low > 0 ? (((t.high - t.low) / t.low) * 100).toFixed(2) + '%' : '-';
  }
  const c = state.candles.at(-1);
  if (c) $('ohlcLine').textContent = 'O ' + I.fmtPrice(c.o) + ' H ' + I.fmtPrice(c.h) + ' L ' + I.fmtPrice(c.l) + ' C ' + I.fmtPrice(c.c);
}
function whaleFlowWindow(minutes, symbol) {
  const cutoff = Date.now() - minutes * 60000;
  let buy = 0, sell = 0;
  state.whaleEvents.forEach(e => {
    if (e.t < cutoff) return;
    if (symbol && e.symbol !== symbol) return;
    if (e.side === 'BUY') buy += e.usd; else sell += e.usd;
  });
  return { buy, sell, score: I.whaleFlowScore(buy, sell) };
}
function renderVerdict() {
  if (!state.ind || state.lastPrice == null) return;
  const lastVal = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };
  const flow = whaleFlowWindow(15, state.symbol);
  const bookRatio = I.bookImbalance(state.book, 10).ratio;
  const t = state.tickers.get(state.symbol);
  const s = I.signalScore({
    priceVsEma21_4h: state.htf.ema21 != null ? state.lastPrice - state.htf.ema21 : null,
    ema21VsEma55_4h: (state.htf.ema21 != null && state.htf.ema55 != null) ? state.htf.ema21 - state.htf.ema55 : null,
    rsi: lastVal(state.ind.rsi),
    macdHist: lastVal(state.ind.macd.hist),
    whaleFlow: flow.score,
    fundingPct: state.market === 'futures' ? state.futures.fundingPct : null,
    longShortRatio: state.market === 'futures' ? state.futures.lsRatio : null,
    oiChangePct: state.market === 'futures' ? state.futures.oiChangePct : null,
    priceChangePct: t ? t.changePct : null,
    bookRatio: state.book.bids.length ? bookRatio : null
  });
  state.verdict = s;
  const vEl = $('verdict');
  vEl.textContent = s.verdict + ' · ' + state.symbol + ' ' + state.tf;
  vEl.style.color = s.verdict === 'LONG BIAS' ? 'var(--green)' : s.verdict === 'SHORT BIAS' ? 'var(--red)' : 'var(--amber)';
  $('scoreVal').textContent = (s.score >= 0 ? '+' : '') + s.score;
  $('gaugeNeedle').style.left = ((s.score + 100) / 2) + '%';
  $('reasons').innerHTML = s.reasons.map(r =>
    '<li><span>' + esc(r.text) + '</span><span class="pts ' + (r.points > 0 ? 'up' : r.points < 0 ? 'down' : 'muted') + '">' + (r.points >= 0 ? '+' : '') + r.points + '</span></li>').join('');
  const ema21 = state.htf.ema21;
  $('trigLong').textContent = state.htf.swingHigh != null ? I.fmtPrice(Math.max(state.htf.swingHigh, ema21 || 0)) : '-';
  $('trigShort').textContent = state.htf.swingLow != null ? I.fmtPrice(Math.min(state.htf.swingLow, ema21 || Infinity)) : '-';
}

/* ---------------- pivot / fib levels ---------------- */
function computeLevels() {
  const cs = state.candles;
  if (!cs.length) return null;
  const t = state.tickers.get(state.symbol);
  const prevDay = t ? { h: t.high, l: t.low, c: t.price } : { h: Math.max(...cs.slice(-96).map(c => c.h)), l: Math.min(...cs.slice(-96).map(c => c.l)), c: cs.at(-1).c };
  const pv = I.pivots(prevDay);
  const swing = cs.slice(-120);
  const swingHigh = Math.max(...swing.map(c => c.h));
  const swingLow = Math.min(...swing.map(c => c.l));
  const fib = I.fibLevels(swingHigh, swingLow);
  return { pv, fib, swingHigh, swingLow };
}
function renderLevels() {
  if (!chartRefs.candle) return;
  chartRefs.levelLines.forEach(l => { try { chartRefs.candle.removePriceLine(l); } catch (e) { /* ignore */ } });
  chartRefs.levelLines = [];
  if (!$('indLevels').checked) return;
  const lv = computeLevels();
  if (!lv) return;
  state.levels = lv;
  const add = (price, color, title) => {
    chartRefs.levelLines.push(chartRefs.candle.createPriceLine({ price, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title }));
  };
  add(lv.pv.p, '#e8b64c', 'Pivot');
  add(lv.pv.r1, 'rgba(22,199,132,.7)', 'R1'); add(lv.pv.r2, 'rgba(22,199,132,.45)', 'R2');
  add(lv.pv.s1, 'rgba(234,57,67,.7)', 'S1'); add(lv.pv.s2, 'rgba(234,57,67,.45)', 'S2');
  lv.fib.filter(f => f.kind === 'retracement' && [0.382, 0.5, 0.618].includes(f.level))
    .forEach(f => add(f.price, 'rgba(155,123,255,.55)', 'Fib ' + f.level));
}

/* ---------------- probabilistic prediction ---------------- */
function renderPrediction() {
  if (!state.ind || state.lastPrice == null || !state.verdict) return;
  const lastVal = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };
  const ind = state.ind;
  const horizonMin = parseInt($('predHorizon').value, 10);
  const horizonCandles = Math.max(1, Math.min(96, Math.round(horizonMin / (TF_MINUTES[state.tf] || 15))));
  const obvArr = ind.obv;
  const obvSlope = obvArr.length > 20 ? Math.sign(obvArr.at(-1) - obvArr.at(-20)) : 0;
  const cvdSlope = state.cvdSeries.length > 20 ? Math.sign(state.cvdSeries.at(-1).v - state.cvdSeries.at(-20).v) : Math.sign(state.cvd);
  const spanA = lastVal(ind.ichi.spanA), spanB = lastVal(ind.ichi.spanB);
  const cloudTop = (spanA != null && spanB != null) ? Math.max(spanA, spanB) : null;
  const cloudBottom = (spanA != null && spanB != null) ? Math.min(spanA, spanB) : null;
  const lv = state.levels || computeLevels();
  const pred = I.predictMarket({
    signalScore: state.verdict.score,
    supertrendDir: lastVal(ind.st.dir),
    adx: lastVal(ind.adx.adx), plusDI: lastVal(ind.adx.plusDI), minusDI: lastVal(ind.adx.minusDI),
    stochK: lastVal(ind.stoch.k),
    obvSlope, cvdSlope,
    ichimokuAboveCloud: cloudTop != null ? state.lastPrice > cloudTop : null,
    price: state.lastPrice, atr: lastVal(ind.atr), horizonCandles,
    resistance: lv ? lv.pv.r1 : state.htf.swingHigh,
    support: lv ? lv.pv.s1 : state.htf.swingLow
  });
  state.prediction = pred;
  $('predUp').textContent = pred.probUp + '%';
  $('predDown').textContent = pred.probDown + '%';
  $('predMove').textContent = '±' + pred.expected.movePct.toFixed(2) + '%';
  $('predMeter').style.width = pred.probUp + '%';
  $('predMid').textContent = 'Target tengah: ' + I.fmtPrice(pred.expected.mid) + ' · rentang ' + I.fmtPrice(pred.expected.low) + ' – ' + I.fmtPrice(pred.expected.high);
  $('predConfidence').textContent = 'Keyakinan: ' + pred.confidence + ' · skor ' + (pred.score >= 0 ? '+' : '') + pred.score;
  $('predConfidence').style.color = pred.confidence === 'TINGGI' ? 'var(--green)' : pred.confidence === 'SEDANG' ? 'var(--amber)' : 'var(--muted)';
  $('predScenarios').innerHTML = pred.scenarios.map(s =>
    '<tr><td>' + esc(s.name) + '</td><td><b>' + s.prob + '%</b></td><td>' + I.fmtPrice(s.target) + '</td><td>' + (s.invalidation == null ? '-' : I.fmtPrice(s.invalidation)) + '</td></tr>'
  ).join('');
  $('predFactors').innerHTML = pred.factors.map(f =>
    '<li><span>' + esc(f.text) + '</span><span class="pts ' + (f.points > 0 ? 'up' : f.points < 0 ? 'down' : 'muted') + '">' + (f.points >= 0 ? '+' : '') + f.points + '</span></li>').join('');
  const btHorizon = Math.max(1, Math.min(24, horizonCandles));
  const bt = I.backtestDirection(state.candles, btHorizon);
  $('predBacktest').innerHTML = bt.samples
    ? 'Akurasi historis model sederhana (EMA/RSI/MACD) di ' + state.symbol + ' ' + state.tf + ', horizon ' + btHorizon + ' candle: <b>' + bt.hitRate.toFixed(1) + '%</b> dari ' + bt.samples + ' sampel · return rata-rata searah prediksi ' + I.fmtPct(bt.avgReturnPct, 3) + ' (belum termasuk fee; masa lalu tidak menjamin masa depan).'
    : 'Akurasi historis: data belum cukup.';
  /* projection lines on chart */
  if (chartRefs.chart) {
    const show = $('predProjection').checked;
    if (!show) { chartRefs.proj.mid.setData([]); chartRefs.proj.high.setData([]); chartRefs.proj.low.setData([]); return; }
    const lastC = state.candles.at(-1);
    const step = TF_SECONDS[state.tf] || 900;
    const steps = Math.min(horizonCandles, 48);
    const mid = [], high = [], low = [];
    for (let i = 0; i <= steps; i++) {
      const t = lastC.t + i * step;
      const frac = i / steps;
      const drift = (pred.expected.mid - state.lastPrice) * frac;
      const band = (pred.expected.high - pred.expected.mid) * Math.sqrt(frac);
      mid.push({ time: t, value: state.lastPrice + drift });
      high.push({ time: t, value: state.lastPrice + drift + band });
      low.push({ time: t, value: state.lastPrice + drift - band });
    }
    chartRefs.proj.mid.setData(mid);
    chartRefs.proj.high.setData(high);
    chartRefs.proj.low.setData(low);
  }
}

/* ---------------- futures metrics & cross-venue ---------------- */
async function loadFuturesMetrics() {
  if (state.market !== 'futures') { $('futuresPanel').classList.add('hidden'); return; }
  $('futuresPanel').classList.remove('hidden');
  const sym = state.symbol;
  if (state.provider === 'bybit') {
    const t = state.tickers.get(sym);
    if (t && t.fundingRate != null) {
      state.futures.fundingPct = t.fundingRate * 100;
      $('mFunding').innerHTML = '<span class="' + (state.futures.fundingPct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.fundingPct, 4) + '</span>';
      if (t.nextFundingTime) $('mFundingTime').textContent = timeWib(t.nextFundingTime) + ' WIB';
      if (t.markPrice) $('mMark').textContent = I.fmtPrice(t.markPrice) + ' / ' + I.fmtPrice(t.indexPrice);
      if (t.openInterest != null) { state.futures.oi = t.openInterest; $('mOI').textContent = I.fmtUsd(t.openInterest * (state.lastPrice || 0)); }
    }
    const [oiHist, ratio] = await Promise.all([
      fetchJsonSafe(BYBIT.rest + '/open-interest?category=linear&symbol=' + sym + '&intervalTime=5min&limit=13'),
      fetchJsonSafe(BYBIT.rest + '/account-ratio?category=linear&symbol=' + sym + '&period=5min&limit=1')
    ]);
    if (oiHist && oiHist.result && oiHist.result.list && oiHist.result.list.length > 1) {
      const list = oiHist.result.list;
      const first = parseFloat(list.at(-1).openInterest), last = parseFloat(list[0].openInterest);
      state.futures.oiChangePct = first > 0 ? ((last - first) / first) * 100 : null;
      $('mOIChg').innerHTML = state.futures.oiChangePct == null ? '-' : '<span class="' + (state.futures.oiChangePct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.oiChangePct) + '</span>';
    }
    if (ratio && ratio.result && ratio.result.list && ratio.result.list[0]) {
      const r = ratio.result.list[0];
      const buy = parseFloat(r.buyRatio), sell = parseFloat(r.sellRatio);
      state.futures.lsRatio = sell > 0 ? buy / sell : null;
      $('mLS').textContent = state.futures.lsRatio ? state.futures.lsRatio.toFixed(2) + ' (' + Math.round(buy * 100) + '% long)' : '-';
      $('mTopLS').textContent = '-';
      $('mTaker').textContent = '-';
    }
    renderVerdict();
    return;
  }
  const [prem, oi, oiHist, ls, topLs, taker] = await Promise.all([
    fetchJsonSafe(API.futures.rest + '/premiumIndex?symbol=' + sym),
    fetchJsonSafe(API.futures.rest + '/openInterest?symbol=' + sym),
    fetchJsonSafe(API.futures.data + '/openInterestHist?symbol=' + sym + '&period=5m&limit=13'),
    fetchJsonSafe(API.futures.data + '/globalLongShortAccountRatio?symbol=' + sym + '&period=5m&limit=1'),
    fetchJsonSafe(API.futures.data + '/topLongShortPositionRatio?symbol=' + sym + '&period=5m&limit=1'),
    fetchJsonSafe(API.futures.data + '/takerlongshortRatio?symbol=' + sym + '&period=5m&limit=1')
  ]);
  if (prem) {
    state.futures.fundingPct = parseFloat(prem.lastFundingRate) * 100;
    $('mFunding').innerHTML = '<span class="' + (state.futures.fundingPct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.fundingPct, 4) + '</span>';
    $('mFundingTime').textContent = timeWib(prem.nextFundingTime) + ' WIB';
    $('mMark').textContent = I.fmtPrice(parseFloat(prem.markPrice)) + ' / ' + I.fmtPrice(parseFloat(prem.indexPrice));
  }
  if (oi) {
    state.futures.oi = parseFloat(oi.openInterest);
    $('mOI').textContent = I.fmtUsd(state.futures.oi * (state.lastPrice || 0));
  }
  if (oiHist && oiHist.length > 1) {
    const first = parseFloat(oiHist[0].sumOpenInterestValue), last = parseFloat(oiHist.at(-1).sumOpenInterestValue);
    state.futures.oiChangePct = first > 0 ? ((last - first) / first) * 100 : null;
    $('mOIChg').innerHTML = state.futures.oiChangePct == null ? '-' : '<span class="' + (state.futures.oiChangePct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.oiChangePct) + '</span>';
  }
  if (ls && ls[0]) { state.futures.lsRatio = parseFloat(ls[0].longShortRatio); $('mLS').textContent = state.futures.lsRatio.toFixed(2) + ' (' + (parseFloat(ls[0].longAccount) * 100).toFixed(0) + '% long)'; }
  if (topLs && topLs[0]) $('mTopLS').textContent = parseFloat(topLs[0].longShortRatio).toFixed(2);
  if (taker && taker[0]) $('mTaker').textContent = parseFloat(taker[0].buySellRatio).toFixed(2);
  renderVerdict();
}
async function loadCrossVenue() {
  const map = VENUE_MAP[state.symbol];
  const rows = [{ venue: 'Binance ' + state.market, price: state.lastPrice }];
  if (map) {
    const [kr, cb] = await Promise.all([
      fetchJsonSafe('https://api.kraken.com/0/public/Ticker?pair=' + map.kraken),
      fetchJsonSafe('https://api.exchange.coinbase.com/products/' + map.coinbase + '/ticker')
    ]);
    if (kr && kr.result) {
      const key = Object.keys(kr.result)[0];
      rows.push({ venue: 'Kraken', price: parseFloat(kr.result[key].c[0]) });
    }
    if (cb && cb.price) rows.push({ venue: 'Coinbase', price: parseFloat(cb.price) });
  }
  const base = rows[0].price;
  $('venueTable').innerHTML = rows.map(r => {
    const diff = (base && r.price) ? ((r.price - base) / base) * 10000 : null;
    return '<tr><td>' + esc(r.venue) + '</td><td>' + I.fmtPrice(r.price) + '</td><td>' + (diff == null ? '-' : diff.toFixed(1) + ' bps') + '</td></tr>';
  }).join('') + (map ? '' : '<tr><td colspan="3" class="muted">Pair ini belum ada pemetaan Kraken/Coinbase — verifikasi venue lain manual.</td></tr>');
}

/* ---------------- websockets ---------------- */
function setWsState(on, label) {
  $('wsDot').className = 'status-dot' + (on ? ' on' : '');
  $('wsState').textContent = label;
}
function connectWs(kind, url, onMessage) {
  if (kind === 'main') state.wsStartedAt = Date.now();
  const old = state.ws[kind];
  if (old) { try { old.onclose = null; old.close(); } catch (e) { /* ignore */ } }
  const ws = new WebSocket(url);
  state.ws[kind] = ws;
  ws.onopen = () => { state.ws.retries = 0; if (kind === 'main') setWsState(true, 'live'); };
  ws.onmessage = ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (kind === 'main') {
      state.lastWsMsg = Date.now();
      const payload = msg.data || msg;
      if (state.polling && payload && payload.e === 'aggTrade') stopPolling();
    }
    if (kind === 'whale') state.lastWhaleMsg = Date.now();
    onMessage(msg.data || msg, msg.stream || '');
  };
  ws.onclose = () => {
    if (kind === 'main') setWsState(false, 'reconnecting');
    state.ws.retries = Math.min(state.ws.retries + 1, 6);
    setTimeout(() => { if (state.ws[kind] === ws) connectWs(kind, url, onMessage); }, 1000 * state.ws.retries);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
  return ws;
}
/* ---- REST polling fallback when WebSocket is blocked by the network ---- */
function startPolling() {
  if (state.polling || state.provider !== 'binance') return;
  state.polling = true;
  setWsState(true, 'REST polling (WS terblokir)');
  if (!state.liquidations.length) $('liqFeed').innerHTML = '<div class="muted" style="font-size:12px">Mode REST polling: likuidasi realtime nonaktif (stream forceOrder butuh WebSocket). Panel lain tetap live via REST.</div>';
  toast('WebSocket terblokir jaringan', 'Terminal beralih ke REST polling tiap 3 detik — data tetap live, likuidasi realtime nonaktif di mode ini.');
  const tick = async () => {
    if (!state.polling) return;
    const sym = state.symbol;
    const [price, kl, depth, agg] = await Promise.all([
      fetchJsonSafe(API[state.market].rest + '/ticker/price?symbol=' + sym),
      fetchKlines(sym, state.tf, 2),
      fetchJsonSafe(API[state.market].rest + '/depth?symbol=' + sym + '&limit=20'),
      fetchJsonSafe(API[state.market].rest + '/aggTrades?symbol=' + sym + '&limit=50')
    ]);
    if (price && price.price) {
      state.lastPrice = parseFloat(price.price);
      const t = state.tickers.get(sym); if (t) t.price = state.lastPrice;
      updatePairHeader(); checkAlerts(); checkPaper();
    }
    if (kl && kl.length) {
      kl.forEach(candle => {
        const lastC = state.candles.at(-1);
        if (lastC && lastC.t === candle.t) state.candles[state.candles.length - 1] = candle;
        else if (!lastC || candle.t > lastC.t) state.candles.push(candle);
        if (chartRefs.candle) {
          chartRefs.candle.update({ time: candle.t, open: candle.o, high: candle.h, low: candle.l, close: candle.c });
          chartRefs.volume.update({ time: candle.t, value: candle.v, color: candle.c >= candle.o ? 'rgba(22,199,132,.5)' : 'rgba(234,57,67,.5)' });
        }
      });
      renderIndicators();
    }
    if (depth && depth.bids) { state.book = { bids: depth.bids, asks: depth.asks }; renderBook(); }
    if (agg && agg.length) {
      state.seenAgg = state.seenAgg || new Set();
      agg.forEach(a => {
        const id = sym + ':' + a.a;
        if (state.seenAgg.has(id)) return;
        state.seenAgg.add(id);
        if (state.seenAgg.size > 5000) state.seenAgg = new Set([...state.seenAgg].slice(-2000));
        handleAggTrade({ p: a.p, q: a.q, m: a.m, T: a.T, s: sym }, sym, state.market, true);
      });
    }
  };
  tick();
  state.pollTimer = setInterval(tick, 3000);
  state.pollWhaleTimer = setInterval(async () => {
    if (!state.polling) return;
    for (const s of WHALE_SCAN_SYMBOLS) {
      if (s === state.symbol) continue;
      const agg = await fetchJsonSafe(API[state.market].rest + '/aggTrades?symbol=' + s + '&limit=20');
      if (!agg) continue;
      state.seenAgg = state.seenAgg || new Set();
      agg.forEach(a => {
        const id = s + ':' + a.a;
        if (state.seenAgg.has(id)) return;
        state.seenAgg.add(id);
        handleAggTrade({ p: a.p, q: a.q, m: a.m, T: a.T, s }, s, state.market, false);
      });
    }
  }, 8000);
}
function stopPolling() {
  state.polling = false;
  clearInterval(state.pollTimer); clearInterval(state.pollWhaleTimer);
  setWsState(true, 'live');
  toast('WebSocket pulih', 'Kembali ke stream realtime.');
}
function wsWatchdog() {
  if (state.provider !== 'binance' || state.polling) return;
  const now = Date.now();
  const started = state.wsStartedAt || now;
  const wsStale = state.lastWsMsg ? now - state.lastWsMsg > 12000 : now - started > 12000;
  const aggStale = state.lastAggMsg ? now - state.lastAggMsg > 20000 : now - started > 20000;
  if (wsStale || aggStale) { startPolling(); return; }
  if (state.lastWhaleMsg && now - state.lastWhaleMsg > 25000) {
    state.lastWhaleMsg = now;
    connectWhaleWs();
  }
}
function connectMainWs() {
  state.lastWsMsg = null; state.lastAggMsg = null; state.wsStartedAt = Date.now();
  if (state.provider === 'bybit') return connectMainWsBybit();
  const s = state.symbol.toLowerCase();
  const streams = [s + '@kline_' + state.tf, s + '@aggTrade', s + '@depth20@100ms', '!miniTicker@arr'];
  if (state.market === 'futures') streams.push(s + '@markPrice@1s');
  connectWs('main', API[state.market].ws + streams.join('/'), handleMainMessage);
}

/* ---- Bybit websocket (fallback provider) ---- */
const bybitBook = { bids: new Map(), asks: new Map() };
function connectBybitWs(kind, topics, onData) {
  const old = state.ws[kind];
  if (old) { try { old.onclose = null; old.close(); } catch (e) { /* ignore */ } }
  const url = state.market === 'futures' ? BYBIT.wsLinear : BYBIT.wsSpot;
  const ws = new WebSocket(url);
  state.ws[kind] = ws;
  ws.onopen = () => {
    state.ws.retries = 0;
    if (kind === 'main') setWsState(true, 'live · Bybit');
    ws.send(JSON.stringify({ op: 'subscribe', args: topics }));
    ws._ping = setInterval(() => { try { ws.send(JSON.stringify({ op: 'ping' })); } catch (e) { /* ignore */ } }, 20000);
  };
  ws.onmessage = ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (msg.topic) onData(msg);
  };
  ws.onclose = () => {
    clearInterval(ws._ping);
    if (kind === 'main') setWsState(false, 'reconnecting');
    state.ws.retries = Math.min(state.ws.retries + 1, 6);
    setTimeout(() => { if (state.ws[kind] === ws) connectBybitWs(kind, topics, onData); }, 1000 * state.ws.retries);
  };
  ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
  return ws;
}
function connectMainWsBybit() {
  const sym = state.symbol;
  bybitBook.bids.clear(); bybitBook.asks.clear();
  const topics = [
    'kline.' + BYBIT.interval[state.tf] + '.' + sym,
    'publicTrade.' + sym,
    'orderbook.50.' + sym,
    'tickers.' + sym
  ];
  connectBybitWs('main', topics, msg => {
    if (msg.topic.startsWith('kline.')) {
      (msg.data || []).forEach(k => {
        const candle = { t: Math.floor(parseInt(k.start, 10) / 1000), o: +k.open, h: +k.high, l: +k.low, c: +k.close, v: +k.volume };
        const lastC = state.candles.at(-1);
        if (lastC && lastC.t === candle.t) state.candles[state.candles.length - 1] = candle;
        else if (!lastC || candle.t > lastC.t) { state.candles.push(candle); if (state.candles.length > 600) state.candles.shift(); }
        state.lastPrice = candle.c;
        if (chartRefs.candle) {
          chartRefs.candle.update({ time: candle.t, open: candle.o, high: candle.h, low: candle.l, close: candle.c });
          chartRefs.volume.update({ time: candle.t, value: candle.v, color: candle.c >= candle.o ? 'rgba(22,199,132,.5)' : 'rgba(234,57,67,.5)' });
        }
        updatePairHeader(); checkAlerts(); checkPaper();
        if (k.confirm) { renderIndicators(); loadHtf(); }
      });
    } else if (msg.topic.startsWith('publicTrade.')) {
      state.lastAggMsg = Date.now();
      (msg.data || []).forEach(tr => {
        handleAggTrade({ p: tr.p, q: tr.v, m: tr.S === 'Sell', T: tr.T, s: tr.s }, tr.s, state.market, tr.s === state.symbol);
      });
    } else if (msg.topic.startsWith('orderbook.')) {
      const d = msg.data || {};
      const apply = (map, levels, isSnapshot) => {
        if (isSnapshot) map.clear();
        (levels || []).forEach(([p, q]) => { parseFloat(q) === 0 ? map.delete(p) : map.set(p, q); });
      };
      const isSnap = msg.type === 'snapshot';
      apply(bybitBook.bids, d.b, isSnap);
      apply(bybitBook.asks, d.a, isSnap);
      const sortLevels = (map, desc) => [...map.entries()].sort((a, b) => desc ? parseFloat(b[0]) - parseFloat(a[0]) : parseFloat(a[0]) - parseFloat(b[0])).slice(0, 20);
      state.book = { bids: sortLevels(bybitBook.bids, true), asks: sortLevels(bybitBook.asks, false) };
      renderBook();
    } else if (msg.topic.startsWith('tickers.')) {
      const d = msg.data || {};
      const t = state.tickers.get(sym);
      if (t) {
        if (d.lastPrice) { t.price = parseFloat(d.lastPrice); state.lastPrice = t.price; }
        if (d.price24hPcnt) t.changePct = parseFloat(d.price24hPcnt) * 100;
        if (d.highPrice24h) t.high = parseFloat(d.highPrice24h);
        if (d.lowPrice24h) t.low = parseFloat(d.lowPrice24h);
        if (d.turnover24h) t.volumeUsd = parseFloat(d.turnover24h);
        if (d.fundingRate) { t.fundingRate = parseFloat(d.fundingRate); state.futures.fundingPct = t.fundingRate * 100; $('mFunding').innerHTML = '<span class="' + (state.futures.fundingPct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.fundingPct, 4) + '</span>'; }
        if (d.markPrice) { t.markPrice = parseFloat(d.markPrice); $('mMark').textContent = I.fmtPrice(t.markPrice) + ' / ' + I.fmtPrice(parseFloat(d.indexPrice || t.indexPrice)); }
        if (d.nextFundingTime) $('mFundingTime').textContent = timeWib(parseInt(d.nextFundingTime, 10)) + ' WIB';
        updatePairHeader(); checkAlerts(); checkPaper();
      }
    }
  });
}
function handleMainMessage(d, stream) {
  if (Array.isArray(d)) { handleMiniTickers(d); return; }
  if (!d || !d.e) return;
  if (d.e === 'kline') {
    const k = d.k;
    const candle = { t: Math.floor(k.t / 1000), o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v };
    const lastC = state.candles.at(-1);
    if (lastC && lastC.t === candle.t) state.candles[state.candles.length - 1] = candle;
    else if (!lastC || candle.t > lastC.t) { state.candles.push(candle); if (state.candles.length > 600) state.candles.shift(); }
    state.lastPrice = candle.c;
    if (chartRefs.candle) {
      chartRefs.candle.update({ time: candle.t, open: candle.o, high: candle.h, low: candle.l, close: candle.c });
      chartRefs.volume.update({ time: candle.t, value: candle.v, color: candle.c >= candle.o ? 'rgba(22,199,132,.5)' : 'rgba(234,57,67,.5)' });
    }
    updatePairHeader(); checkAlerts(); checkPaper();
    if (k.x) { renderIndicators(); loadHtf(); }
  } else if (d.e === 'aggTrade') {
    state.lastAggMsg = Date.now();
    handleAggTrade(d, state.symbol, state.market, true);
  } else if (d.e === 'depthUpdate') {
    state.book = { bids: d.b || [], asks: d.a || [] };
    renderBook();
  } else if (d.e === 'markPriceUpdate') {
    state.futures.fundingPct = parseFloat(d.r) * 100;
    $('mFunding').innerHTML = '<span class="' + (state.futures.fundingPct >= 0 ? 'up' : 'down') + '">' + I.fmtPct(state.futures.fundingPct, 4) + '</span>';
    $('mMark').textContent = I.fmtPrice(parseFloat(d.p)) + ' / ' + I.fmtPrice(parseFloat(d.i));
    $('mFundingTime').textContent = timeWib(d.T) + ' WIB';
  }
}
function handleMiniTickers(arr) {
  if (!Array.isArray(arr)) return;
  let dirty = false;
  arr.forEach(m => {
    const t = state.tickers.get(m.s);
    if (!t) return;
    t.price = parseFloat(m.c); t.high = parseFloat(m.h); t.low = parseFloat(m.l);
    t.volumeUsd = parseFloat(m.q); t.open = parseFloat(m.o);
    t.changePct = t.open > 0 ? ((t.price - t.open) / t.open) * 100 : t.changePct;
    dirty = true;
    if (m.s === state.symbol) { state.lastPrice = t.price; }
  });
  if (dirty) {
    updatePairHeader(); checkAlerts(); checkPaper();
    if (!handleMiniTickers._t || Date.now() - handleMiniTickers._t > 3000) {
      handleMiniTickers._t = Date.now();
      renderWatchlist(); renderHeatmap(); renderScanner(); renderTape();
    }
  }
}

/* ---------------- trades, CVD, whale ---------------- */
function handleAggTrade(d, symbol, market, isSelected) {
  const price = parseFloat(d.p), qty = parseFloat(d.q);
  const usd = price * qty;
  const side = d.m ? 'SELL' : 'BUY'; // m=true: buyer is maker -> taker sell
  const trade = { t: d.T || Date.now(), symbol, market, side, price, qty, usd, isBuyerMaker: !!d.m };
  if (isSelected && symbol === state.symbol) {
    state.cvd += I.tradeDeltaUsd(trade);
    state.cvdSeries.push({ t: trade.t, v: state.cvd });
    if (state.cvdSeries.length > 400) state.cvdSeries.shift();
    state.trades.unshift(trade);
    if (state.trades.length > 60) state.trades.pop();
    renderTapeFeed(); drawCvd();
  }
  const cls = I.classifyWhale(usd, state.whaleThreshold);
  if (cls.isWhale) {
    const ev = { ...trade, tier: cls.tier, label: cls.label };
    state.whaleEvents.unshift(ev);
    if (state.whaleEvents.length > 300) state.whaleEvents.pop();
    renderWhaleFeed(); renderWhaleStats(); renderVerdict();
    if (cls.tier === 'MEGA' || usd >= state.whaleThreshold * 5) {
      toast('🐋 ' + cls.label + ' ' + side + ' ' + symbol, I.fmtUsd(usd) + ' @ ' + I.fmtPrice(price) + ' · ' + market + ' · ' + timeWib(trade.t) + ' WIB');
    }
  }
}
function connectWhaleWs() {
  if (state.provider === 'bybit') {
    const topics = WHALE_SCAN_SYMBOLS.filter(s => s !== state.symbol).map(s => 'publicTrade.' + s);
    connectBybitWs('whale', topics, msg => {
      (msg.data || []).forEach(tr => {
        handleAggTrade({ p: tr.p, q: tr.v, m: tr.S === 'Sell', T: tr.T, s: tr.s }, tr.s, state.market, false);
      });
    });
    return;
  }
  const streams = WHALE_SCAN_SYMBOLS.map(s => s.toLowerCase() + '@aggTrade');
  connectWs('whale', API[state.market].ws + streams.join('/'), (d, stream) => {
    if (!d || d.e !== 'aggTrade') return;
    handleAggTrade(d, d.s, state.market, d.s === state.symbol);
  });
}
function renderWhaleStats() {
  const f = whaleFlowWindow(15, null);
  $('whaleBuy').textContent = I.fmtUsd(f.buy);
  $('whaleSell').textContent = I.fmtUsd(f.sell);
  $('whaleNet').innerHTML = '<span class="' + (f.buy - f.sell >= 0 ? 'up' : 'down') + '">' + I.fmtUsd(f.buy - f.sell) + '</span>';
  const total = f.buy + f.sell;
  $('whaleMeter').style.width = (total > 0 ? (f.buy / total) * 100 : 50) + '%';
  $('whaleScoreLbl').textContent = 'Flow score ' + (f.score >= 0 ? '+' : '') + f.score + ' (15m, semua pair scan)';
}
function renderWhaleFeed() {
  $('whaleFeed').innerHTML = state.whaleEvents.slice(0, 40).map(e =>
    '<div class="feed-item ' + (e.side === 'BUY' ? 'buy' : 'sell') + '">' +
    '<span class="chip ' + e.tier.toLowerCase() + '">' + e.label + '</span> ' +
    '<b class="' + (e.side === 'BUY' ? 'up' : 'down') + '">' + e.side + ' ' + e.symbol + '</b> ' +
    '<span class="mono">' + I.fmtUsd(e.usd) + ' @ ' + I.fmtPrice(e.price) + '</span>' +
    '<div class="meta">' + e.market + ' · qty ' + e.qty + ' · ' + timeWib(e.t) + ' WIB</div></div>'
  ).join('') || '<div class="muted" style="font-size:12px">Belum ada whale di atas ambang. Turunkan ambang untuk melihat lebih banyak.</div>';
}
function renderTapeFeed() {
  $('tapeFeed').innerHTML = state.trades.slice(0, 30).map(t => {
    const cls = I.classifyWhale(t.usd, state.whaleThreshold);
    return '<div class="feed-item ' + (t.side === 'BUY' ? 'buy' : 'sell') + '">' +
      '<b class="' + (t.side === 'BUY' ? 'up' : 'down') + '">' + t.side + '</b> <span class="mono">' + I.fmtPrice(t.price) + ' · ' + I.fmtUsd(t.usd) + '</span>' +
      (cls.isWhale ? ' <span class="chip ' + cls.tier.toLowerCase() + '">' + cls.label + '</span>' : '') +
      '<div class="meta">' + timeWib(t.t) + ' WIB · qty ' + t.qty + '</div></div>';
  }).join('');
}
function drawCvd() {
  const cv = $('cvdCanvas'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0f1524'; ctx.fillRect(0, 0, W, H);
  const data = state.cvdSeries.slice(-200);
  if (data.length < 2) { $('cvdLbl').textContent = 'CVD sesi: mengumpulkan trade…'; return; }
  const min = Math.min(...data.map(d => d.v)), max = Math.max(...data.map(d => d.v));
  const span = (max - min) || 1;
  const y = v => H - 8 - ((v - min) / span) * (H - 16);
  ctx.strokeStyle = '#22304f'; ctx.beginPath(); ctx.moveTo(0, y(0)); ctx.lineTo(W, y(0)); ctx.stroke();
  ctx.strokeStyle = state.cvd >= 0 ? '#16c784' : '#ea3943'; ctx.lineWidth = 2; ctx.beginPath();
  data.forEach((d, i) => { const x = (i / (data.length - 1)) * W; i === 0 ? ctx.moveTo(x, y(d.v)) : ctx.lineTo(x, y(d.v)); });
  ctx.stroke(); ctx.lineWidth = 1;
  $('cvdLbl').innerHTML = 'CVD sesi ' + state.symbol + ': <b class="' + (state.cvd >= 0 ? 'up' : 'down') + '">' + I.fmtUsd(state.cvd) + '</b> · CVD naik + harga naik = beli agresif sehat; CVD turun saat harga naik = divergensi, waspada.';
}

/* ---------------- order book & walls ---------------- */
function renderBook() {
  const bids = state.book.bids.slice(0, 12), asks = state.book.asks.slice(0, 12);
  const walls = I.detectWalls(state.book, { mult: 6, minUsd: 250000 });
  const wallKey = w => w.side + '@' + w.price;
  const now = Date.now();
  const seen = new Set();
  /* Wall popup notifications are OFF by default (user request 2026-12-12:
     popup Wall ASK/BID terlalu mengganggu). The panel toggle can opt in to
     throttled alerts; either way walls stay visible as 🧱 rows plus this
     quiet list with age, so a fast-vanishing wall still reads as spoof risk. */
  walls.forEach(w => {
    const key = wallKey(w); seen.add(key);
    if (!state.walls.has(key)) state.walls.set(key, { firstSeen: now, usd: w.usd, notified: false });
    const rec = state.walls.get(key);
    rec.usd = w.usd;
    if (state.wallNotify && !rec.notified && now - rec.firstSeen >= 3000 && now - (state.wallToastAt[w.side] || 0) >= 60000) {
      rec.notified = true;
      state.wallToastAt[w.side] = now;
      toast('🧱 Wall ' + w.side + ' muncul ' + state.symbol, I.fmtUsd(w.usd) + ' @ ' + I.fmtPrice(w.price) + ' (' + w.ratio.toFixed(1) + '× median, bertahan ≥3 dtk)', 'wall');
    }
  });
  [...state.walls.keys()].forEach(key => {
    if (!seen.has(key)) {
      const rec = state.walls.get(key);
      const ageSec = Math.round((now - rec.firstSeen) / 1000);
      if (state.wallNotify && rec.notified && ageSec >= 10 && now - (state.wallToastAt.gone || 0) >= 60000) {
        state.wallToastAt.gone = now;
        toast('Wall hilang ' + state.symbol, key + ' · bertahan ' + ageSec + ' dtk · ' + I.fmtUsd(rec.usd) + (ageSec < 60 ? ' · cepat hilang, dugaan spoof' : ''), 'wall');
      }
      state.walls.delete(key);
    }
  });
  const wallListEl = $('wallList');
  if (wallListEl) {
    wallListEl.innerHTML = walls.length
      ? walls.slice(0, 4).map(w => {
          const rec = state.walls.get(wallKey(w));
          const ageSec = rec ? Math.round((now - rec.firstSeen) / 1000) : 0;
          return '🧱 <b class="' + (w.side === 'BID' ? 'up' : 'down') + '">' + w.side + '</b> ' + I.fmtUsd(w.usd) + ' @ ' + I.fmtPrice(w.price) + ' · ' + w.ratio.toFixed(1) + '× median · ' + ageSec + ' dtk';
        }).join('<br>')
      : 'Tidak ada wall besar saat ini.';
  }
  const wallPrices = new Set(walls.map(w => w.side + w.price));
  const maxUsd = Math.max(...[...bids, ...asks].map(l => parseFloat(l[0]) * parseFloat(l[1])), 1);
  const row = (l, side) => {
    const price = parseFloat(l[0]), qty = parseFloat(l[1]), usd = price * qty;
    const isWall = wallPrices.has(side + price);
    return '<div class="book-row ' + side.toLowerCase() + (isWall ? ' wall' : '') + '">' +
      '<span class="bar" style="width:' + Math.round((usd / maxUsd) * 100) + '%"></span>' +
      '<span class="' + (side === 'ASK' ? 'down' : 'up') + '">' + I.fmtPrice(price) + '</span>' +
      '<span class="r">' + qty + '</span><span class="r">' + I.fmtUsd(usd) + (isWall ? ' 🧱' : '') + '</span></div>';
  };
  $('bookAsks').innerHTML = [...asks].reverse().map(l => row(l, 'ASK')).join('');
  $('bookBids').innerHTML = bids.map(l => row(l, 'BID')).join('');
  if (bids.length && asks.length) {
    const bestBid = parseFloat(bids[0][0]), bestAsk = parseFloat(asks[0][0]);
    const spread = bestAsk - bestBid;
    $('spreadLine').textContent = 'spread ' + I.fmtPrice(spread) + ' (' + ((spread / bestBid) * 10000).toFixed(1) + ' bps) · mid ' + I.fmtPrice((bestBid + bestAsk) / 2);
  }
  const imb = I.bookImbalance(state.book, 10);
  $('bookMeter').style.width = Math.round(imb.ratio * 100) + '%';
  $('bookRatioLbl').textContent = 'Bid ' + Math.round(imb.ratio * 100) + '% · ' + I.fmtUsd(imb.bidUsd) + ' vs ' + I.fmtUsd(imb.askUsd);
  drawDepth();
}
function drawDepth() {
  const cv = $('depthCanvas'); if (!cv) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0f1524'; ctx.fillRect(0, 0, W, H);
  const bids = state.book.bids.map(l => [parseFloat(l[0]), parseFloat(l[1])]);
  const asks = state.book.asks.map(l => [parseFloat(l[0]), parseFloat(l[1])]);
  if (!bids.length || !asks.length) return;
  const cum = arr => { let s = 0; return arr.map(([p, q]) => { s += p * q; return [p, s]; }); };
  const cb = cum(bids), ca = cum(asks);
  const minP = Math.min(...bids.map(b => b[0])), maxP = Math.max(...asks.map(a => a[0]));
  const maxV = Math.max(cb.at(-1)[1], ca.at(-1)[1]) || 1;
  const x = p => ((p - minP) / ((maxP - minP) || 1)) * W;
  const y = v => H - (v / maxV) * (H - 8);
  ctx.fillStyle = 'rgba(22,199,132,.35)'; ctx.beginPath(); ctx.moveTo(x(cb[0][0]), H);
  cb.forEach(([p, v]) => ctx.lineTo(x(p), y(v)));
  ctx.lineTo(x(cb.at(-1)[0]), H); ctx.fill();
  ctx.fillStyle = 'rgba(234,57,67,.35)'; ctx.beginPath(); ctx.moveTo(x(ca[0][0]), H);
  ca.forEach(([p, v]) => ctx.lineTo(x(p), y(v)));
  ctx.lineTo(x(ca.at(-1)[0]), H); ctx.fill();
}

/* ---------------- liquidations ---------------- */
function connectLiqWs() {
  if (state.provider === 'bybit') {
    const topics = WHALE_SCAN_SYMBOLS.map(s => 'allLiquidation.' + s);
    const ws = connectBybitWs('liq', topics, msg => {
      (msg.data || []).forEach(o => {
        const price = parseFloat(o.p), qty = parseFloat(o.v);
        const ev = { t: o.T || Date.now(), symbol: o.s, side: o.S === 'Sell' ? 'LONG LIQ' : 'SHORT LIQ', price, qty, usd: price * qty };
        state.liquidations.unshift(ev);
        if (state.liquidations.length > 300) state.liquidations.pop();
        renderLiquidations();
        if (ev.usd >= 500000) toast('💥 Likuidasi besar ' + ev.symbol, ev.side + ' ' + I.fmtUsd(ev.usd) + ' @ ' + I.fmtPrice(price));
      });
    });
    // allLiquidation lives on the linear endpoint regardless of spot/futures view
    if (state.market !== 'futures') {
      try { ws.onclose = null; ws.close(); } catch (e) { /* ignore */ }
      const lws = new WebSocket(BYBIT.wsLinear);
      state.ws.liq = lws;
      lws.onopen = () => { lws.send(JSON.stringify({ op: 'subscribe', args: topics })); lws._ping = setInterval(() => { try { lws.send(JSON.stringify({ op: 'ping' })); } catch (e) { /* ignore */ } }, 20000); };
      lws.onmessage = ws.onmessage;
      lws.onclose = () => { clearInterval(lws._ping); setTimeout(connectLiqWs, 3000); };
    }
    return;
  }
  connectWs('liq', API.futures.ws + '!forceOrder@arr', d => {
    if (!d || d.e !== 'forceOrder' || !d.o) return;
    const o = d.o;
    const price = parseFloat(o.ap || o.p), qty = parseFloat(o.q);
    const ev = {
      t: o.T || Date.now(), symbol: o.s,
      side: o.S === 'SELL' ? 'LONG LIQ' : 'SHORT LIQ',
      price, qty, usd: price * qty
    };
    state.liquidations.unshift(ev);
    if (state.liquidations.length > 300) state.liquidations.pop();
    renderLiquidations();
    if (ev.usd >= 500000) toast('💥 Likuidasi besar ' + ev.symbol, ev.side + ' ' + I.fmtUsd(ev.usd) + ' @ ' + I.fmtPrice(price));
  });
}
function renderLiquidations() {
  const cutoff = Date.now() - 3600000;
  let longUsd = 0, shortUsd = 0, count = 0;
  state.liquidations.forEach(e => {
    if (e.t < cutoff) return;
    count++;
    if (e.side === 'LONG LIQ') longUsd += e.usd; else shortUsd += e.usd;
  });
  $('liqLong').textContent = I.fmtUsd(longUsd);
  $('liqShort').textContent = I.fmtUsd(shortUsd);
  $('liqCount').textContent = count;
  $('liqFeed').innerHTML = state.liquidations.slice(0, 30).map(e =>
    '<div class="feed-item ' + (e.side === 'LONG LIQ' ? 'sell' : 'buy') + '">' +
    '<b class="' + (e.side === 'LONG LIQ' ? 'down' : 'up') + '">' + e.side + ' ' + e.symbol + '</b> <span class="mono">' + I.fmtUsd(e.usd) + ' @ ' + I.fmtPrice(e.price) + '</span>' +
    '<div class="meta">' + timeWib(e.t) + ' WIB · qty ' + e.qty + '</div></div>'
  ).join('') || '<div class="muted" style="font-size:12px">' + (state.polling ? 'Mode REST polling: likuidasi realtime nonaktif (butuh WebSocket).' : 'Menunggu event likuidasi…') + '</div>';
}

/* ---------------- position sizer ---------------- */
function fillSizerDefaults() {
  if (state.lastPrice == null || !state.ind) return;
  const a = state.ind.atr;
  let atr = null;
  for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) { atr = a[i]; break; }
  if (!atr) return;
  const entry = state.lastPrice;
  const side = $('szSide').value;
  const dir = side === 'LONG' ? 1 : -1;
  $('szEntry').value = entry;
  $('szSl').value = +(entry - dir * 1.5 * atr).toFixed(8);
  $('szTp').value = +(entry + dir * 3 * atr).toFixed(8);
  runSizer();
}
function runSizer() {
  const equity = parseFloat($('szEquity').value);
  const riskPct = parseFloat($('szRisk').value);
  const entry = parseFloat($('szEntry').value);
  const sl = parseFloat($('szSl').value);
  const tp = parseFloat($('szTp').value);
  const feePct = parseFloat($('szFee').value);
  const leverage = parseFloat($('szLev').value);
  const side = $('szSide').value;
  const r = I.positionSize({ equity, riskPct, entry, sl, tp: isNaN(tp) ? null : tp, feePct, leverage, side });
  if (!r) { $('sizerOut').innerHTML = '<div class="gate fail">Isi entry &amp; SL yang valid (SL tidak boleh sama dengan entry).</div>'; return null; }
  const atrLast = state.ind ? (() => { const a = state.ind.atr; for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; })() : null;
  const gates = [];
  gates.push({ pass: leverage <= 20, text: 'R2 leverage ' + leverage + 'x ' + (leverage <= 20 ? '≤20x OK' : '>20x DITOLAK (maks 20x)') });
  gates.push({ pass: r.liqDist > r.stopDist + (atrLast || 0), text: 'R1 jarak likuidasi ' + I.fmtPrice(r.liqDist) + ' vs stop+1×ATR ' + I.fmtPrice(r.stopDist + (atrLast || 0)) + (r.liqDist > r.stopDist + (atrLast || 0) ? ' OK' : ' DITOLAK (likuidasi terlalu dekat)') });
  if (r.rrNet != null) gates.push({ pass: r.rrNet >= 1.5, text: 'R4 R:R net ' + r.rrNet.toFixed(2) + ' ' + (r.rrNet >= 1.5 ? '≥1,5 OK' : '<1,5 DITOLAK') });
  if (atrLast) gates.push({ pass: r.stopDist >= atrLast * 0.5, text: 'Stop ' + I.fmtPrice(r.stopDist) + ' vs ATR ' + I.fmtPrice(atrLast) + (r.stopDist >= atrLast * 0.5 ? ' OK' : ' terlalu rapat, rawan kesapu wick') });
  $('sizerOut').innerHTML =
    '<div class="kv"><span>Qty</span><b>' + r.qty.toFixed(6) + ' ' + baseOf(state.symbol) + '</b></div>' +
    '<div class="kv"><span>Notional</span><b>' + I.fmtUsd(r.notional) + '</b></div>' +
    '<div class="kv"><span>Margin (' + leverage + 'x)</span><b>' + I.fmtUsd(r.margin) + ' (' + r.marginPct.toFixed(2) + '% equity)</b></div>' +
    '<div class="kv"><span>Risiko</span><b>' + I.fmtUsd(r.riskUsd) + ' · stop ' + r.stopDistPct.toFixed(2) + '%</b></div>' +
    (r.rrGross != null ? '<div class="kv"><span>R:R gross / net fee</span><b>' + r.rrGross.toFixed(2) + ' / ' + r.rrNet.toFixed(2) + ' (fee ' + I.fmtUsd(r.feeUsd) + ')</b></div>' : '') +
    '<div class="kv"><span>Est. likuidasi (isolated)</span><b>' + I.fmtPrice(r.liqPrice) + ' · jarak ' + r.liqDistPct.toFixed(2) + '%</b></div>' +
    gates.map(g => '<div class="gate ' + (g.pass ? 'pass' : 'fail') + '">' + (g.pass ? '✓ ' : '✗ ') + esc(g.text) + '</div>').join('') +
    '<div class="legend">Estimasi likuidasi memakai MMR 0,5% — angka venue asli bisa beda. Stop resting di exchange tetap wajib (R3).</div>';
  return r;
}

/* ---------------- paper trading ---------------- */
function renderPaper() {
  const p = state.paper;
  $('paperEquity').textContent = 'Equity paper ' + I.fmtUsd(p.equity) + ' · ' + p.journal.length + ' trade tercatat';
  if (p.position) {
    const pos = p.position;
    const price = state.lastPrice;
    let pnl = null, rNow = null;
    if (price != null && pos.symbol === state.symbol) {
      const dir = pos.side === 'LONG' ? 1 : -1;
      pnl = dir * (price - pos.entry) * pos.qty;
      rNow = pnl / pos.riskUsd;
    }
    $('paperPos').innerHTML =
      '<div class="feed-item ' + (pos.side === 'LONG' ? 'buy' : 'sell') + '">' +
      '<b>' + pos.side + ' ' + pos.symbol + '</b> <span class="mono">@ ' + I.fmtPrice(pos.entry) + ' · qty ' + pos.qty.toFixed(6) + '</span>' +
      '<div class="meta">TP ' + I.fmtPrice(pos.tp) + ' · SL ' + I.fmtPrice(pos.sl) + ' · risiko ' + I.fmtUsd(pos.riskUsd) +
      (pnl != null ? ' · PnL berjalan <b class="' + (pnl >= 0 ? 'up' : 'down') + '">' + I.fmtUsd(pnl) + ' (' + (rNow >= 0 ? '+' : '') + rNow.toFixed(2) + 'R)</b>' : '') + '</div>' +
      '<div class="row" style="margin-top:6px"><button class="btn red" id="btnPaperClose">Tutup Manual</button></div></div>';
    const btn = $('btnPaperClose');
    if (btn) btn.addEventListener('click', () => closePaper(state.lastPrice, 'manual'));
  } else {
    $('paperPos').innerHTML = '<div class="muted" style="font-size:12px">Tidak ada posisi paper terbuka. Isi sizer lalu klik "Buka Paper Trade".</div>';
  }
  $('paperJournal').innerHTML = [...p.journal].reverse().slice(0, 20).map(j =>
    '<tr><td>' + timeWib(j.tExit) + '</td><td>' + j.symbol + '</td><td class="' + (j.side === 'LONG' ? 'up' : 'down') + '">' + j.side + '</td>' +
    '<td>' + I.fmtPrice(j.entry) + '</td><td>' + I.fmtPrice(j.exit) + '</td>' +
    '<td class="' + (j.r >= 0 ? 'up' : 'down') + '">' + (j.r >= 0 ? '+' : '') + j.r.toFixed(2) + 'R</td>' +
    '<td class="' + (j.pnl >= 0 ? 'up' : 'down') + '">' + I.fmtUsd(j.pnl) + '</td><td>' + esc(j.reason) + '</td></tr>'
  ).join('') || '<tr><td colspan="8" class="muted">Jurnal kosong.</td></tr>';
}
function openPaper() {
  if (state.paper.position) { toast('Paper', 'Masih ada posisi terbuka. Tutup dulu sebelum buka baru.'); return; }
  const r = runSizer();
  if (!r) return;
  const entry = parseFloat($('szEntry').value), sl = parseFloat($('szSl').value), tp = parseFloat($('szTp').value);
  if (isNaN(tp)) { toast('Paper', 'Isi TP dulu untuk paper trade.'); return; }
  state.paper.position = {
    symbol: state.symbol, market: state.market, side: $('szSide').value,
    entry, sl, tp, qty: r.qty, riskUsd: r.riskUsd, tOpen: Date.now(),
    mfe: 0, mae: 0
  };
  savePaper(); renderPaper();
  toast('📝 Paper ' + state.paper.position.side + ' ' + state.symbol, 'Entry ' + I.fmtPrice(entry) + ' · TP ' + I.fmtPrice(tp) + ' · SL ' + I.fmtPrice(sl));
}
function closePaper(exitPrice, reason) {
  const pos = state.paper.position;
  if (!pos || exitPrice == null) return;
  const dir = pos.side === 'LONG' ? 1 : -1;
  const pnl = dir * (exitPrice - pos.entry) * pos.qty;
  const r = pnl / pos.riskUsd;
  state.paper.equity += pnl;
  state.paper.journal.push({
    symbol: pos.symbol, side: pos.side, entry: pos.entry, exit: exitPrice,
    pnl, r, reason, tOpen: pos.tOpen, tExit: Date.now(), mfe: pos.mfe, mae: pos.mae
  });
  state.paper.position = null;
  savePaper(); renderPaper();
  toast((pnl >= 0 ? '✅' : '❌') + ' Paper exit ' + pos.symbol, reason + ' · ' + (r >= 0 ? '+' : '') + r.toFixed(2) + 'R · ' + I.fmtUsd(pnl) + ' · equity ' + I.fmtUsd(state.paper.equity));
}
function checkPaper() {
  const pos = state.paper.position;
  if (!pos || pos.symbol !== state.symbol || state.lastPrice == null) return;
  const dir = pos.side === 'LONG' ? 1 : -1;
  const rNow = dir * (state.lastPrice - pos.entry) * pos.qty / pos.riskUsd;
  pos.mfe = Math.max(pos.mfe || 0, rNow);
  pos.mae = Math.min(pos.mae || 0, rNow);
  if (pos.side === 'LONG') {
    if (state.lastPrice >= pos.tp) closePaper(pos.tp, 'TP kena');
    else if (state.lastPrice <= pos.sl) closePaper(pos.sl, 'SL kena');
  } else {
    if (state.lastPrice <= pos.tp) closePaper(pos.tp, 'TP kena');
    else if (state.lastPrice >= pos.sl) closePaper(pos.sl, 'SL kena');
  }
  if (state.paper.position) renderPaper();
}

/* ---------------- alerts ---------------- */
function renderAlerts() {
  $('alertList').innerHTML = state.alerts.map((a, i) =>
    '<div class="feed-item"><b>' + a.symbol + '</b> <span class="mono">' + (a.dir === 'above' ? '≥' : '≤') + ' ' + I.fmtPrice(a.price) + '</span>' +
    ' <button class="btn" data-del-alert="' + i + '" style="float:right;padding:2px 8px">Hapus</button></div>'
  ).join('') || '<div class="muted" style="font-size:12px">Belum ada alert.</div>';
  $$('#alertList [data-del-alert]').forEach(b => b.addEventListener('click', () => {
    state.alerts.splice(parseInt(b.getAttribute('data-del-alert'), 10), 1);
    saveAlerts(); renderAlerts();
  }));
}
function checkAlerts() {
  if (!state.alerts.length) return;
  let changed = false;
  state.alerts = state.alerts.filter(a => {
    const t = state.tickers.get(a.symbol);
    const price = a.symbol === state.symbol ? state.lastPrice : (t ? t.price : null);
    if (price == null) return true;
    const hit = a.dir === 'above' ? price >= a.price : price <= a.price;
    if (hit) {
      toast('🔔 Price alert ' + a.symbol, 'Harga ' + I.fmtPrice(price) + ' menembus ' + I.fmtPrice(a.price) + ' (' + a.dir + ')');
      changed = true;
      return false;
    }
    return true;
  });
  if (changed) { saveAlerts(); renderAlerts(); }
}
function addPriceAlert() {
  const raw = prompt('Alert ' + state.symbol + ' — harga target (harga live ' + I.fmtPrice(state.lastPrice) + '):');
  if (!raw) return;
  const price = parseFloat(raw.replace(',', '.'));
  if (!(price > 0)) { toast('Alert', 'Harga tidak valid.'); return; }
  const dir = state.lastPrice != null && price < state.lastPrice ? 'below' : 'above';
  state.alerts.push({ symbol: state.symbol, price, dir, t: Date.now() });
  saveAlerts(); renderAlerts();
  if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
  toast('Alert terpasang', state.symbol + ' ' + (dir === 'above' ? '≥' : '≤') + ' ' + I.fmtPrice(price));
}

/* ---------------- selection & market switching ---------------- */
async function selectSymbol(sym) {
  if (!state.tickers.has(sym)) return;
  state.symbol = sym;
  state.cvd = 0; state.cvdSeries = []; state.trades = []; state.walls.clear();
  state.lastPrice = state.tickers.get(sym).price;
  $('szEntry').value = state.lastPrice;
  renderWatchlist(); updatePairHeader(); renderTapeFeed(); drawCvd();
  await loadKlines();
  fillSizerDefaults();
  connectMainWs();
  loadFuturesMetrics(); loadCrossVenue();
  renderPaper();
}
function setMarket(market) {
  if (state.market === market) return;
  state.market = market;
  $('btnFutures').classList.toggle('active', market === 'futures');
  $('btnSpot').classList.toggle('active', market === 'spot');
  state.whaleEvents = []; state.sparklines.clear();
  renderWhaleFeed(); renderWhaleStats();
  loadTickers().then(() => {
    if (!state.tickers.has(state.symbol)) state.symbol = 'BTCUSDT';
    selectSymbol(state.symbol);
    connectWhaleWs();
  });
}

/* ---------------- wiring ---------------- */
function wireControls() {
  $('btnFutures').addEventListener('click', () => setMarket('futures'));
  $('btnSpot').addEventListener('click', () => setMarket('spot'));
  $('providerSelect').addEventListener('change', async e => {
    state.providerMode = e.target.value;
    const target = state.providerMode === 'auto' ? 'binance' : state.providerMode;
    if (target !== state.provider) await switchProvider(target, 'Dipilih manual');
    else { await loadTickers(); await selectSymbol(state.symbol); connectWhaleWs(); connectLiqWs(); loadFundingScanner(); }
  });
  $('search').addEventListener('input', e => { state.search = e.target.value.trim().toUpperCase(); renderWatchlist(); });
  $$('.sort-btn').forEach(b => b.addEventListener('click', () => {
    $$('.sort-btn').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    state.sort = b.getAttribute('data-sort');
    renderWatchlist();
  }));
  $$('.tf-btn').forEach(b => b.addEventListener('click', () => {
    $$('.tf-btn').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    state.tf = b.getAttribute('data-tf');
    loadKlines().then(connectMainWs);
  }));
  ['indEma', 'indVwap', 'indBb', 'indRsi', 'indMacd', 'indSupertrend', 'indIchimoku', 'indLevels', 'indAdx', 'indStoch', 'indObv'].forEach(id => $(id).addEventListener('change', renderIndicators));
  $('predHorizon').addEventListener('change', renderPrediction);
  $('predProjection').addEventListener('change', renderPrediction);
  $('whaleThreshold').addEventListener('change', e => { state.whaleThreshold = parseInt(e.target.value, 10); renderTapeFeed(); });
  $('soundToggle').addEventListener('change', e => {
    state.sound = e.target.value === 'on';
    if (state.sound && window.Notification && Notification.permission === 'default') Notification.requestPermission();
  });
  $('wallNotifyToggle').addEventListener('change', e => setWallNotify(e.target.checked));
  setWallNotify(state.wallNotify);
  $('btnCalc').addEventListener('click', runSizer);
  $('btnFillLive').addEventListener('click', () => { if (state.lastPrice != null) { $('szEntry').value = state.lastPrice; runSizer(); } });
  $('btnPaperOpen').addEventListener('click', openPaper);
  $('btnPaperReset').addEventListener('click', () => {
    if (confirm('Reset paper trading ke $1,000 dan kosongkan jurnal?')) {
      state.paper = { equity: 1000, position: null, journal: [] };
      savePaper(); renderPaper();
    }
  });
  $('btnPaperCsv').addEventListener('click', () => {
    const rows = [['waktu_exit_wib', 'symbol', 'side', 'entry', 'exit', 'R', 'pnl_usd', 'alasan', 'MFE_R', 'MAE_R']];
    state.paper.journal.forEach(j => rows.push([new Date(j.tExit).toISOString(), j.symbol, j.side, j.entry, j.exit, j.r.toFixed(3), j.pnl.toFixed(2), j.reason, (j.mfe || 0).toFixed(2), (j.mae || 0).toFixed(2)]));
    downloadCsv('paper-journal-sz.csv', rows);
  });
  $('btnWhaleCsv').addEventListener('click', () => {
    const rows = [['waktu_iso', 'symbol', 'market', 'side', 'tier', 'price', 'qty', 'usd']];
    state.whaleEvents.forEach(e => rows.push([new Date(e.t).toISOString(), e.symbol, e.market, e.side, e.tier, e.price, e.qty, e.usd.toFixed(2)]));
    downloadCsv('whale-log-sz.csv', rows);
  });
  $('btnWhaleClear').addEventListener('click', () => { state.whaleEvents = []; renderWhaleFeed(); renderWhaleStats(); });
  $('btnAlertPrice').addEventListener('click', addPriceAlert);
  $('btnCopySignal').addEventListener('click', () => {
    const s = state.verdict;
    const flow = whaleFlowWindow(15, state.symbol);
    const text =
      state.symbol + ' ' + state.market.toUpperCase() + ' ' + state.tf + ' · ' + timeWib(Date.now()) + ' WIB\n' +
      'Harga: ' + I.fmtPrice(state.lastPrice) + '\n' +
      'Verdict: ' + (s ? s.verdict : '-') + ' (skor ' + (s ? s.score : '-') + ')\n' +
      (s ? s.reasons.map(r => '- ' + r.text + ' (' + (r.points >= 0 ? '+' : '') + r.points + ')').join('\n') : '') + '\n' +
      'Whale flow 15m: buy ' + I.fmtUsd(flow.buy) + ' / sell ' + I.fmtUsd(flow.sell) + '\n' +
      'Trigger long (close >): ' + $('trigLong').textContent + ' · Trigger short (close <): ' + $('trigShort').textContent + '\n' +
      'Edukasi saja, bukan nasihat finansial. Konfirmasi candle tertutup wajib.';
    navigator.clipboard.writeText(text).then(() => toast('Signal disalin', 'Ringkasan ' + state.symbol + ' siap ditempel.'));
  });
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === '/') { e.preventDefault(); $('search').focus(); }
    else if (e.key === 'f' || e.key === 'F') setMarket(state.market === 'futures' ? 'spot' : 'futures');
    else if (/^[1-8]$/.test(e.key)) {
      const tf = TFS[parseInt(e.key, 10) - 1];
      const btn = document.querySelector('.tf-btn[data-tf="' + tf + '"]');
      if (btn) btn.click();
    }
  });
}

/* ---------------- init ---------------- */
async function detectProvider() {
  if (state.providerMode !== 'auto') { state.provider = state.providerMode; return; }
  const probe = await fetchJsonSafe(API.futures.rest + '/ticker/24hr?symbol=BTCUSDT', 6000);
  if (!probe) {
    state.provider = 'bybit';
    toast('Binance tidak terjangkau', 'Auto-fallback ke Bybit agar terminal tetap live. Ganti manual lewat menu provider di header.');
  }
}
async function init() {
  wireControls();
  initCharts();
  renderAlerts(); renderPaper(); renderWhaleFeed(); renderLiquidations(); drawCvd();
  await detectProvider();
  await loadTickers();
  await selectSymbol('BTCUSDT');
  connectWhaleWs();
  connectLiqWs();
  loadGlobal(); loadFundingScanner();
  runSizer();
  state.timers.push(setInterval(() => { loadFuturesMetrics(); loadCrossVenue(); }, 30000));
  state.timers.push(setInterval(() => { if (state.provider === 'bybit') loadTickersBybit(); }, 15000));
  state.timers.push(setInterval(wsWatchdog, 5000));
  state.timers.push(setInterval(() => { loadGlobal(); loadFundingScanner(); loadTickers(); }, 120000));
  state.timers.push(setInterval(() => { renderWhaleStats(); renderLiquidations(); }, 15000));
  toast('Terminal SZ live', 'Feed ' + state.provider.toUpperCase() + ' ' + state.market + ' terhubung. Whale detector aktif di ambang ' + I.fmtUsd(state.whaleThreshold) + '.');
}
document.addEventListener('DOMContentLoaded', init);
