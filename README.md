# Crypto Terminal SZ

Terminal crypto realtime satu halaman: chart candlestick, daftar coin **spot & futures**, pendeteksi whale, order flow, likuidasi, scanner market, position sizer, dan paper trading — tanpa API key dan tanpa backend. Semua data dari API publik.

> Seluruh analisis bersifat edukasi, bukan nasihat finansial. Terminal ini tidak menempatkan order real.

## Fitur

### Chart & daftar coin
- Toggle **SPOT / FUTURES** (Binance), 150+ pair USDT dengan pencarian, sorting (volume, gainers, losers, volatilitas), favorit ★ tersimpan di browser.
- Chart candlestick realtime (Lightweight Charts) timeframe 1m–1w, volume, EMA 9/21/55/200, VWAP sesi, Bollinger Bands, Supertrend, Ichimoku, Pivot Points + Fibonacci, pane RSI, MACD, ADX, Stochastic, OBV — semua tersinkron.
- Ticker tape berjalan, heatmap top volume, statistik 24h (high/low/volume/range).

### 🐋 Whale detector
- **Large trades realtime** dari stream `aggTrade` untuk 10 pair teratas + pair terpilih, ambang bisa diatur $25K–$1M, tier LARGE / WHALE / MEGA WHALE.
- **Whale net flow 15 menit** (buy vs sell USD) + flow score -100..+100.
- **CVD (Cumulative Volume Delta)** pair terpilih dari taker buy/sell.
- **Order book walls**: level ≥6× median qty & ≥$250K ditandai 🧱 dan masuk daftar **Wall Aktif** (dengan umur wall; hilang <60 detik = dugaan spoof), depth chart + imbalance bid/ask. **Popup notifikasi Wall mati secara default** agar tidak mengganggu; bisa dinyalakan lewat toggle **Notifikasi popup Wall** di panel Order Book (anti-spam: wall harus bertahan ≥3 detik, cooldown 60 detik, pilihan tersimpan di browser).
- **Likuidasi realtime** semua pair futures (`!forceOrder@arr`): total long/short liquidated 1 jam + feed event.
- Alert toast + suara opsional + notifikasi browser untuk whale besar dan likuidasi ≥$500K. Whale log bisa di-download CSV.

### Membaca market
- **Verdict & confluence score** -100..+100: bias EMA 4h, RSI, MACD, whale flow, funding crowded, long/short ratio, OI vs harga, order book — lengkap dengan alasan per poin dan trigger long/short (konfirmasi candle tertutup).
- **Prediksi probabilistik**: skor confluence + Supertrend + ADX + Stochastic + OBV + CVD + Ichimoku diubah jadi probabilitas naik/turun untuk horizon 1j/4j/24j, 3 skenario dengan target & invalidasi (Pivot R1/S1), rentang gerak ATR×√horizon, garis proyeksi di chart, tingkat keyakinan, dan akurasi historis walk-forward model sederhana pada data pair/timeframe aktif. Model statistik edukasi — bukan jaminan arah.
- **Futures metrics**: funding rate + jadwal, mark/index, open interest & perubahan 1h, long/short ratio, top trader ratio, taker buy/sell.
- **Scanner**: top gainers/losers 24h, funding ekstrem, trending CoinGecko.
- **Cross-venue check**: harga Binance vs Kraken vs Coinbase (selisih bps) untuk memverifikasi wick/level ekstrem.
- Konteks global: BTC dominance, total market cap, Fear & Greed Index.

### Alat trading (edukasi)
- **Position sizer**: size dari risiko, R:R gross & net sesudah fee, margin, estimasi harga likuidasi isolated, gerbang R1 (jarak likuidasi > stop + 1×ATR), R2 (leverage ≤20x), R4 (R:R net ≥1,5), cek stop vs ATR.
- **Paper trading** $1.000: buka posisi dari sizer, TP/SL terpantau live, jurnal dengan R, PnL, MFE/MAE, export CSV. Tersimpan di `localStorage`.
- **Price alerts** per pair (tersimpan di browser), copy ringkasan signal satu klik.
- Shortcut keyboard: `/` cari coin, `F` spot/futures, `1–8` timeframe.

## Sumber data (publik, tanpa key)

