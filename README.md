# fuck-your-chart

Three live BTC/USDT Futures charts in a single Docker container on `localhost:8000` (with static Binance fallback). Inspired by the layout of [OpenTerminal](https://github.com/ErTasselli/OpenTerminal) — stripped down to three charts, horizontal liquidity levels, footprint delta, and voice alerts.

| Layer | Stack |
|---|---|
| Backend | Node.js 22 + Express 4 |
| Frontend | Next.js 15 (static export) + React 19 + `lightweight-charts` v5 |
| Data | `fapi.binance.com` REST API (cached on Express server + polled every 2s) |

## Run

```bash
docker compose up --build
```

Open: <http://localhost:8000>

`GET /api/status` returns server health and loaded custom level count.

## Configuration (`chart.config.json`)

Default layout, timeframes, indicators, and level toggles are configured in [`chart.config.json`](./chart.config.json):

- **`symbol` / `timezone`**: default pair (`BTCUSDT`) and UTC offset (`8` = UTC+8).
- **`defaultLayout`**:
  - `twoPanelDefault`: start in 2-panel or 3-panel layout.
  - `focused`: start with the non-synced chart (`1h`) locked (`🔒`) to receive top-bar TF changes.
- **`levels`**: default states for `weekend`, `weekly` (PWHLM), `monday`, `pdhlm`, `25/75`, and `p4hl`.
- **`charts` (`chart1`, `chart2`, `chart3`)**: per-panel `position` (`left`/`right` or `top`/`bottom`), `synchro`, `interval`, `heikin`, `levels`, `delta`, `emas`, and `htfEmas` (`3m200`, `15m200`, `1h200`, `4h200`).

## Default Layout & Controls

- **Right (`chart1`, full height):** `5m` Raw candles with Footprint Delta, EMA `10 / 20 / 50 / 200`, HTF 200 EMA chips (`3m | 15m | 1h | 4h`), and active alerts list (bottom-left, above delta).
- **Top Left (`chart2`):** `1h` Heikin Ashi with clickable `🔓` / `🔒` focus toggle before `BTCUSDT`.
- **Bottom Left (`chart3`):** `15m` Heikin Ashi synced (`synchro: true`) with `5m`.

### Mouse & Header Interactions
- **Double-click blank space:**
  - **`5m` (`chart1`):** exits 2-layout back to 3-layout, or mirrors left/right columns when in 3-layout.
  - **`15m` (`synchro` HA):** expands to 2-layout (`15m + 5m`) or collapses back to 3-layout.
  - **`1h` (non-synced chart):** toggles **Heikin Ashi ↔ Raw** candlesticks in-place.
- **Double-click a level line:** copies its price to clipboard.
- **Right-click:**
  - Reset Price Scale (syncs siblings when in top-bar TF sync mode).
  - Set/Cancel **50 EMA** or **200 EMA** alert on any chart & timeframe.
  - Set/Cancel **Price Level** alert on `chart1` (zones or custom `Liquidity Pool` lines), plus Edit/Remove custom levels.
- **Crosshair hover:** all three charts share vertical time-aligned crosshair snapping (floored to the enclosing candle).

## How Live Updates & Persistence Work

- **REST Polling (no WebSocket):** Initial chart load fetches 1,000 Binance Futures klines (cached briefly on Express to keep TF switching instant), then polls every **2 seconds** aligned to even second marks (`:00, :02, :04, ...`) to update the live candle, EMAs, delta, and active alerts.
- **Levels & Auto-Refresh:**
  - `PDHLM` & `25%/75%`: previous closed 1D candle.
  - `PWHLM`: previous closed 1W candle (High, Low, Mid).
  - `Weekend` / `Monday`: Saturday–Sunday range / Monday range.
  - `P4HL`: previous closed 4H Mother Bar (walks backwards past inside bars starting from `[-2]`), automatically recalculated 5s after every 4H close (`xx:00:05` UTC).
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
