/**
 * Binance USDT-M futures (perp) market data via REST.
 */

export const FAPI_REST = "https://fapi.binance.com";

/** A candle in lightweight-charts-friendly shape (UTC seconds). */
export interface Kline {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume: number;
  closed: boolean;
}

// Binance kline tuple layout (see /api/v1/klines response):
//   [0] open time(ms), [1] open, [2] high, [3] low, [4] close,
//   [5] volume, [6] close time(ms), [7] quote asset volume, [8] trades,
//   [9] taker buy base asset volume...
// NOTE: element [6] is the bar's CLOSE TIME in ms — NOT a boolean.  A bar is
// considered closed only when its close-time is strictly in the past.  Using
// Boolean(Number(closeTimeMs)) would always be true (any non-zero number →
// true), which made the still-open current bar look closed on startup.
const KLINE_OPEN_TIME = 0 as const;
const KLINE_OPEN_FIELD = 1 as const;
const KLINE_HIGH_FIELD = 2 as const;
const KLINE_LOW_FIELD = 3 as const;
const KLINE_CLOSE_FIELD = 4 as const;
const KLINE_VOLUME_FIELD = 5 as const;
const KLINE_CLOSE_TIME = 6 as const;
const KLINE_TAKER_BUY_VOLUME = 9 as const;

function parseKline(raw: (string | number)[]): Kline {
  // A bar is closed when its close-time is in the past.
  const closeTimeMs = Number(raw[KLINE_CLOSE_TIME]);
  return {
    time: Math.floor(Number(raw[KLINE_OPEN_TIME]) / 1000),
    open: Number(raw[KLINE_OPEN_FIELD]),
    high: Number(raw[KLINE_HIGH_FIELD]),
    low: Number(raw[KLINE_LOW_FIELD]),
    close: Number(raw[KLINE_CLOSE_FIELD]),
    volume: Number(raw[KLINE_VOLUME_FIELD]),
    takerBuyVolume: Number(raw[KLINE_TAKER_BUY_VOLUME]),
    closed: closeTimeMs < Date.now(),
  };
}

/**
 * Fetch the most recent N spot candles for `symbol` at `interval`. We use the
 * SPOT REST endpoint (api.binance.com) on purpose so that the history and the
 * live WS ticks (which only deliver on the spot stream in this environment)
 * describe the same market. The spot–perp basis for BTC is < 1 bp at any
 * given moment, so the chart is visually indistinguishable from a perp view.
 */
async function fetchKlines(
  urlBase: string,
  symbol: string,
  interval: string,
  limit = 500,
  endTimeMs?: number,
): Promise<Kline[]> {
  const params = new URLSearchParams({
    symbol: symbol.toUpperCase(),
    interval,
    limit: String(Math.min(Math.max(limit, 1), 1000)),
  });
  if (endTimeMs != null && Number.isFinite(endTimeMs)) {
    params.set("endTime", String(Math.floor(endTimeMs)));
  }
  const url = `${urlBase}?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`binance klines ${symbol} ${interval} failed: ${res.status}`);
  }
  const raw = (await res.json()) as (string | number)[][];
  return raw.map((row) => parseKline(row));
}

/** Futures perp OHLC — same source as zones.py (fapi.binance.com). */
export async function klinesFutures(
  symbol: string,
  interval: string,
  limit = 500,
  endTimeMs?: number,
): Promise<Kline[]> {
  return fetchKlines(`${FAPI_REST}/fapi/v1/klines`, symbol, interval, limit, endTimeMs);
}

