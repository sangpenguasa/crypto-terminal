/* SZ Indicators — pure functions, shared by browser app and Node tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.SZInd = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  function ema(values, period) {
    const out = new Array(values.length).fill(null);
    if (!values.length || period < 1) return out;
    const k = 2 / (period + 1);
    let prev = null;
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (v == null || !isFinite(v)) continue;
      if (prev === null) {
        sum += v;
        if (i >= period - 1) { prev = sum / period; out[i] = prev; }
      } else {
        prev = v * k + prev * (1 - k);
        out[i] = prev;
      }
    }
    return out;
  }

  function sma(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

  function rsi(closes, period) {
    period = period || 14;
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= period; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    gain /= period; loss /= period;
    out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (let i = period + 1; i < closes.length; i++) {
      const d = closes[i] - closes[i - 1];
      gain = (gain * (period - 1) + Math.max(d, 0)) / period;
      loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }

  function macd(closes, fast, slow, signalPeriod) {
    fast = fast || 12; slow = slow || 26; signalPeriod = signalPeriod || 9;
    const ef = ema(closes, fast);
    const es = ema(closes, slow);
    const line = closes.map((_, i) => (ef[i] != null && es[i] != null) ? ef[i] - es[i] : null);
    const firstIdx = line.findIndex(v => v != null);
    const sig = new Array(closes.length).fill(null);
    const hist = new Array(closes.length).fill(null);
    if (firstIdx >= 0) {
      const sub = line.slice(firstIdx);
      const s = ema(sub, signalPeriod);
      for (let i = 0; i < s.length; i++) {
        sig[firstIdx + i] = s[i];
        if (s[i] != null && line[firstIdx + i] != null) hist[firstIdx + i] = line[firstIdx + i] - s[i];
      }
    }
    return { macd: line, signal: sig, hist };
  }

  function bollinger(closes, period, mult) {
    period = period || 20; mult = mult || 2;
    const mid = sma(closes, period);
    const upper = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
      let ss = 0;
      for (let j = i - period + 1; j <= i; j++) ss += (closes[j] - mid[i]) ** 2;
      const sd = Math.sqrt(ss / period);
      upper[i] = mid[i] + mult * sd;
      lower[i] = mid[i] - mult * sd;
    }
    return { mid, upper, lower };
  }

  function atr(candles, period) {
    period = period || 14;
    const out = new Array(candles.length).fill(null);
    if (candles.length < 2) return out;
    const trs = [null];
    for (let i = 1; i < candles.length; i++) {
      const c = candles[i], p = candles[i - 1];
      trs.push(Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c)));
    }
    let prev = null, sum = 0, count = 0;
    for (let i = 1; i < trs.length; i++) {
      if (prev === null) {
        sum += trs[i]; count++;
        if (count === period) { prev = sum / period; out[i] = prev; }
      } else {
        prev = (prev * (period - 1) + trs[i]) / period;
        out[i] = prev;
      }
    }
    return out;
  }

  /* Session VWAP, resets each UTC day. candles: {t(sec), h, l, c, v} */
  function vwapSeries(candles) {
    const out = new Array(candles.length).fill(null);
    let pv = 0, vol = 0, day = null;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const d = new Date(c.t * 1000).getUTCDate();
      if (day !== d) { day = d; pv = 0; vol = 0; }
      const tp = (c.h + c.l + c.c) / 3;
      pv += tp * (c.v || 0);
      vol += (c.v || 0);
      out[i] = vol > 0 ? pv / vol : null;
    }
    return out;
  }

  /* trades: {price, qty, isBuyerMaker} — taker buy adds, taker sell subtracts. */
  function tradeDeltaUsd(trade) {
    const usd = trade.price * trade.qty;
    return trade.isBuyerMaker ? -usd : usd;
  }

  function cvdFromTrades(trades) {
    let cvd = 0;
    const series = trades.map(t => { cvd += tradeDeltaUsd(t); return cvd; });
    return { cvd, series };
  }

  function classifyWhale(usd, threshold) {
    const t = threshold || 100000;
    if (usd >= 1000000) return { isWhale: true, tier: 'MEGA', label: 'MEGA WHALE' };
    if (usd >= 500000) return { isWhale: true, tier: 'WHALE', label: 'WHALE' };
    if (usd >= t) return { isWhale: true, tier: 'LARGE', label: 'LARGE' };
    return { isWhale: false, tier: 'NORMAL', label: 'NORMAL' };
  }

  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /* book: {bids:[[price,qty],...], asks:[[price,qty],...]} */
  function detectWalls(book, opts) {
    opts = opts || {};
    const mult = opts.mult || 6;
    const minUsd = opts.minUsd || 250000;
    function scan(levels, side) {
      const qtys = levels.map(l => parseFloat(l[1]));
      const med = median(qtys) || 0;
      const walls = [];
      levels.forEach((l, idx) => {
        const price = parseFloat(l[0]), qty = parseFloat(l[1]);
        const usd = price * qty;
        if (med > 0 && qty >= med * mult && usd >= minUsd) {
          walls.push({ side, price, qty, usd, ratio: qty / med, level: idx });
        }
      });
      return walls;
    }
    return [...scan(book.bids || [], 'BID'), ...scan(book.asks || [], 'ASK')]
      .sort((a, b) => b.usd - a.usd);
  }

  function bookImbalance(book, depth) {
    depth = depth || 10;
    const sumUsd = levels => (levels || []).slice(0, depth)
      .reduce((s, l) => s + parseFloat(l[0]) * parseFloat(l[1]), 0);
    const bid = sumUsd(book.bids), ask = sumUsd(book.asks);
    const total = bid + ask;
    return { bidUsd: bid, askUsd: ask, ratio: total > 0 ? bid / total : 0.5 };
  }

  /* Whale flow score -100..100 from buy/sell USD windows. */
  function whaleFlowScore(buyUsd, sellUsd) {
    const total = buyUsd + sellUsd;
    if (total <= 0) return 0;
    return Math.round(((buyUsd - sellUsd) / total) * 100);
  }

  function positionSize(input) {
    const { equity, riskPct, entry, sl, tp, feePct, leverage, side } = input;
    const lev = leverage || 10;
    const fee = (feePct == null ? 0.05 : feePct) / 100;
    const riskUsd = equity * (riskPct / 100);
    const stopDist = Math.abs(entry - sl);
    if (!(stopDist > 0) || !(entry > 0)) return null;
    const qty = riskUsd / stopDist;
    const notional = qty * entry;
    const margin = notional / lev;
    const rewardDist = tp != null ? Math.abs(tp - entry) : null;
    const rrGross = rewardDist != null ? rewardDist / stopDist : null;
    const feeUsd = notional * fee * 2;
    const rrNet = rewardDist != null ? (qty * rewardDist - feeUsd) / (riskUsd + feeUsd) : null;
    const mmr = 0.005;
    const liqPrice = side === 'SHORT'
      ? entry * (1 + 1 / lev - mmr)
      : entry * (1 - 1 / lev + mmr);
    const liqDist = Math.abs(entry - liqPrice);
    return {
      riskUsd, qty, notional, margin, stopDist, rewardDist,
      rrGross, rrNet, feeUsd, liqPrice, liqDist,
      liqDistPct: (liqDist / entry) * 100,
      stopDistPct: (stopDist / entry) * 100,
      marginPct: (margin / equity) * 100
    };
  }

  /* Composite bias score. Inputs are plain numbers/booleans from the app. */
  function signalScore(inp) {
    let score = 0;
    const reasons = [];
    function add(points, text) { score += points; reasons.push({ points, text }); }
    if (inp.priceVsEma21_4h != null) {
      if (inp.priceVsEma21_4h > 0) add(18, 'Harga di atas EMA21 4h (bias naik)');
      else add(-18, 'Harga di bawah EMA21 4h (bias turun)');
    }
    if (inp.ema21VsEma55_4h != null) {
      if (inp.ema21VsEma55_4h > 0) add(12, 'EMA21 > EMA55 4h (tren naik)');
      else add(-12, 'EMA21 < EMA55 4h (tren turun)');
    }
    if (inp.rsi != null) {
      if (inp.rsi >= 70) add(-8, 'RSI ' + inp.rsi.toFixed(0) + ' overbought, rawan koreksi');
      else if (inp.rsi <= 30) add(8, 'RSI ' + inp.rsi.toFixed(0) + ' oversold, rawan pantulan');
      else if (inp.rsi > 55) add(6, 'RSI ' + inp.rsi.toFixed(0) + ' momentum naik');
      else if (inp.rsi < 45) add(-6, 'RSI ' + inp.rsi.toFixed(0) + ' momentum turun');
    }
    if (inp.macdHist != null) {
      if (inp.macdHist > 0) add(8, 'MACD histogram positif');
      else add(-8, 'MACD histogram negatif');
    }
    if (inp.whaleFlow != null) {
      const w = Math.round(inp.whaleFlow * 0.25);
      if (w !== 0) add(w, 'Whale flow ' + (inp.whaleFlow >= 0 ? '+' : '') + inp.whaleFlow + ' (net ' + (inp.whaleFlow >= 0 ? 'beli' : 'jual') + ' whale)');
    }
    if (inp.fundingPct != null) {
      if (inp.fundingPct >= 0.05) add(-10, 'Funding +' + inp.fundingPct.toFixed(3) + '% long crowded, rawan long squeeze');
      else if (inp.fundingPct <= -0.02) add(10, 'Funding ' + inp.fundingPct.toFixed(3) + '% short crowded, rawan short squeeze');
      else add(0, 'Funding netral ' + inp.fundingPct.toFixed(3) + '%');
    }
    if (inp.longShortRatio != null) {
      if (inp.longShortRatio >= 2) add(-6, 'Long/Short ratio ' + inp.longShortRatio.toFixed(2) + ' long terlalu ramai');
      else if (inp.longShortRatio <= 0.7) add(6, 'Long/Short ratio ' + inp.longShortRatio.toFixed(2) + ' short terlalu ramai');
    }
    if (inp.oiChangePct != null && inp.priceChangePct != null) {
      if (inp.oiChangePct > 1 && inp.priceChangePct > 0) add(6, 'OI naik + harga naik (tren didukung posisi baru)');
      else if (inp.oiChangePct > 1 && inp.priceChangePct < 0) add(-6, 'OI naik + harga turun (short baru masuk)');
      else if (inp.oiChangePct < -1) add(0, 'OI turun (posisi ditutup, gerakan melemah)');
    }
    if (inp.bookRatio != null) {
      if (inp.bookRatio >= 0.6) add(5, 'Order book bid dominan ' + Math.round(inp.bookRatio * 100) + '%');
      else if (inp.bookRatio <= 0.4) add(-5, 'Order book ask dominan ' + Math.round((1 - inp.bookRatio) * 100) + '%');
    }
    score = Math.max(-100, Math.min(100, score));
    const verdict = score >= 25 ? 'LONG BIAS' : score <= -25 ? 'SHORT BIAS' : 'NETRAL / WAIT';
    return { score, verdict, reasons };
  }

  function fmtPrice(p) {
    if (p == null || !isFinite(p)) return '-';
    const a = Math.abs(p);
    if (a >= 1000) return p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (a >= 1) return p.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0');
    if (a >= 0.01) return p.toFixed(5);
    return p.toPrecision(4);
  }

  function fmtUsd(v) {
    if (v == null || !isFinite(v)) return '-';
    const a = Math.abs(v);
    const sign = v < 0 ? '-' : '';
    if (a >= 1e9) return sign + '$' + (a / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(2) + 'M';
    if (a >= 1e3) return sign + '$' + (a / 1e3).toFixed(1) + 'K';
    return sign + '$' + a.toFixed(2);
  }

  function fmtPct(v, digits) {
    if (v == null || !isFinite(v)) return '-';
    const d = digits == null ? 2 : digits;
    return (v >= 0 ? '+' : '') + v.toFixed(d) + '%';
  }

  /* Supertrend (ATR bands). Returns line + direction (+1 up / -1 down). */
  function supertrend(candles, period, mult) {
    period = period || 10; mult = mult || 3;
    const a = atr(candles, period);
    const line = new Array(candles.length).fill(null);
    const dir = new Array(candles.length).fill(null);
    let upper = null, lower = null, trend = 1;
    for (let i = 0; i < candles.length; i++) {
      if (a[i] == null) continue;
      const c = candles[i];
      const mid = (c.h + c.l) / 2;
      const basicUpper = mid + mult * a[i];
      const basicLower = mid - mult * a[i];
      if (upper === null) { upper = basicUpper; lower = basicLower; }
      else {
        upper = (basicUpper < upper || candles[i - 1].c > upper) ? basicUpper : upper;
        lower = (basicLower > lower || candles[i - 1].c < lower) ? basicLower : lower;
      }
      if (trend === 1 && c.c < lower) trend = -1;
      else if (trend === -1 && c.c > upper) trend = 1;
      dir[i] = trend;
      line[i] = trend === 1 ? lower : upper;
    }
    return { line, dir };
  }

  /* Ichimoku components (unshifted; caller shifts spans +26 for display). */
  function ichimoku(candles) {
    const n = candles.length;
    const mid = (i, len) => {
      if (i < len - 1) return null;
      let hi = -Infinity, lo = Infinity;
      for (let j = i - len + 1; j <= i; j++) { hi = Math.max(hi, candles[j].h); lo = Math.min(lo, candles[j].l); }
      return (hi + lo) / 2;
    };
    const tenkan = [], kijun = [], spanA = [], spanB = [], chikou = [];
    for (let i = 0; i < n; i++) {
      tenkan.push(mid(i, 9));
      kijun.push(mid(i, 26));
      spanA.push(tenkan[i] != null && kijun[i] != null ? (tenkan[i] + kijun[i]) / 2 : null);
      spanB.push(mid(i, 52));
      chikou.push(candles[i].c);
    }
    return { tenkan, kijun, spanA, spanB, chikou };
  }

  /* Wilder ADX with +DI / -DI. */
  function adx(candles, period) {
    period = period || 14;
    const n = candles.length;
    const adxOut = new Array(n).fill(null);
    const plusOut = new Array(n).fill(null);
    const minusOut = new Array(n).fill(null);
    if (n < period * 2) return { adx: adxOut, plusDI: plusOut, minusDI: minusOut };
    let trSum = 0, plusSum = 0, minusSum = 0, dxSum = 0, dxCount = 0, adxVal = null;
    for (let i = 1; i < n; i++) {
      const c = candles[i], p = candles[i - 1];
      const up = c.h - p.h, down = p.l - c.l;
      const plusDM = (up > down && up > 0) ? up : 0;
      const minusDM = (down > up && down > 0) ? down : 0;
      const tr = Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c));
      if (i <= period) { trSum += tr; plusSum += plusDM; minusSum += minusDM; }
      else {
        trSum = trSum - trSum / period + tr;
        plusSum = plusSum - plusSum / period + plusDM;
        minusSum = minusSum - minusSum / period + minusDM;
      }
      if (i >= period && trSum > 0) {
        const plusDI = (plusSum / trSum) * 100;
        const minusDI = (minusSum / trSum) * 100;
        plusOut[i] = plusDI; minusOut[i] = minusDI;
        const dx = (plusDI + minusDI) > 0 ? (Math.abs(plusDI - minusDI) / (plusDI + minusDI)) * 100 : 0;
        if (adxVal === null) {
          dxSum += dx; dxCount++;
          if (dxCount === period) { adxVal = dxSum / period; adxOut[i] = adxVal; }
        } else {
          adxVal = (adxVal * (period - 1) + dx) / period;
          adxOut[i] = adxVal;
        }
      }
    }
    return { adx: adxOut, plusDI: plusOut, minusDI: minusOut };
  }

  function stochastic(candles, kPeriod, dPeriod) {
    kPeriod = kPeriod || 14; dPeriod = dPeriod || 3;
    const k = new Array(candles.length).fill(null);
    for (let i = kPeriod - 1; i < candles.length; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i - kPeriod + 1; j <= i; j++) { hi = Math.max(hi, candles[j].h); lo = Math.min(lo, candles[j].l); }
      k[i] = hi > lo ? ((candles[i].c - lo) / (hi - lo)) * 100 : 50;
    }
    const d = sma(k.map(v => v == null ? 0 : v), dPeriod).map((v, i) => (i >= kPeriod + dPeriod - 2 ? v : null));
    return { k, d };
  }

  function obv(candles) {
    const out = new Array(candles.length).fill(null);
    let v = 0;
    for (let i = 0; i < candles.length; i++) {
      if (i > 0) {
        if (candles[i].c > candles[i - 1].c) v += candles[i].v || 0;
        else if (candles[i].c < candles[i - 1].c) v -= candles[i].v || 0;
      }
      out[i] = v;
    }
    return out;
  }

  function pivots(prev) {
    const p = (prev.h + prev.l + prev.c) / 3;
    const range = prev.h - prev.l;
    return {
      p,
      r1: 2 * p - prev.l, s1: 2 * p - prev.h,
      r2: p + range, s2: p - range,
      r3: prev.h + 2 * (p - prev.l), s3: prev.l - 2 * (prev.h - p)
    };
  }

  function fibLevels(swingHigh, swingLow) {
    const range = swingHigh - swingLow;
    const retr = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map(r => ({ level: r, price: swingHigh - range * r, kind: 'retracement' }));
    const ext = [1.272, 1.618].map(r => ({ level: r, price: swingLow + range * r, kind: 'extension-up' }));
    const extDn = [1.272, 1.618].map(r => ({ level: r, price: swingHigh - range * r, kind: 'extension-down' }));
    return [...retr, ...ext, ...extDn];
  }

  function sigmoid(x) { return 1 / (1 + Math.exp(-x)); }

  /* Probabilistic forecast. Education model: confluence score -> probability,
     ATR-scaled expected range, three scenarios that sum to 100%. */
  function predictMarket(inp) {
    const factors = [];
    let score = 0;
    function add(points, text) { score += points; factors.push({ points, text }); }
    if (inp.signalScore != null) add(Math.round(inp.signalScore * 0.55), 'Confluence verdict ' + (inp.signalScore >= 0 ? '+' : '') + inp.signalScore);
    if (inp.supertrendDir != null) add(inp.supertrendDir > 0 ? 12 : -12, 'Supertrend ' + (inp.supertrendDir > 0 ? 'naik (harga di atas band)' : 'turun (harga di bawah band)'));
    if (inp.adx != null) {
      if (inp.adx >= 25) add(inp.plusDI > inp.minusDI ? 8 : -8, 'ADX ' + inp.adx.toFixed(0) + ' tren kuat ' + (inp.plusDI > inp.minusDI ? 'naik' : 'turun'));
      else add(0, 'ADX ' + inp.adx.toFixed(0) + ' tren lemah/range');
    }
    if (inp.stochK != null) {
      if (inp.stochK >= 80) add(-6, 'Stochastic ' + inp.stochK.toFixed(0) + ' overbought');
      else if (inp.stochK <= 20) add(6, 'Stochastic ' + inp.stochK.toFixed(0) + ' oversold');
    }
    if (inp.obvSlope != null) add(inp.obvSlope > 0 ? 6 : inp.obvSlope < 0 ? -6 : 0, 'OBV ' + (inp.obvSlope > 0 ? 'naik (akumulasi volume)' : inp.obvSlope < 0 ? 'turun (distribusi volume)' : 'datar'));
    if (inp.cvdSlope != null) add(inp.cvdSlope > 0 ? 6 : inp.cvdSlope < 0 ? -6 : 0, 'CVD ' + (inp.cvdSlope > 0 ? 'naik (taker buy dominan)' : inp.cvdSlope < 0 ? 'turun (taker sell dominan)' : 'datar'));
    if (inp.ichimokuAboveCloud != null) add(inp.ichimokuAboveCloud ? 8 : -8, 'Harga ' + (inp.ichimokuAboveCloud ? 'di atas' : 'di bawah') + ' awan Ichimoku');
    score = Math.max(-100, Math.min(100, score));
    const probUp = Math.round(sigmoid(score / 38) * 100);
    const probDown = 100 - probUp;
    const horizon = inp.horizonCandles || 16;
    const atrVal = inp.atr || 0;
    const price = inp.price || 0;
    const rangeMove = atrVal * Math.sqrt(horizon);
    const drift = (probUp - 50) / 50 * rangeMove * 0.6;
    const expected = {
      mid: price + drift,
      high: price + drift + rangeMove,
      low: price + drift - rangeMove,
      movePct: price > 0 ? (rangeMove / price) * 100 : 0
    };
    const bullProb = Math.round(probUp * 0.72);
    const bearProb = Math.round(probDown * 0.72);
    const rangeProb = Math.max(0, 100 - bullProb - bearProb);
    const scenarios = [
      { name: 'Bullish continuation', prob: bullProb, target: inp.resistance != null ? inp.resistance : expected.high, invalidation: inp.support != null ? inp.support : expected.low },
      { name: 'Range / sideways', prob: rangeProb, target: price, invalidation: null },
      { name: 'Bearish continuation', prob: bearProb, target: inp.support != null ? inp.support : expected.low, invalidation: inp.resistance != null ? inp.resistance : expected.high }
    ];
    const agreement = factors.filter(f => f.points !== 0 && Math.sign(f.points) === Math.sign(score || 1)).length;
    const confidence = (Math.abs(score) >= 45 && agreement >= 4) ? 'TINGGI' : (Math.abs(score) >= 22 && agreement >= 3) ? 'SEDANG' : 'RENDAH';
    return { score, probUp, probDown, expected, scenarios, confidence, factors, horizonCandles: horizon };
  }

  /* Walk-forward direction backtest of a simplified score (EMA21/55 + RSI + MACD). */
  function backtestDirection(candles, horizon) {
    horizon = horizon || 4;
    const closes = candles.map(c => c.c);
    const e21 = ema(closes, 21), e55 = ema(closes, 55);
    const r = rsi(closes, 14);
    const m = macd(closes);
    let samples = 0, hits = 0, retSum = 0;
    for (let i = 60; i < candles.length - horizon; i++) {
      if (e21[i] == null || e55[i] == null || r[i] == null || m.hist[i] == null) continue;
      let s = 0;
      s += closes[i] > e21[i] ? 18 : -18;
      s += e21[i] > e55[i] ? 12 : -12;
      s += r[i] > 55 ? 6 : r[i] < 45 ? -6 : 0;
      s += m.hist[i] > 0 ? 8 : -8;
      const predictUp = s > 0;
      const actualUp = closes[i + horizon] > closes[i];
      samples++;
      if (predictUp === actualUp) hits++;
      retSum += (predictUp ? 1 : -1) * ((closes[i + horizon] - closes[i]) / closes[i]) * 100;
    }
    return {
      samples,
      hitRate: samples ? (hits / samples) * 100 : null,
      avgReturnPct: samples ? retSum / samples : null,
      horizon
    };
  }

  return {
    ema, sma, rsi, macd, bollinger, atr, vwapSeries,
    tradeDeltaUsd, cvdFromTrades, classifyWhale, median,
    detectWalls, bookImbalance, whaleFlowScore,
    positionSize, signalScore, fmtPrice, fmtUsd, fmtPct,
    supertrend, ichimoku, adx, stochastic, obv, pivots, fibLevels,
    predictMarket, backtestDirection
  };
});
