import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const I = require('../assets/indicators.js');

test('ema seeds with SMA then smooths', () => {
  const out = I.ema([1, 2, 3, 4, 5], 3);
  assert.equal(out[0], null);
  assert.equal(out[2], 2);
  assert.equal(out[4], 4);
});

test('rsi bounds and direction', () => {
  const up = Array.from({ length: 40 }, (_, i) => 100 + i);
  const down = Array.from({ length: 40 }, (_, i) => 200 - i);
  const rUp = I.rsi(up, 14).at(-1);
  const rDown = I.rsi(down, 14).at(-1);
  assert.ok(rUp > 95, `rUp=${rUp}`);
  assert.ok(rDown < 5, `rDown=${rDown}`);
});

test('macd hist sign follows trend', () => {
  const up = Array.from({ length: 80 }, (_, i) => 100 + i * i * 0.05);
  const { hist } = I.macd(up);
  assert.ok(hist.at(-1) > 0);
});

test('bollinger upper > mid > lower', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i) * 5);
  const b = I.bollinger(closes, 20, 2);
  assert.ok(b.upper.at(-1) > b.mid.at(-1));
  assert.ok(b.mid.at(-1) > b.lower.at(-1));
});

test('atr positive on volatile candles', () => {
  const candles = Array.from({ length: 30 }, (_, i) => ({ t: i * 900, o: 100, h: 110, l: 90, c: 105, v: 10 }));
  const a = I.atr(candles, 14).at(-1);
  assert.ok(a > 0);
});

test('vwap resets daily and weights volume', () => {
  const day = 86400;
  const candles = [
    { t: 0, h: 12, l: 8, c: 10, v: 100 },
    { t: 3600, h: 22, l: 18, c: 20, v: 100 },
    { t: day, h: 32, l: 28, c: 30, v: 100 }
  ];
  const v = I.vwapSeries(candles);
  assert.equal(v[0], 10);
  assert.equal(v[1], 15);
  assert.equal(v[2], 30);
});

test('cvd taker buy positive, taker sell negative', () => {
  const trades = [
    { price: 100, qty: 2, isBuyerMaker: false },
    { price: 100, qty: 1, isBuyerMaker: true }
  ];
  const { cvd, series } = I.cvdFromTrades(trades);
  assert.equal(series[0], 200);
  assert.equal(cvd, 100);
});

test('whale classification tiers', () => {
  assert.equal(I.classifyWhale(50_000, 100_000).isWhale, false);
  assert.equal(I.classifyWhale(150_000, 100_000).tier, 'LARGE');
  assert.equal(I.classifyWhale(750_000, 100_000).tier, 'WHALE');
  assert.equal(I.classifyWhale(2_500_000, 100_000).tier, 'MEGA');
});

test('wall detection finds oversized level', () => {
  const book = {
    bids: [['100', '10'], ['99', '10'], ['98', '500']],
    asks: [['101', '10'], ['102', '10'], ['103', '10']]
  };
  const walls = I.detectWalls(book, { mult: 6, minUsd: 1000 });
  assert.equal(walls.length, 1);
  assert.equal(walls[0].side, 'BID');
  assert.equal(walls[0].price, 98);
});

test('book imbalance ratio', () => {
  const book = { bids: [['100', '3']], asks: [['101', '1']] };
  const imb = I.bookImbalance(book, 10);
  assert.ok(imb.ratio > 0.7);
});

test('whale flow score extremes', () => {
  assert.equal(I.whaleFlowScore(100, 0), 100);
  assert.equal(I.whaleFlowScore(0, 100), -100);
  assert.equal(I.whaleFlowScore(50, 50), 0);
});

test('position size math long', () => {
  const r = I.positionSize({ equity: 1000, riskPct: 0.5, entry: 100, sl: 95, tp: 115, feePct: 0.05, leverage: 10, side: 'LONG' });
  assert.equal(r.riskUsd, 5);
  assert.equal(r.qty, 1);
  assert.equal(r.notional, 100);
  assert.equal(r.margin, 10);
  assert.equal(r.rrGross, 3);
  assert.ok(r.rrNet < r.rrGross && r.rrNet > 2.8);
  assert.ok(r.liqPrice < 95, 'liq must be beyond stop at 10x here');
});

test('position size invalid stop returns null', () => {
  assert.equal(I.positionSize({ equity: 1000, riskPct: 1, entry: 100, sl: 100 }), null);
});

test('signal score bullish confluence', () => {
  const s = I.signalScore({
    priceVsEma21_4h: 1, ema21VsEma55_4h: 1, rsi: 60, macdHist: 5,
    whaleFlow: 60, fundingPct: 0.01, longShortRatio: 1.2,
    oiChangePct: 2, priceChangePct: 1.5, bookRatio: 0.65
  });
  assert.equal(s.verdict, 'LONG BIAS');
  assert.ok(s.score >= 25);
  assert.ok(s.reasons.length >= 5);
});

test('signal score bearish confluence', () => {
  const s = I.signalScore({
    priceVsEma21_4h: -1, ema21VsEma55_4h: -1, rsi: 40, macdHist: -5,
    whaleFlow: -60, fundingPct: 0.01, longShortRatio: 1.2,
    oiChangePct: 2, priceChangePct: -1.5, bookRatio: 0.35
  });
  assert.equal(s.verdict, 'SHORT BIAS');
});

test('formatters', () => {
  assert.equal(I.fmtUsd(1_500_000), '$1.50M');
  assert.equal(I.fmtUsd(-2500), '-$2.5K');
  assert.equal(I.fmtPct(1.234), '+1.23%');
  assert.equal(I.fmtPrice(67234.5), '67,234.50');
});
