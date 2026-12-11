# Test Report — Crypto Terminal SZ

Tanggal uji terakhir: 2026-12-12 (WIB), lingkungan: VM Muse (Node v24.22.1).

## Lapis yang teruji

| Lapis | Cara | Hasil |
|---|---|---|
| Unit test indikator & logika | `node --test tests/indicators.test.mjs` | **26/26 PASS** — EMA, RSI, MACD, Bollinger, ATR, VWAP, CVD, klasifikasi whale, deteksi wall, imbalance, whale flow score, position sizer (termasuk R:R net & likuidasi), signal score bullish/bearish, Supertrend, Ichimoku, ADX, Stochastic, OBV, Pivot, Fibonacci, prediksi probabilistik, backtest arah, formatter |
| Syntax | `node --check assets/app.js assets/indicators.js` | PASS |
| Konsistensi DOM | script cek silang `id` di index.html vs `$('...')` di app.js | 124 id sederhana dipakai, semua ada (1 id dinamis `btnPaperClose` dibuat runtime) |
| Smoke test DOM (jsdom + mock fetch/WebSocket/chart) | muat index.html + indicators.js + app.js, jalankan init | **PASS** — watchlist ter-render, pair BTCUSDT, panel prediksi 3 skenario, toggle Wall default mati, toast wall 0 saat mati, 1 saat dinyalakan manual, terhapus saat dimatikan lagi, Wall Aktif tetap menampilkan ASK, 0 window error |
| Serve statis lokal | `python3 -m http.server` + curl | `/`, app.js, indicators.js, styles.css, manifest, vercel.json semua HTTP 200 |
| Endpoint publik dari VM | curl | `data-api.binance.vision` ticker/klines/depth/aggTrades **200**; Kraken 200; Coinbase 200; alternative.me 200; CDN Lightweight Charts 200 |

## Temuan lingkungan & mitigasi yang sudah diterapkan

- VM uji berada di jaringan yang kena **HTTP 451** untuk `api.binance.com`/`fapi.binance.com` dan blokir negara untuk Bybit, serta WebSocket Binance tidak terjangkau dari VM. Ini batas jaringan VM, bukan bukti kegagalan di jaringan pengguna (Indonesia).
- Mitigasi di kode: REST spot memakai mirror resmi `data-api.binance.vision`; provider **Auto** beralih ke Bybit bila Binance REST gagal; watchdog WebSocket beralih ke **REST polling** bila stream tidak memberi pesan 15 detik.

## Belum teruji (butuh jaringan pengguna / deploy)

- WebSocket Binance & Bybit live dari jaringan pengguna (stream kline/aggTrade/depth/forceOrder).
- Render chart Lightweight Charts asli di browser pengguna (CDN terverifikasi 200; fallback canvas tersedia bila CDN gagal).
- Deploy Vercel dari repo ini (konfigurasi statis `vercel.json`, tanpa build step).

Verifikasi lapis terakhir: deploy di Vercel lalu buka URL-nya — indikator lolos = status feed "live", chart bergerak, whale feed terisi.

## Verifikasi v1.0.4 — notifikasi Wall nonaktif default (2026-12-12)

Pengguna melaporkan popup "Wall ASK/BID muncul" bertumpuk dan mengganggu pada situs live. Pemeriksaan live menunjukkan situs masih menyajikan build lama (indikator hanya EMA/VWAP/Bollinger/RSI/MACD, tanpa panel prediksi/toggle Wall), sehingga perbaikan v1.0.1–v1.0.3 belum masuk ke deployment Vercel.

Perbaikan v1.0.4 di kode:
- Toggle **Notifikasi popup Wall** di panel Order Book, **tidak tercentang secara default** dan tersimpan di `localStorage` (`sz_wall_notify`).
- Fungsi `toast(..., 'wall')` mempunyai guard pusat: bila toggle mati, toast wall tidak dibuat dan tidak memicu suara/notifikasi browser.
- Saat toggle dimatikan, toast wall yang sedang tampil dibersihkan.
- Bila pengguna menyalakan toggle manual, alert wall hanya tampil untuk wall bertahan ≥3 detik dengan cooldown 60 detik per sisi/kejadian hilang.
- Daftar **Wall Aktif** dan penanda 🧱 di order book tetap tampil saat popup mati.

Bukti uji lokal: unit 26/26 PASS; syntax PASS; cek DOM 124/124 id sederhana ada; smoke jsdom PASS dengan assertion khusus toggle Wall. Lapis yang belum terbukti sampai pengguna redeploy: perilaku yang sama pada deployment Vercel live dan WebSocket dari jaringan pengguna.

## Verifikasi live v1.0.0 (2026-12-11 06:51 WIB, https://crypto-terminal-sz.vercel.app)

Browser live teramati: feed futures "live", 773 pair, chart candlestick + RSI/MACD ter-render, verdict SHORT BIAS −50, funding +0,0069%, OI $5,27B, order book + wall tampil, cross-venue selisih <2 bps. Temuan yang diperbaiki di v1.0.1:

- Payload `!miniTicker@arr` (array) terbuang oleh guard `!d.e` sehingga harga watchlist tidak ter-update dari stream — diperbaiki dengan menangani array lebih dulu.
- Toast wall spam (17 toast bertumpuk) karena level book berubah tiap 100 ms — kini toast hanya untuk wall bertahan ≥3 detik, maks 1 per sisi per 30 detik, dan tumpukan toast dibatasi 4.
- Mode SPOT terjebak "reconnecting": watchdog memakai timestamp pesan lama dari sesi futures — kini timestamp direset tiap koneksi baru, ambang watchdog 12 detik, dan polling juga terpicu bila stream aggTrade macet >20 detik (tape/CVD/whale tetap terisi via REST).
- Panel likuidasi kini menjelaskan status nonaktif saat mode REST polling.
