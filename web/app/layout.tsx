import "./globals.css";

export const metadata = {
  title: "BTC fuck-your-chart",
  description:
    "Three-panel live BTCUSDT Binance Futures charting workspace (5m Raw, 3m Heikin Ashi, 15m Heikin Ashi) with horizontal liquidity levels, 4H session highs/lows, custom yellow liquidity pool lines, closed-candle signal alerts (⚡/🚀/🩸), Alt+F historical playback mode, TTS alerts, and keyboard shortcuts (Alt+R, Alt+A, Alt+I, Alt+C, Alt+F).",
};

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "BTC fuck-your-chart",
  applicationCategory: "FinanceApplication",
  operatingSystem: "Any",
  description:
    "Live BTCUSDT Binance Futures 3-panel charting dashboard (1s REST polling, no WebSocket) with synchronized timeframes, horizontal liquidity levels, 4H session ranges, custom colored liquidity pool lines, and TTS price/EMA alerts.",
  featureList: [
    "3-panel BTCUSDT Futures layout (5m Raw, 3m Heikin Ashi, 15m Heikin Ashi) with [] expand buttons (1-layout on 5m/3m, 2-layout on 15m) and left/right swap button on 5m",
    "Top-bar yellow color square indicates the fixed color for custom horizontal Liquidity Pool price lines (not trading signals)",
    "Lock/Unlock icon (🔒/🔓) on 3m routes top-bar timeframe clicks to 3m alone when locked (auto-hiding Levels until deselected) or syncs 5m+15m when unlocked",
    "Closed-candle Signal Alert button (⚡ -> 🚀 Long -> 🩸 Short -> ⚡ OFF) in each chart header: synced by timeframe across all panels, evaluates newly closed raw (-2) candles (wick rejection, big body, or 3 consecutive same-color closed candles -2/-3/-4) regardless of Heikin Ashi display, and plays TTS then auto-disarms",
    "Alt+F Historical Playback Mode: centered masked input (Tab fills BTCUSDT_202, auto-inserts - and _) jumps all 3 charts, HTF EMAs, and calendar levels to any past screenshot timestamp; adds per-chart < > steppers (±3m/±5m/±15m), hides right-click alert items, and adds red Exit Playback Mode to the right-click menu (blank/invalid input also resets to live)",
    "Double-click empty chart space toggles Heikin Ashi vs Raw candles on any chart; changing timeframe, expanding/exiting layout, or locking/unlocking resets to config defaults",
    "Double-click within 12px of any horizontal level line copies its rounded price to clipboard (stacked dark toast notifications)",
    "Right-click context menu and shortcuts: Reset Price Scale (Alt+R), Reset All Scale (Alt+A), Inverse All Chart (Alt+I), Cancel All Alerts (Alt+C), plus priority-sorted EMA alerts (20/50/200 including 15m/1h/4h HTF EMAs), Price alerts, and custom level edit/delete",
    "1s REST polling against Binance Futures klines (no WebSocket); alerts trigger when the live or just-closed raw candle High-Low range swallows the EMA or level",
    "UTC+0 reference calendar (rollover at 00:00 UTC / 08:00 UTC+8) and 4H session buttons (04-08, 08-12, 12-16, 16-20 in UTC+8, adjusting with timezone) that toggle horizontal High and Low price lines for the Sydney, Asia, Frankfurt, and London 4-hour candles (not trading-hours filters)",
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
        <section className="sr-only" aria-label="Chart Features and Controls">
          <h1>BTC fuck-your-chart — Live BTCUSDT Futures Charting Workspace</h1>
          <p>
            Three-panel live BTCUSDT Binance Futures chart (5m Raw, 3m Heikin Ashi, 15m Heikin Ashi)
            with synchronized crosshairs, horizontal liquidity levels, 4H session ranges, and voice alerts.
          </p>
          <ul>
            <li>
              <strong>Custom Level Color Indicator (Top Bar):</strong> The yellow square marks the fixed yellow color for drawing custom
              horizontal Liquidity Pool price lines on the chart — it is NOT a buy/sell trading signal.
            </li>
            <li>
              <strong>Closed-Candle Signal Alert (⚡ / 🚀 / 🩸 before BTCUSDT):</strong> One-shot raw-candle pattern alert synced by timeframe
              across all panels. Clicking cycles Gray ⚡ (OFF) → 🚀 (Long) → 🩸 (Short) → ⚡ (OFF). Evaluates only newly closed raw (-2) candles
              (even when displaying Heikin Ashi): Long triggers on a green candle with lower tail &gt; upper tail + body, body &gt; upper + lower tail,
              or 3 consecutive green closed candles (-2/-3/-4); Short triggers on a red candle with upper tail &gt; lower tail + body, body &gt; upper + lower tail,
              or 3 consecutive red closed candles (-2/-3/-4). Speaks TTS (&quot;X minute long/short signal triggered&quot;) and auto-disarms. Appears green/red at the bottom of the 5m active alerts list.
            </li>
            <li>
              <strong>Historical Playback / Pause Mode (Alt+F):</strong> Opens a centered masked input (<code>BTCUSDT_20YY-MM-DD_HH-MM</code>)
              with ghost mask text, <code>Tab</code> prefix fill (<code>BTCUSDT_202</code>), and auto-inserted <code>-</code>/<code>_</code> separators.
              Submitting jumps all 3 charts, HTF EMAs, and the UTC calendar/levels back to that historical timestamp and pauses live polling.
              Each chart gets bottom-center <code>&lt;</code> / <code>&gt;</code> steppers (±3m, ±5m, ±15m or active TF), right-click alert options
              are hidden, and a red <strong>Exit Playback Mode</strong> item appears in the right-click menu (submitting blank/invalid input also resets to live).
            </li>
            <li>
              <strong>Lock / Unlock Icon (🔒 / 🔓 on 3m):</strong> Focus lock for timeframe routing. When locked,
              top-bar timeframe buttons only change the 3m panel (and temporarily turn off its Levels until deselected).
              When unlocked, top-bar timeframes sync 5m and 15m together.
            </li>
            <li>
              <strong>Double-Click:</strong> Double-clicking empty chart space toggles Heikin Ashi vs Raw candles on any
              of the 3 charts (including 1-layout mode). Double-clicking near a horizontal level line copies its price.
              Changing timeframe, expanding/exiting layout, or locking/unlocking resets candles to config defaults.
            </li>
            <li>
              <strong>Header Action Buttons:</strong> [] expands/exits 1-layout on 5m/3m or 2-layout (15m + 5m) on 15m;
              ⇄ on 5m swaps left/right panel sides.
            </li>
            <li>
              <strong>Keyboard Shortcuts &amp; Right-Click Menu:</strong> Alt+R (Reset Price Scale), Alt+A (Reset All Scale),
              Alt+I (Inverse All Chart), Alt+C (Cancel All Alerts), Alt+F (Historical Playback Mode), plus priority-sorted proximity
              Set/Cancel EMA Alerts (20/50/200 EMA, including 15m/1h/4h HTF EMAs on 5m), Price Alerts, and Custom Level Edit/Delete.
              Cancel Alert and Exit Playback Mode items appear in red.
            </li>
            <li>
              <strong>1s REST Polling (No WebSocket) &amp; Alerts:</strong> Charts update via 1-second REST polling against Binance Futures
              (no WebSocket). EMA (20/50/200) and horizontal level alerts trigger whenever the live raw candle or the just-closed previous
              raw candle&apos;s High–Low range swallows the target line/level.
            </li>
            <li>
              <strong>Calendar &amp; 4H Session High/Low Buttons:</strong> Calendar uses UTC+0 days (new day at 00:00 UTC / 08:00 UTC+8).
              The 4H session buttons (04-08, 08-12, 12-16, 16-20 in UTC+8, adjusting dynamically with the bottom-right timezone selector)
              toggle horizontal High and Low price lines for the Sydney, Asia, Frankfurt, and London 4-hour session candles — they are
              price-level overlays, NOT trading-hours filters.
            </li>
          </ul>
        </section>
        <div className="app-shell">{children}</div>
      </body>
    </html>
  );
}