| Data | Sumber |
|---|---|
| Klines, ticker 24h, depth, aggTrades | Binance Spot & USD-M Futures REST + WebSocket |
| Funding, OI, long/short, taker ratio | Binance Futures data API |
| Likuidasi | Binance Futures `!forceOrder@arr` |
| Fallback otomatis bila Binance terblokir (HTTP 451/geo-block) | Bybit v5 public REST + WebSocket (spot & linear): tickers, kline, orderbook.50, publicTrade, allLiquidation, funding/OI/account-ratio |
| Verifikasi harga | Kraken & Coinbase public ticker |
| Dominance, market cap, trending | CoinGecko |
| Fear & Greed | alternative.me |

Catatan: stream whale memantau 10 pair teratas + pair terpilih agar tetap ringan di browser. Wall order book bisa ditarik kapan saja (spoof) — terminal menandainya, keputusan tetap di tangan pengguna.

## Deploy ke Vercel

Situs ini statis murni (tanpa build step, tanpa env variable):

1. Buka [vercel.com/new](https://vercel.com/new) → **Import** repository `sangpenguasa/crypto-terminal`.
2. Framework Preset: **Other**. Build Command: kosongkan. Output Directory: kosongkan (root).
3. Klik **Deploy**. Selesai — setiap push ke branch `main` otomatis redeploy.

Atau sekali klik: `https://vercel.com/new/clone?repository-url=https://github.com/sangpenguasa/crypto-terminal`

## Jalankan lokal

```bash
npx serve .
# atau
python3 -m http.server 8000
```

Lalu buka `http://localhost:8000`. File tidak bisa dibuka langsung via `file://` karena WebSocket/fetch butuh origin http(s).

## Test

```bash
node --test tests/
```

Unit test mencakup indikator (EMA, RSI, MACD, Bollinger, ATR, VWAP), CVD, klasifikasi whale, deteksi wall, position sizer, dan signal score.

## Struktur

```
index.html                  halaman terminal
assets/styles.css           tema Midnight Gold
assets/indicators.js        fungsi murni: indikator, whale, sizer, skor (teruji unit test)
assets/app.js               logika terminal: feed, chart, panel, paper trading
assets/icon.svg             ikon / favicon
manifest.webmanifest        PWA manifest
vercel.json                 konfigurasi deploy Vercel
tests/indicators.test.mjs   unit test Node
```

## Changelog

- **v1.0.4** (2026-12-12): notifikasi popup Wall dibuat **nonaktif secara default** dan bisa diatur lewat toggle **Notifikasi popup Wall** di panel Order Book (tersimpan di `localStorage`). Saat mati, toast Wall BID/ASK tidak pernah muncul dan popup wall yang sedang tampil dibersihkan; wall tetap terlihat di order book + daftar Wall Aktif. Saat dinyalakan manual, alert wall memakai anti-spam persistensi ≥3 detik + cooldown 60 detik.
- **v1.0.3** (2026-12-11): indikator baru — Supertrend, Ichimoku, Pivot Points + Fibonacci, pane ADX/+DI/−DI, Stochastic, OBV; panel **Prediksi Probabilistik**: probabilitas naik/turun, 3 skenario (bullish/range/bearish) dengan target & invalidasi, rentang gerak ATR×√horizon (1j/4j/24j), garis proyeksi di chart, keyakinan model, dan akurasi historis walk-forward model sederhana di pair/timeframe aktif. Edukasi, bukan jaminan.
- **v1.0.2** (2026-12-11): toast wall BID/ASK dihapus total atas permintaan pengguna — wall kini hanya tampil sebagai penanda 🧱 di order book + daftar "Wall Aktif" sunyi di panel (dengan umur wall), tanpa popup.
- **v1.0.1** (2026-12-11): perbaikan hasil verifikasi live — stream miniTicker kini benar-benar memperbarui watchlist, toast wall anti-spam (persistensi ≥3 dtk + cooldown), watchdog WebSocket direset per koneksi dan memicu REST polling bila aggTrade macet, catatan likuidasi saat mode polling.
- **v1.0.0** (2026-12-11): rilis awal.

## Lisensi

MIT — bebas dipakai dan dimodifikasi. Data market milik penyedia masing-masing.
