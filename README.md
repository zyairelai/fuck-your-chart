# fuck-your-chart

Three live BTC/USDT Futures charts in a single Docker container on `localhost:8000` (with static GitHub Pages fallback). Inspired by the layout of [OpenTerminal](https://github.com/ErTasselli/OpenTerminal) — stripped down to three synchronized charts, horizontal liquidity levels, 4H session highs/lows, and voice alerts.

| Layer | Stack |
|---|---|
| Backend | Node.js 22 + Express 4 |
| Frontend | Next.js 15 (static export) + React 19 + `lightweight-charts` v5 |
| Data | `fapi.binance.com` REST API (cached on Express server + polled every 1s, no WebSocket) |

## Run

```bash
docker compose up --build
```

Open: <http://localhost:8000>

`GET /api/status` returns server health and loaded custom level count.

## Configuration (`chart.config.json`)

Default layout, timeframes, indicators, and level toggles are configured in [`chart.config.json`](./chart.config.json):

- **`symbol` / `timezone`**: default pair (`BTCUSDT`) and UTC offset (`8` = UTC+8, adjustable via the bottom-right TZ selector).
- **`defaultLayout`**:
  - `twoPanelDefault`: start in 2-panel or 3-panel layout.
  - `focused`: start with the non-synced chart (`3m`) locked (`🔒`) to receive top-bar timeframe changes.
- **`levels`**: default states for `weekend`, `weekly` (PWHLM), `monday`, `pdhlm`, and `25/75`.
- **`charts` (`chart1`, `chart2`, `chart3`)**: per-panel `position` (`left`/`right` or `top`/`bottom`), `synchro`, `interval`, `heikin`, `levels`, `delta`, `emas` (`10`, `20`, `50`, `200`), and `htfEmas` (`15m200`, `1h200`, `4h200`).

## Layout & Controls

- **Main (`chart1`, full height):** `5m` Raw candles with EMA `10 / 20 / 50 / 200`, HTF 200 EMA chips (`15m | 1h | 4h`), active alerts list (bottom-left), `[]` 1-layout expand button, and `⇄` left/right layout swap button.
- **Non-synced (`chart2`):** `3m` Heikin Ashi with clickable `🔓` / `🔒` focus lock before `BTCUSDT`, `Level` toggle, and `[]` 1-layout expand button.
- **Synced HA (`chart3`):** `15m` Heikin Ashi (`synchro: true`), `Level` toggle, and `[]` 2-layout extend button (`15m + 5m`).

### Top Bar Controls
- **Bell (`🔔`):** Toggles 5-minute candle close chime alert.
- **Camera:** Takes a full-page chart screenshot (excluding the top bar) and downloads a PNG.
- **UTC+0 Calendar (`< YYYY-MM-DD >`):** Reference date for horizontal levels (resets at `00:00 UTC` = `08:00 AM UTC+8`).
- **Timeframes (`1m`–`1D`):**
  - When `3m` is **locked (`🔒`)** in 3-layout: switches `3m` alone and auto-turns `Level` off (restoring its prior `Level` state when deselected).
  - When `3m` is **unlocked (`🔓`)** or in **2-layout**: syncs `5m` and `15m` together (timeframes + pan/zoom).
  - In **1-layout**: switches that maximized chart's timeframe directly.
- **Level Toggles:** `Weekend`, `PWHLM`, `Monday`, `PDHLM`, `25%/75%`, plus 4H Session High/Low toggles (`04-08`, `08-12`, `12-16`, `16-20` in UTC+8, adjusting dynamically with the TZ selector).
- **Custom Levels (`Pool` + Red/Yellow/Green dots):** Color selector for drawing custom horizontal `Liquidity Pool` price lines on the chart (not trading signals).

### Mouse, Header & Keyboard Interactions
- **Double-click blank space:** Toggles **Heikin Ashi ↔ Raw** on any chart (works in 3-layout, 2-layout, and 1-layout modes). Changing timeframe, expanding/exiting layout (`[]`), or locking/unlocking `3m` resets all charts back to their `chart.config.json` candle defaults.
- **Double-click a horizontal level line (≤ 12px):** Copies the rounded price to clipboard.
- **`[]` header button:** Expands/exits 1-layout full screen on `5m` / `3m`, or 2-layout (`15m + 5m`) on `15m`.
- **`⇄` header button (`5m` only):** Swaps left/right panel sides.
- **Right-click menu:**
  - `Reset Price Scale` (`Alt + R`) — resets the active/hovered chart's price scale (and synced siblings when synchronized).
  - `Reset All Scale` (`Alt + A`) — resets all 3 charts' price scales.
  - `Inverse All Chart` (`Alt + I`) — inverts all 3 charts.
  - Proximity items: right-clicking near a `50` or `200` EMA shows **Set/Cancel EMA Alert**; right-clicking near a level line on `5m` shows **Set/Cancel Price Alert**; right-clicking near a custom level line shows inline **Edit Price** (`Enter`/`Escape`) and **Delete**.
- **Crosshair hover:** All visible charts share vertical time-aligned crosshair snapping.

## How Live Updates & Persistence Work

- **REST Polling (no WebSocket):** Initial chart load fetches 1,000 Binance Futures klines (cached briefly on Express to keep TF switching instant), then polls every **1 second** (no WebSocket) to update the live candle, EMAs, and active alerts. Alerts trigger whenever the live raw candle or the just-closed previous raw candle's High–Low range swallows the target EMA or level.
- **Levels & Auto-Refresh:**
  - `PDHLM` & `25%/75%`: previous closed 1D candle.
  - `PWHLM`: previous closed 1W candle (High, Low, Mid).
  - `Weekend` / `Monday`: Saturday–Sunday range / Monday range.
  - `4H Sessions`: Sydney, Asia, Frankfurt, and London 4H session High/Low ranges, automatically refreshed 5s after each 4H close (`xx:00:05` UTC).
- **Cross-browser state & UTC 00:00 reset:** Line toggles (`settings.json`) and custom levels (`custom-levels.json`) persist across browsers/tabs on the server and automatically reset every day at **UTC 00:00**.
- **Voice Alerts:** Triggered alerts play a female TTS announcement (*"5 minute touching 50 E. M. A."*, *"Price touching Previous 4H Low"*, etc.) and auto-remove once fired.

## Project Layout

```text
.
├── chart.config.json       # Default layout, timeframes, EMAs, and level toggles
├── docker-compose.yml      # Single-container deployment on 127.0.0.1:8000
├── server/
│   └── src/
│       ├── binance.ts      # Binance Futures REST klines client
│       └── index.ts        # Express server, klines/zones cache, state persistence, static serve
└── web/
    ├── app/page.tsx        # 3-panel grid, layout/focus state, alert manager
    ├── components/         # Chart.tsx & TopBar.tsx
    └── lib/                # historyStore, zones, alertStore, audioAlert
```
