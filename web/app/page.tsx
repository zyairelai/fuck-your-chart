"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ITimeScaleApi, Time } from "lightweight-charts";
import Chart from "../components/Chart";
import TopBar from "../components/TopBar";
import type { TzOffset, Zones, LineToggles, CustomLevel, CustomLevelColor, LinkedCrosshairId, LinkedCrosshairSync, HtfEmaKey, SessionKey } from "../components/Chart";
import { fetchZones } from "../lib/zones";
import { playCandleCloseAlert, playTestChirp, getAudioContext, preloadWestminsterChime } from "../lib/audioAlert";
import {
  cancelledMacroState,
  current4hBucket,
  defaultMacroState,
  emptyAlertState,
  loadAlertState,
  MACRO_TARGETS,
  saveAlertState,
  speakAlertText,
} from "../lib/alertStore";
import { cleanAndSort, fetchLatestKlines, type Kline } from "../lib/historyStore";
import { setBackgroundTimeout } from "../lib/workerTimer";
import type { EmaAlert, PriceAlert, SignalAlert, SignalDirection, AlertState } from "../lib/alertStore";
import chartConfig from "../../chart.config.json";

const ALL_EMAS = [10, 20, 50, 200];

function getEmaOff(emas: Record<string, boolean>): number[] {
  return ALL_EMAS.filter((p) => emas[String(p)] === false);
}

const DEFAULT_HTF_EMA: Record<HtfEmaKey, boolean> = {
  "15m200": Boolean(chartConfig.charts.chart1.htfEmas["15m200"]),
  "1h200": Boolean(chartConfig.charts.chart1.htfEmas["1h200"]),
  "4h200": Boolean(chartConfig.charts.chart1.htfEmas["4h200"]),
};
const DEFAULT_HTF_EMA_3M: Record<HtfEmaKey, boolean> = {
  "15m200": Boolean(chartConfig.charts.chart2.htfEmas?.["15m200"]),
  "1h200": Boolean(chartConfig.charts.chart2.htfEmas?.["1h200"]),
  "4h200": Boolean(chartConfig.charts.chart2.htfEmas?.["4h200"]),
};
const STORAGE_KEY_CUSTOM_LEVELS = "fuck-your-chart:custom-levels:v1";

function getLocalCustomLevels(): CustomLevel[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_CUSTOM_LEVELS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function setLocalCustomLevels(levels: CustomLevel[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_CUSTOM_LEVELS, JSON.stringify(levels));
  } catch { }
}

function areLevelsEqual(a: CustomLevel[], b: CustomLevel[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].price !== b[i].price || a[i].color !== b[i].color) {
      return false;
    }
  }
  return true;
}

function isMondayDefaultOnUtc(): boolean {
  const dow = new Date().getUTCDay(); // 0=Sun..6=Sat -> Wed(3), Thu(4), Fri(5)
  return dow === 3 || dow === 4 || dow === 5;
}

function getDefaultToggles(): LineToggles {
  return {
    weekly: Boolean(chartConfig.levels.weekly),
    monday: isMondayDefaultOnUtc(),
    pdhlm: Boolean(chartConfig.levels.pdhlm),
    fibb: Boolean(chartConfig.levels["25/75"]),
    weekend: Boolean(chartConfig.levels.weekend),
  };
}

const DEFAULT_TOGGLES: LineToggles = getDefaultToggles();

const STORAGE_KEY_TOGGLES = "fuck-your-chart:line-toggles:v1";
const STORAGE_KEY_UTC_DAY = "fuck-your-chart:utc-day:v1";

function utcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

const SESSION_ORDER: SessionKey[] = ["sydney", "asia", "frankfurt", "london"];

/** Previous closed 4H session for startup & 4H boundary auto-selection (UTC+8). */
function getDefaultSessionForUtc8Now(): SessionKey | null {
  const utc8 = new Date(Date.now() + 8 * 3600 * 1000);
  const h = utc8.getUTCHours();
  if (h >= 20) return "london";
  if (h >= 16) return "frankfurt";
  if (h >= 12) return "asia";
  if (h >= 8) return "sydney";
  return null;
}

/** Walk backwards past inside-bar sessions (e.g. if Sydney swallows Asia, return Sydney). */
function resolveMotherSession(
  sessions?: Record<SessionKey, { high: number; low: number } | null> | null,
): SessionKey | null {
  const base = getDefaultSessionForUtc8Now();
  if (!base || !sessions) return base;
  let idx = SESSION_ORDER.indexOf(base);
  while (idx > 0) {
    const curr = sessions[SESSION_ORDER[idx]!];
    const prev = sessions[SESSION_ORDER[idx - 1]!];
    if (curr && prev && prev.high >= curr.high && prev.low <= curr.low) {
      idx -= 1;
    } else {
      break;
    }
  }
  return SESSION_ORDER[idx] ?? base;
}

/** Clear saved custom levels & line toggles when UTC 00:00 rolls over to a new day. */
function resetLocalIfNewUtcDay(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const today = utcDateKey();
    const prev = window.localStorage.getItem(STORAGE_KEY_UTC_DAY);
    if (prev !== today) {
      window.localStorage.setItem(STORAGE_KEY_UTC_DAY, today);
      if (prev !== null) {
        window.localStorage.removeItem(STORAGE_KEY_CUSTOM_LEVELS);
        window.localStorage.removeItem(STORAGE_KEY_TOGGLES);
        window.localStorage.removeItem("fuck-your-chart:alerts:v1");
        return true;
      }
    }
  } catch { }
  return false;
}

function getLocalToggles(): LineToggles | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_TOGGLES);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LineToggles>;
    if (
      typeof parsed.weekly === "boolean" &&
      typeof parsed.monday === "boolean" &&
      typeof parsed.pdhlm === "boolean" &&
      typeof parsed.fibb === "boolean" &&
      typeof parsed.weekend === "boolean"
    ) {
      return {
        weekly: parsed.weekly,
        monday: parsed.monday,
        pdhlm: parsed.pdhlm,
        fibb: parsed.fibb,
        weekend: parsed.weekend,
      };
    }
  } catch { }
  return null;
}

function setLocalToggles(t: LineToggles) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_TOGGLES, JSON.stringify(t));
  } catch { }
}

function areTogglesEqual(a: LineToggles, b: LineToggles): boolean {
  return (
    a.weekly === b.weekly &&
    a.monday === b.monday &&
    a.pdhlm === b.pdhlm &&
    a.fibb === b.fibb &&
    a.weekend === b.weekend
  );
}

function drawDomTreeToCanvas(
  element: HTMLElement,
  ctx: CanvasRenderingContext2D,
  originRect: DOMRect
) {
  if (
    element.classList.contains("context-menu") ||
    element.classList.contains("copy-toast") ||
    element.classList.contains("copy-toast-stack") ||
    element.classList.contains("screenshot-toast") ||
    element.classList.contains("screenshot-toast-anchor") ||
    element.classList.contains("replay-stepper") ||
    element.classList.contains("chart-maximize-btn")
  ) {
    return;
  }

  const style = window.getComputedStyle(element);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.opacity === "0"
  ) {
    return;
  }

  const rect = element.getBoundingClientRect();
  const x = rect.left - originRect.left;
  const y = rect.top - originRect.top;
  const w = rect.width;
  const h = rect.height;

  if (w <= 0 || h <= 0) return;

  const bg = style.backgroundColor;
  const hasBg = bg && bg !== "transparent" && bg !== "rgba(0, 0, 0, 0)";

  const borderWidth = parseFloat(style.borderWidth) || 0;
  const borderColor = style.borderColor;
  const hasBorder =
    borderWidth > 0 &&
    borderColor &&
    borderColor !== "transparent" &&
    borderColor !== "rgba(0, 0, 0, 0)";

  const borderRadius = parseFloat(style.borderRadius) || 0;

  if (hasBg || hasBorder) {
    ctx.save();
    ctx.beginPath();
    if (borderRadius > 0 && typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, borderRadius);
    } else {
      ctx.rect(x, y, w, h);
    }
    if (hasBg) {
      ctx.fillStyle = bg;
      ctx.fill();
    }
    if (hasBorder) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = borderWidth;
      ctx.stroke();
    }
    ctx.restore();
  }

  if (element.tagName === "SELECT") {
    const sel = element as HTMLSelectElement;
    const text = sel.options[sel.selectedIndex]?.text || sel.value;
    if (text) {
      ctx.save();
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillText(text, x + w / 2, y + h / 2);
      ctx.restore();
    }
    return;
  }

  for (let i = 0; i < element.childNodes.length; i++) {
    const node = element.childNodes[i];
    if (node.nodeType === Node.TEXT_NODE) {
      const rawText = node.textContent;
      if (!rawText || !rawText.trim()) continue;

      const range = document.createRange();
      range.selectNodeContents(node);
      const textRect = range.getBoundingClientRect();
      if (textRect.width === 0 || textRect.height === 0) continue;

      const tx = textRect.left - originRect.left;
      const ty = textRect.top - originRect.top + textRect.height / 2;

      ctx.save();
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(rawText.trim(), tx, ty);
      ctx.restore();
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      drawDomTreeToCanvas(node as HTMLElement, ctx, originRect);
    }
  }
}

function intervalToLabel(interval: string): string {
  const m = /^(\d+)([mhd])$/i.exec(interval);
  if (!m) return interval;
  const n = m[1]!;
  const u = m[2]!.toLowerCase();
  if (u === "m") return `${n} minute`;
  if (u === "h") return `${n} hour`;
  return `${n} day`;
}

export default function Page() {
  const [symbol, setSymbol] = useState(chartConfig.symbol);
  const [selectedDate, setSelectedDate] = useState<string>("");
  const selectedDateRef = useRef(selectedDate);
  selectedDateRef.current = selectedDate;
  const [selectedTimeframe, setSelectedTimeframe] = useState<string | null>(null);
  const [maximizedChart, setMaximizedChart] = useState<"main" | "ha-top" | "ha-bottom" | null>(null);
  const [singleTimeframe, setSingleTimeframe] = useState<string | null>(null);
  const maximizedChartRef = useRef(maximizedChart);
  maximizedChartRef.current = maximizedChart;

  const mainSyncs = Boolean(chartConfig.charts.chart1.synchro);
  const haTopSyncs = Boolean(chartConfig.charts.chart2.synchro);
  const haBottomSyncs = Boolean(chartConfig.charts.chart3.synchro);
  const focusableChartId: "ha-top" | "ha-bottom" | null =
    !haTopSyncs ? "ha-top" : !haBottomSyncs ? "ha-bottom" : null;
  const syncedHaId: "ha-top" | "ha-bottom" =
    haTopSyncs ? "ha-top" : haBottomSyncs ? "ha-bottom" : "ha-bottom";
  const defaultSyncedHaHeikin =
    syncedHaId === "ha-top" ? chartConfig.charts.chart2.heikin : chartConfig.charts.chart3.heikin;

  // 2-layout mode: null = 3-layout, "ha-top" = chart2 expanded, "ha-bottom" = chart3 expanded
  const [expandedHaChart, setExpandedHaChart] = useState<"ha-top" | "ha-bottom" | null>(
    chartConfig.defaultLayout.twoPanelDefault ? syncedHaId : null,
  );
  const expandedHaChartRef = useRef(expandedHaChart);
  expandedHaChartRef.current = expandedHaChart;

  // Focus mode on the non-synced HA chart (e.g. 3m): routes top-bar TF changes solely to it
  const [focusedChart, setFocusedChart] = useState(
    Boolean(chartConfig.defaultLayout.focused) && focusableChartId !== null,
  );
  const focusedChartRef = useRef(focusedChart);
  focusedChartRef.current = focusedChart;
  const [focusedTimeframe, setFocusedTimeframe] = useState<string | null>(null);
  const defaultMainHeikin = chartConfig.charts.chart1.heikin;
  const defaultFocusedHeikin =
    focusableChartId === "ha-top"
      ? chartConfig.charts.chart2.heikin
      : focusableChartId === "ha-bottom"
        ? chartConfig.charts.chart3.heikin
        : true;
  const [mainHeikin, setMainHeikin] = useState(defaultMainHeikin);
  const [focusedChartHeikin, setFocusedChartHeikin] = useState(defaultFocusedHeikin);
  const [syncedHaHeikin, setSyncedHaHeikin] = useState(defaultSyncedHaHeikin);

  const resetAllHeikin = useCallback(() => {
    setMainHeikin(defaultMainHeikin);
    setFocusedChartHeikin(defaultFocusedHeikin);
    setSyncedHaHeikin(defaultSyncedHaHeikin);
  }, [defaultMainHeikin, defaultFocusedHeikin, defaultSyncedHaHeikin]);

  const handleToggleFocus = useCallback(() => {
    setFocusedChart((prev) => !prev);
    // Both focusing and releasing reset timeframes & return all charts to config default candle type
    setFocusedTimeframe(null);
    setSelectedTimeframe(null);
    resetAllHeikin();
  }, [resetAllHeikin]);

  const handleToggleExtend = useCallback(() => {
    setExpandedHaChart((prev) => (prev === syncedHaId ? null : syncedHaId));
    resetAllHeikin();
  }, [syncedHaId, resetAllHeikin]);

  const rawScreenshotRef = useRef<(() => HTMLCanvasElement | null) | null>(null);
  const haTopScreenshotRef = useRef<(() => HTMLCanvasElement | null) | null>(null);
  const haBottomScreenshotRef = useRef<(() => HTMLCanvasElement | null) | null>(null);
  const [chartToasts, setChartToasts] = useState<
    { id: number; chartId: "main" | "ha-top" | "ha-bottom"; kind: "copy" | "snapshot"; text: string }[]
  >([]);
  const chartToastTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const pushChartToast = useCallback(
    (chartId: "main" | "ha-top" | "ha-bottom", kind: "copy" | "snapshot", text: string, durationMs: number) => {
      const id = Date.now() + Math.random();
      setChartToasts((prev) => [...prev, { id, chartId, kind, text }]);
      const timer = setTimeout(() => {
        chartToastTimersRef.current.delete(timer);
        setChartToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      chartToastTimersRef.current.add(timer);
    },
    [],
  );

  useEffect(() => {
    const timers = chartToastTimersRef.current;
    return () => {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    };
  }, []);

  const linkedTimeScales = useRef<ITimeScaleApi<Time>[]>([]);
  const linkedCrosshairSync = useRef<Record<LinkedCrosshairId, LinkedCrosshairSync | null>>({
    raw: null,
    heikin: null,
    "heikin-bottom": null,
  });

  /** Imperative handles so each chart can trigger resetView() on its synced siblings. */
  const rawResetViewRef = useRef<(() => void) | null>(null);
  const haTopResetViewRef = useRef<(() => void) | null>(null);
  const haBottomResetViewRef = useRef<(() => void) | null>(null);

  const resetSyncedSiblings = (source: "main" | "ha-top" | "ha-bottom") => {
    if (source !== "main" && mainSyncs) rawResetViewRef.current?.();
    if (source !== "ha-top" && haTopSyncs) haTopResetViewRef.current?.();
    if (source !== "ha-bottom" && haBottomSyncs) haBottomResetViewRef.current?.();
  };

  const registerLinkedTime = (api: ITimeScaleApi<Time> | null) => {
    if (api && !linkedTimeScales.current.includes(api)) {
      linkedTimeScales.current.push(api);
    }
  };
  const registerLinkedCrosshair = (
    id: LinkedCrosshairId,
    sync: LinkedCrosshairSync | null,
  ) => {
    linkedCrosshairSync.current[id] = sync;
  };
  const syncLinkedCrosshair = (source: LinkedCrosshairId, time: number | null) => {
    // Broadcast to every chart except the source
    for (const [id, fn] of Object.entries(linkedCrosshairSync.current) as [LinkedCrosshairId, LinkedCrosshairSync | null][]) {
      if (id !== source) fn?.(time);
    }
  };

  const handleTimeframeChange = (tf: string | null) => {
    // Reset HTF EMA chips to config defaults and return all charts to config default candle mode on TF change.
    const defaultMainHtf: Record<HtfEmaKey, boolean> = { ...DEFAULT_HTF_EMA };
    resetAllHeikin();
    if (maximizedChart !== null) {
      setHtfEnabled(defaultMainHtf);
      setHtfEnabled3m({ ...DEFAULT_HTF_EMA_3M });
      setSingleTimeframe(tf);
      return;
    }
    if (focusedChart && focusableChartId !== null && expandedHaChart === null) {
      setHtfEnabled3m({ ...DEFAULT_HTF_EMA_3M });
      setFocusedTimeframe(tf);
      return;
    }
    linkedTimeScales.current = [];
    setHtfEnabled(defaultMainHtf);
    setSelectedTimeframe(tf);
  };

  // When toggling 1 layout mode, dispatch window resize so charts recalculate full dimensions
  useEffect(() => {
    const timer = setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 40);
    return () => clearTimeout(timer);
  }, [maximizedChart]);

  // Also resize when 2-layout mode changes, and auto-toggle levels on the expanded HA chart
  useEffect(() => {
    if (expandedHaChart === "ha-top") {
      setLevelsEnabledHaTop(true);
    } else if (expandedHaChart === "ha-bottom") {
      setLevelsEnabledHaBottom(true);
    } else {
      setLevelsEnabledHaTop(chartConfig.charts.chart2.levels);
      setLevelsEnabledHaBottom(chartConfig.charts.chart3.levels);
      // Returning from 2-layout -> 3-layout: cancel synced TF so 15m & 5m return to default
      linkedTimeScales.current = [];
      setSelectedTimeframe(null);
      setHtfEnabled({ ...DEFAULT_HTF_EMA });
    }
    const timer = setTimeout(() => {
      window.dispatchEvent(new Event("resize"));
    }, 40);
    return () => clearTimeout(timer);
  }, [expandedHaChart]);

  const handleToggleMaximize = (chartId: "main" | "ha-top" | "ha-bottom") => {
    setHtfEnabled({ ...DEFAULT_HTF_EMA });
    setHtfEnabled3m({ ...DEFAULT_HTF_EMA_3M });
    resetAllHeikin();
    if (maximizedChart === chartId) {
      setMaximizedChart(null);
      setSingleTimeframe(null);
    } else {
      setMaximizedChart(chartId);
      setSingleTimeframe(null);
    }
  };

  // Double-clicking empty space toggles Heikin Ashi <-> Raw on any chart (including in 1-layout mode).
  const handleChartDoubleClick = (chartId: "main" | "ha-top" | "ha-bottom") => {
    if (chartId === "main") {
      setMainHeikin((prev) => !prev);
      return;
    }
    if (chartId === focusableChartId) {
      setFocusedChartHeikin((prev) => !prev);
      return;
    }
    setSyncedHaHeikin((prev) => !prev);
  };
  const [tz, setTz] = useState<TzOffset>(chartConfig.timezone as TzOffset);
  const [switchedLayout, setSwitchedLayout] = useState(chartConfig.charts.chart1.position === "right");
  const [invertedCharts, setInvertedCharts] = useState(false);
  const activeChartRef = useRef<"main" | "ha-top" | "ha-bottom">("main");
  const [replayModalOpen, setReplayModalOpen] = useState(false);
  const [replayInput, setReplayInput] = useState("");
  const [replayTimestampSec, setReplayTimestampSec] = useState<number | null>(null);
  const [replayUtcDate, setReplayUtcDate] = useState<string | null>(null);
  const replayInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (replayModalOpen) {
      setTimeout(() => replayInputRef.current?.focus(), 10);
    }
  }, [replayModalOpen]);

  const handleReplaySubmit = useCallback(
    (rawValue: string) => {
      const trimmed = rawValue.trim();
      const match = /^([A-Z0-9]+)_(\d{4})-(\d{2})-(\d{2})_(\d{2})[-_](\d{2})$/i.exec(trimmed);
      if (!match) {
        setReplayTimestampSec(null);
        setReplayUtcDate(null);
        setReplayModalOpen(false);
        return;
      }
      const year = Number(match[2]);
      const month = Number(match[3]);
      const day = Number(match[4]);
      const hour = Number(match[5]);
      const minute = Number(match[6]);
      const checkLocal = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
      const validParts =
        checkLocal.getUTCFullYear() === year &&
        checkLocal.getUTCMonth() === month - 1 &&
        checkLocal.getUTCDate() === day &&
        checkLocal.getUTCHours() === hour &&
        checkLocal.getUTCMinutes() === minute;
      const targetUtcMs = Date.UTC(year, month - 1, day, hour - tz, minute, 0);
      if (!validParts || targetUtcMs > Date.now()) {
        setReplayTimestampSec(null);
        setReplayUtcDate(null);
        setReplayModalOpen(false);
        return;
      }
      setReplayTimestampSec(Math.floor(targetUtcMs / 1000));
      setReplayUtcDate(new Date(targetUtcMs).toISOString().slice(0, 10));
      setReplayModalOpen(false);
    },
    [tz],
  );

  const exitReplayMode = useCallback(() => {
    setReplayTimestampSec(null);
    setReplayUtcDate(null);
  }, []);

  const jumpReplayToTimestamp = useCallback((timestampSec: number) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const clamped = Math.min(timestampSec, nowSec);
    setReplayTimestampSec(clamped);
    setReplayUtcDate(new Date(clamped * 1000).toISOString().slice(0, 10));
  }, []);

  const stepReplay = useCallback((deltaSec: number) => {
    setReplayTimestampSec((prev) => {
      if (prev === null) return null;
      const nowSec = Math.floor(Date.now() / 1000);
      const next = prev + deltaSec;
      if (next > nowSec) return prev;
      setReplayUtcDate(new Date(next * 1000).toISOString().slice(0, 10));
      return next;
    });
  }, []);

  const renderReplayStepper = (tf: string) => {
    if (replayTimestampSec === null) return null;
    const stepSec = intervalToSeconds(tf);
    if (!Number.isFinite(stepSec) || stepSec <= 0) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    return (
      <div className="replay-stepper" aria-label={`Replay ${tf} stepper`}>
        <button
          type="button"
          className="replay-step-btn"
          title={`Previous ${tf} candle (-${tf})`}
          aria-label={`Previous ${tf} candle (-${tf})`}
          onClick={(e) => {
            e.stopPropagation();
            stepReplay(-stepSec);
          }}
        >
          {"<"}
        </button>
        <button
          type="button"
          className="replay-step-btn"
          title={`Next ${tf} candle (+${tf})`}
          aria-label={`Next ${tf} candle (+${tf})`}
          disabled={replayTimestampSec + stepSec > nowSec}
          onClick={(e) => {
            e.stopPropagation();
            stepReplay(stepSec);
          }}
        >
          {">"}
        </button>
      </div>
    );
  };

  const resetAllScales = useCallback(() => {
    rawResetViewRef.current?.();
    haTopResetViewRef.current?.();
    haBottomResetViewRef.current?.();
  }, []);

  const toggleInverseAll = useCallback(() => {
    setInvertedCharts((prev) => !prev);
  }, []);

  const cancelAllAlerts = useCallback(() => {
    const next: AlertState = {
      emas: [],
      prices: [],
      signals: [],
      macro: cancelledMacroState(),
    };
    setAlertState(next);
    saveAlertState(next);
  }, []);

  const armMacroAlerts = useCallback(() => {
    setAlertState((prev) => {
      const next: AlertState = {
        ...prev,
        macro: defaultMacroState(),
      };
      saveAlertState(next);
      return next;
    });
  }, []);

  const cancelMacroAlerts = useCallback(() => {
    setAlertState((prev) => {
      const next: AlertState = {
        ...prev,
        macro: cancelledMacroState(),
      };
      saveAlertState(next);
      return next;
    });
  }, []);

  // Global keyboard shortcuts: Alt+R (reset active chart scale), Alt+A (reset all 3 scales), Alt+I (invert all 3 charts), Alt+C (cancel all alerts), Alt+M (arm Macro alerts), Alt+F (replay)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === "KeyR") {
        e.preventDefault();
        const target = maximizedChartRef.current ?? activeChartRef.current;
        if (target === "main") {
          rawResetViewRef.current?.();
          if (maximizedChartRef.current === null && selectedTimeframe !== null && mainSyncs) {
            resetSyncedSiblings("main");
          }
        } else if (target === "ha-top") {
          haTopResetViewRef.current?.();
          if (maximizedChartRef.current === null && selectedTimeframe !== null && haTopSyncs) {
            resetSyncedSiblings("ha-top");
          }
        } else {
          haBottomResetViewRef.current?.();
          if (maximizedChartRef.current === null && selectedTimeframe !== null && haBottomSyncs) {
            resetSyncedSiblings("ha-bottom");
          }
        }
      } else if (e.code === "KeyA") {
        e.preventDefault();
        resetAllScales();
      } else if (e.code === "KeyI") {
        e.preventDefault();
        toggleInverseAll();
      } else if (e.code === "KeyC") {
        e.preventDefault();
        cancelAllAlerts();
      } else if (e.code === "KeyM") {
        e.preventDefault();
        armMacroAlerts();
      } else if (e.code === "KeyF") {
        e.preventDefault();
        setReplayInput("");
        setReplayModalOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [armMacroAlerts, cancelAllAlerts, haBottomSyncs, haTopSyncs, mainSyncs, resetAllScales, resetSyncedSiblings, selectedTimeframe, toggleInverseAll]);
  const [levelsEnabledMain, setLevelsEnabledMain] = useState(chartConfig.charts.chart1.levels);
  const [levelsEnabledHaTop, setLevelsEnabledHaTop] = useState(chartConfig.charts.chart2.levels);
  const [levelsEnabledHaBottom, setLevelsEnabledHaBottom] = useState(chartConfig.charts.chart3.levels);
  const savedFocusableLevelsRef = useRef<boolean | null>(null);

  const focusableActiveSwitchedTf =
    focusableChartId !== null
      ? maximizedChart === focusableChartId
        ? (singleTimeframe ?? (focusedChart ? focusedTimeframe : null))
        : focusedChart
          ? focusedTimeframe
          : null
      : null;

  useEffect(() => {
    if (focusableChartId === null) return;
    const currentLevels = focusableChartId === "ha-top" ? levelsEnabledHaTop : levelsEnabledHaBottom;
    const setLevels = focusableChartId === "ha-top" ? setLevelsEnabledHaTop : setLevelsEnabledHaBottom;
    if (focusableActiveSwitchedTf !== null) {
      if (savedFocusableLevelsRef.current === null) {
        savedFocusableLevelsRef.current = currentLevels;
      }
      setLevels(false);
    } else if (savedFocusableLevelsRef.current !== null) {
      setLevels(savedFocusableLevelsRef.current);
      savedFocusableLevelsRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusableActiveSwitchedTf, focusableChartId]);
  const [htfEnabled, setHtfEnabled] = useState<Record<HtfEmaKey, boolean>>(() => ({ ...DEFAULT_HTF_EMA }));
  const [htfEnabled3m, setHtfEnabled3m] = useState<Record<HtfEmaKey, boolean>>(() => ({ ...DEFAULT_HTF_EMA_3M }));

  const handleHtfEnabledChange = useCallback((next: Record<HtfEmaKey, boolean>) => {
    setHtfEnabled(next);
  }, []);

  const handleHtfEnabled3mChange = useCallback((next: Record<HtfEmaKey, boolean>) => {
    setHtfEnabled3m(next);
  }, []);

  // ── Alert state ────────────────────────────────────────────────────────────
  const [alertState, setAlertState] = useState<AlertState>(emptyAlertState);
  const [closedEmaPrices, setClosedEmaPrices] = useState<Record<string, number>>({});
  useEffect(() => { setAlertState(loadAlertState()); }, []);

  const handleClosedEmasUpdate = useCallback((updates: Record<string, number>) => {
    setClosedEmaPrices((prev) => {
      let changed = false;
      for (const [k, v] of Object.entries(updates)) {
        if (prev[k] !== v) {
          changed = true;
          break;
        }
      }
      return changed ? { ...prev, ...updates } : prev;
    });
  }, []);

  const handleSetEmaAlert = useCallback((chartId: "main" | "ha-top" | "ha-bottom", interval: string, period: number) => {
    const id = `${chartId}-${interval}-ema-${period}`;
    const speechText = `${intervalToLabel(interval)} touching ${period} E. M. A.`;
    const alert: EmaAlert = { id, kind: "ema", chartId, interval, period, speechText };
    setAlertState((prev) => {
      const emas = prev.emas.filter((a) => a.id !== id);
      const next = { ...prev, emas: [...emas, alert] };
      saveAlertState(next);
      return next;
    });
  }, []);

  const handleCancelEmaAlert = useCallback((chartId: "main" | "ha-top" | "ha-bottom", interval: string, period: number) => {
    const id = `${chartId}-${interval}-ema-${period}`;
    const legacyId = `${chartId}-ema-${period}`;
    setAlertState((prev) => {
      const next = {
        ...prev,
        emas: prev.emas.filter((a) => a.id !== id && a.id !== legacyId),
      };
      saveAlertState(next);
      return next;
    });
  }, []);

  const handleCancelEmaAlertById = useCallback((id: string) => {
    setAlertState((prev) => {
      const next = { ...prev, emas: prev.emas.filter((a) => a.id !== id) };
      saveAlertState(next);
      return next;
    });
  }, []);

  const handleSetPriceAlert = useCallback((price: number, label: string) => {
    const rounded = Math.round(price);
    const id = `price-${rounded}`;
    let speechText: string;
    if (label === "Liquidity Pool") {
      speechText = `Price hits ${String(rounded).split("").join(" ")}`;
    } else {
      const sessionMatch = /^(\d{2})-(\d{2})\s+(High|Low)$/i.exec(label);
      if (sessionMatch) {
        const startHr = Number(sessionMatch[1]);
        const side = sessionMatch[3]!;
        const SESSION_NAMES: { name: string; utcStart: number }[] = [
          { name: "Sydney", utcStart: 20 },
          { name: "Asia", utcStart: 0 },
          { name: "Frankfurt", utcStart: 4 },
          { name: "London", utcStart: 8 },
        ];
        const matched = SESSION_NAMES.find((s) => (s.utcStart + tz + 24) % 24 === startHr);
        speechText = matched ? `Price touching ${matched.name} ${side}` : `Price touching ${label}`;
      } else {
        speechText = `Price touching ${label}`;
      }
    }
    const alert: PriceAlert = { id, kind: "price", price, label, speechText };
    setAlertState((prev) => {
      const prices = prev.prices.filter((a) => Math.round(a.price) !== rounded);
      const next = { ...prev, prices: [...prices, alert] };
      saveAlertState(next);
      return next;
    });
  }, [tz]);

  const handleCancelPriceAlert = useCallback((price: number) => {
    setAlertState((prev) => {
      const next = { ...prev, prices: prev.prices.filter((a) => Math.round(a.price) !== Math.round(price)) };
      saveAlertState(next);
      return next;
    });
  }, []);

  const handleCycleSignal = useCallback(
    (interval: string, currentBarTime: number) => {
      const id = `${interval}-signal`;
      setAlertState((prev) => {
        const existing = prev.signals.find((s) => s.interval === interval);
        const nextDir: SignalDirection | null =
          !existing ? "long" : existing.direction === "long" ? "short" : null;
        const others = prev.signals.filter((s) => s.interval !== interval);
        const nextSignals: SignalAlert[] = nextDir
          ? [
            ...others,
            {
              id,
              kind: "signal",
              interval,
              direction: nextDir,
              armedAtBarTime: currentBarTime,
              speechText: `${intervalToLabel(interval)} ${nextDir} signal triggered`,
            },
          ]
          : others;
        const next = { ...prev, signals: nextSignals };
        saveAlertState(next);
        return next;
      });
    },
    [],
  );

  const handleCancelSignalById = useCallback((id: string) => {
    setAlertState((prev) => {
      const next = { ...prev, signals: prev.signals.filter((s) => s.id !== id) };
      saveAlertState(next);
      return next;
    });
  }, []);

  const handleAlertTriggered = useCallback((id: string, speechText: string) => {
    speakAlertText(speechText);
    setAlertState((prev) => {
      const next: AlertState = {
        ...prev,
        emas: prev.emas.filter((a) => a.id !== id),
        prices: prev.prices.filter((a) => a.id !== id),
        signals: prev.signals.filter((s) => s.id !== id),
      };
      saveAlertState(next);
      return next;
    });
  }, []);

  // Auto-refresh Macro alerts every 4H candle boundary (00, 04, 08, 12, 16, 20 UTC / UTC+8)
  useEffect(() => {
    const FOUR_H_MS = 4 * 3600 * 1000;
    let cancelled = false;
    let cancelTimer: (() => void) | null = null;

    const check4hRollover = () => {
      const bucket = current4hBucket();
      setAlertState((prev) => {
        if (prev.macro.bucket4h === bucket) return prev;
        const next: AlertState = { ...prev, macro: defaultMacroState(bucket) };
        saveAlertState(next);
        return next;
      });
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const now = Date.now();
      const nextBoundary = (Math.floor(now / FOUR_H_MS) + 1) * FOUR_H_MS + 2_000;
      cancelTimer = setBackgroundTimeout(() => {
        check4hRollover();
        scheduleNext();
      }, Math.max(1000, nextBoundary - now));
    };

    scheduleNext();
    window.addEventListener("focus", check4hRollover);
    document.addEventListener("visibilitychange", check4hRollover);
    return () => {
      cancelled = true;
      cancelTimer?.();
      window.removeEventListener("focus", check4hRollover);
      document.removeEventListener("visibilitychange", check4hRollover);
    };
  }, []);

  // Background poll for Macro EMAs (15m 200, 1h 200, 4h 200, 1d 50/200) tested against 5m raw High/Low
  const macroArmedIdsRef = useRef<string[]>(alertState.macro.armedIds);
  macroArmedIdsRef.current = alertState.macro.armedIds;
  const macroCacheRef = useRef<Record<"5m" | "15m" | "1h" | "4h" | "1d", Kline[]>>({
    "5m": [],
    "15m": [],
    "1h": [],
    "4h": [],
    "1d": [],
  });

  useEffect(() => {
    if (replayTimestampSec !== null) return;
    let cancelled = false;
    let cancelTimer: (() => void) | null = null;
    macroCacheRef.current = { "5m": [], "15m": [], "1h": [], "4h": [], "1d": [] };

    const computeEmaLast = (closes: number[], period: number): number[] => {
      if (closes.length === 0) return [];
      const k = 2 / (period + 1);
      const out: number[] = [closes[0]!];
      for (let i = 1; i < closes.length; i++) {
        out.push(closes[i]! * k + out[i - 1]! * (1 - k));
      }
      return out;
    };

    const mergeBars = (tf: "5m" | "15m" | "1h" | "4h" | "1d", bars: Kline[]): { merged: Kline[]; isNewBar: boolean } => {
      const existing = macroCacheRef.current[tf];
      const prevLastTime = existing.length > 0 ? existing[existing.length - 1]!.time : 0;
      const map = new Map<number, Kline>();
      for (const b of existing) map.set(b.time, b);
      for (const b of bars) map.set(b.time, b);
      const merged = cleanAndSort([...map.values()]);
      macroCacheRef.current[tf] = merged;
      const liveTime = merged.length > 0 ? merged[merged.length - 1]!.time : 0;
      return { merged, isNewBar: prevLastTime > 0 && liveTime > prevLastTime };
    };

    const checkMacroInterval = async (
      tf: "15m" | "1h" | "4h" | "1d",
      initial: boolean,
      live5m: Kline,
      prev5m: Kline | null,
    ) => {
      const armedForTf = MACRO_TARGETS.filter(
        (t) => t.interval === tf && macroArmedIdsRef.current.includes(t.id),
      );
      if (armedForTf.length === 0) return;
      const limit = initial || macroCacheRef.current[tf].length === 0 ? 300 : 5;
      const bars = await fetchLatestKlines(tf, limit, symbol);
      if (cancelled || bars.length === 0) return;

      const { merged } = mergeBars(tf, bars);
      if (merged.length === 0) return;

      const closes = merged.map((b) => b.close);

      for (const target of armedForTf) {
        const series = computeEmaLast(closes, target.period);
        const emaVal = series[series.length - 1];
        if (emaVal == null) continue;
        const liveHit = live5m.low <= emaVal && emaVal <= live5m.high;
        const prevHit = !liveHit && prev5m != null && prev5m.low <= emaVal && emaVal <= prev5m.high;
        if (liveHit || prevHit) {
          speakAlertText(target.speechText);
          setAlertState((prev) => {
            if (!prev.macro.armedIds.includes(target.id)) return prev;
            const next: AlertState = {
              ...prev,
              macro: {
                ...prev.macro,
                armedIds: prev.macro.armedIds.filter((id) => id !== target.id),
                hitIds: prev.macro.hitIds.includes(target.id)
                  ? prev.macro.hitIds
                  : [...prev.macro.hitIds, target.id],
              },
            };
            saveAlertState(next);
            return next;
          });
        }
      }
    };

    const pollOnce = async (initial: boolean) => {
      if (cancelled || macroArmedIdsRef.current.length === 0) return;
      const bars5m = await fetchLatestKlines("5m", 5, symbol).catch(() => []);
      if (cancelled || bars5m.length === 0) return;
      const { merged: merged5m, isNewBar: isNew5m } = mergeBars("5m", bars5m);
      if (merged5m.length === 0) return;
      const live5m = merged5m[merged5m.length - 1]!;
      const prev5m = isNew5m && merged5m.length >= 2 ? merged5m[merged5m.length - 2]! : null;

      await Promise.all([
        checkMacroInterval("15m", initial, live5m, prev5m).catch(() => {}),
        checkMacroInterval("1h", initial, live5m, prev5m).catch(() => {}),
        checkMacroInterval("4h", initial, live5m, prev5m).catch(() => {}),
        checkMacroInterval("1d", initial, live5m, prev5m).catch(() => {}),
      ]);
    };

    void pollOnce(true);
    const schedule = () => {
      if (cancelled) return;
      cancelTimer = setBackgroundTimeout(async () => {
        await pollOnce(false);
        schedule();
      }, 3000);
    };
    schedule();

    return () => {
      cancelled = true;
      cancelTimer?.();
    };
  }, [symbol, replayTimestampSec]);
  const [zones, setZones] = useState<Zones | null>(null);
  const [toggles, setToggles] = useState<LineToggles>(DEFAULT_TOGGLES);
  // Standalone session 4H toggle (not saved in localStorage or server settings)
  const [activeSession, setActiveSession] = useState<SessionKey | null>(getDefaultSessionForUtc8Now);
  const userToggledSessionRef = useRef(false);
  const [customLevels, setCustomLevels] = useState<CustomLevel[]>([]);
  const [customLevelsReady, setCustomLevelsReady] = useState(false);
  const [customLevelsError, setCustomLevelsError] = useState<string | null>(null);

  // 5-minute candle close alert (independent of active timeframe)
  const [beep5mEnabled, setBeep5mEnabled] = useState(false);

  const toggleBeep5m = useCallback(() => {
    setBeep5mEnabled((prev) => {
      const next = !prev;
      if (next) {
        getAudioContext();
        playTestChirp();
        // Pre-decode the Westminster MP3 into the AudioContext buffer while user interaction
        // is still fresh — avoids any autoplay block when the chime fires later.
        preloadWestminsterChime();
      }
      return next;
    });
  }, []);

  // Exact wall-clock timer for 5m candle close alert (:00, :05, :10, etc.)
  useEffect(() => {
    if (!beep5mEnabled) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastBeepedBar = -1;
    const stepMs = 300000; // strictly 5 minutes

    const scheduleNextBeep = () => {
      if (cancelled) return;
      const now = Date.now();
      const msIntoCurrentBar = now % stepMs;
      const msUntilClose = stepMs - msIntoCurrentBar;

      timer = setTimeout(() => {
        if (cancelled) return;
        const currentNow = Date.now();
        const barTimestamp = Math.floor(currentNow / stepMs) * stepMs;
        if (lastBeepedBar !== barTimestamp) {
          lastBeepedBar = barTimestamp;
          playCandleCloseAlert(barTimestamp);
        }
        scheduleNextBeep();
      }, msUntilClose);
    };

    scheduleNextBeep();

    // High-frequency backup interval (100ms) to guarantee exact :00 turn
    const backupInterval = setInterval(() => {
      if (cancelled) return;
      const now = Date.now();
      const msIntoCurrentBar = now % stepMs;
      if (msIntoCurrentBar >= 0 && msIntoCurrentBar < 600) {
        const barTimestamp = Math.floor(now / stepMs) * stepMs;
        if (lastBeepedBar !== barTimestamp) {
          lastBeepedBar = barTimestamp;
          playCandleCloseAlert(barTimestamp);
        }
      }
    }, 100);

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      clearInterval(backupInterval);
    };
  }, [beep5mEnabled]);

  const toggleLayout = useCallback(() => {
    setSwitchedLayout((prev) => !prev);
  }, []);

  const customLevelsRequest = useCallback(async (method: "GET" | "POST" | "DELETE", body?: CustomLevel) => {
    try {
      const res = await fetch("/api/custom-levels", {
        method,
        cache: "no-store",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.ok) {
        const result = (await res.json()) as { customLevels: CustomLevel[] };
        setCustomLevels((prev) => {
          if (areLevelsEqual(prev, result.customLevels)) return prev;
          setLocalCustomLevels(result.customLevels);
          return result.customLevels;
        });
        setCustomLevelsError(null);
        return;
      }
    } catch {
      // Fallback to localStorage (e.g. static hosting on GitHub Pages)
    }

    let current = getLocalCustomLevels();
    if (method === "POST" && body) {
      const roundedPrice = Math.round(body.price * 2) / 2;
      current = [...current, { price: roundedPrice, color: body.color }];
    } else if (method === "DELETE") {
      current = [];
    }
    setLocalCustomLevels(current);
    setCustomLevels((prev) => (areLevelsEqual(prev, current) ? prev : current));
    setCustomLevelsError(null);
  }, []);

  const onEditCustomLevel = useCallback(async (oldPrice: number, newPrice: number) => {
    const roundedOld = Math.round(oldPrice * 2) / 2;
    const roundedNew = Math.round(newPrice * 2) / 2;
    let targetColor: CustomLevelColor = "yellow";

    // 1. Optimistically update local state immediately so line moves instantly
    setCustomLevels((prev) => {
      const match = prev.find((l) => Math.abs(Math.round(l.price * 2) / 2 - roundedOld) < 0.01);
      if (match) targetColor = match.color;
      const next = prev.map((l) =>
        Math.abs(Math.round(l.price * 2) / 2 - roundedOld) < 0.01
          ? { ...l, price: roundedNew }
          : l
      );
      setLocalCustomLevels(next);
      return next;
    });

    // 2. Persist to server (try PUT, fallback to DELETE + POST for backward compatibility)
    try {
      const res = await fetch("/api/custom-levels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldPrice, newPrice }),
      });
      if (res.ok) {
        const result = (await res.json()) as { customLevels: CustomLevel[] };
        setCustomLevels((prev) => {
          if (areLevelsEqual(prev, result.customLevels)) return prev;
          setLocalCustomLevels(result.customLevels);
          return result.customLevels;
        });
        setCustomLevelsError(null);
        return;
      }

      // If PUT is not supported (e.g. 404 or 405 on existing server container), do DELETE + POST
      await fetch(`/api/custom-levels?price=${encodeURIComponent(oldPrice)}`, { method: "DELETE" });
      const postRes = await fetch("/api/custom-levels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ price: newPrice, color: targetColor }),
      });
      if (postRes.ok) {
        const result = (await postRes.json()) as { customLevels: CustomLevel[] };
        setCustomLevels((prev) => {
          if (areLevelsEqual(prev, result.customLevels)) return prev;
          setLocalCustomLevels(result.customLevels);
          return result.customLevels;
        });
        setCustomLevelsError(null);
        return;
      }
    } catch {
      // Offline / standalone fallback
    }
  }, []);

  const onDeleteCustomLevel = useCallback(async (price: number) => {
    try {
      const res = await fetch(`/api/custom-levels?price=${encodeURIComponent(price)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        const result = (await res.json()) as { customLevels: CustomLevel[] };
        setCustomLevels((prev) => {
          if (areLevelsEqual(prev, result.customLevels)) return prev;
          setLocalCustomLevels(result.customLevels);
          return result.customLevels;
        });
        setCustomLevelsError(null);
        return;
      }
    } catch {
      // Fallback to localStorage
    }

    const roundedTarget = Math.round(price * 2) / 2;
    const current = getLocalCustomLevels().filter(
      (l) => Math.abs(Math.round(l.price * 2) / 2 - roundedTarget) >= 0.01,
    );
    setLocalCustomLevels(current);
    setCustomLevels((prev) => (areLevelsEqual(prev, current) ? prev : current));
    setCustomLevelsError(null);
  }, []);

  useEffect(() => {
    // Initial fetch on mount
    void customLevelsRequest("GET")
      .catch((err: unknown) => {
        setCustomLevelsError(err instanceof Error ? err.message : "Could not load custom levels");
      })
      .finally(() => setCustomLevelsReady(true));

    // Auto-sync custom levels across browsers/tabs every 2s without manual refresh
    const pollInterval = setInterval(() => {
      void customLevelsRequest("GET");
    }, 2000);

    // Immediate sync when tab/window regains focus (e.g. switching from Firefox to Chrome)
    const onFocus = () => {
      void customLevelsRequest("GET");
    };
    window.addEventListener("focus", onFocus);

    // Cross-tab sync within the same browser
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY_CUSTOM_LEVELS && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setCustomLevels((prev) => (areLevelsEqual(prev, parsed) ? prev : parsed));
          }
        } catch { }
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      clearInterval(pollInterval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
    };
  }, [customLevelsRequest]);

  const lastZones4hBucketRef = useRef<number>(Math.floor(Date.now() / (4 * 3600 * 1000)));

  const onDateChange = useCallback(async (date: string) => {
    setSelectedDate(date);
    lastZones4hBucketRef.current = Math.floor(Date.now() / (4 * 3600 * 1000));
    const data = await fetchZones(date, symbol);
    setZones(data);
    if (data?.sessions && !userToggledSessionRef.current) {
      if (date === utcDateKey()) {
        setActiveSession(resolveMotherSession(data.sessions));
      }
    }
  }, [symbol]);

  // Auto-refresh zones & auto-rollover session 5 seconds after each 4H candle close (08:00:05, 12:00:05, 16:00:05, 20:00:05 UTC+8)
  useEffect(() => {
    const FOUR_H_MS = 4 * 3600 * 1000;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const refreshZones = async (rolloverSession = false) => {
      if (cancelled || !selectedDateRef.current) return;
      lastZones4hBucketRef.current = Math.floor(Date.now() / FOUR_H_MS);
      const data = await fetchZones(selectedDateRef.current, symbol);
      if (!cancelled && data) setZones(data);
      if (!cancelled && rolloverSession) {
        userToggledSessionRef.current = false;
        setActiveSession(resolveMotherSession(data?.sessions));
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const now = Date.now();
      const nextTrigger = (Math.floor((now - 5_000) / FOUR_H_MS) + 1) * FOUR_H_MS + 5_000;
      const delay = Math.max(500, nextTrigger - now);
      timer = setTimeout(async () => {
        await refreshZones(true);
        scheduleNext();
      }, delay);
    };

    scheduleNext();

    const onWake = () => {
      const bucket = Math.floor(Date.now() / FOUR_H_MS);
      if (bucket !== lastZones4hBucketRef.current) {
        void refreshZones(true);
      }
    };
    window.addEventListener("focus", onWake);
    document.addEventListener("visibilitychange", onWake);

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("focus", onWake);
      document.removeEventListener("visibilitychange", onWake);
    };
  }, [symbol]);

  // Keep live forming 4H session High/Low updated every 5s while toggled ON on today's date (UTC+0)
  useEffect(() => {
    if (!activeSession || !selectedDate) return;
    if (selectedDate !== utcDateKey()) return;
    const utc8Now = new Date(Date.now() + 8 * 3600 * 1000);
    const h = utc8Now.getUTCHours();
    const formingSession: SessionKey | null =
      h >= 16 && h < 20 ? "london"
        : h >= 12 && h < 16 ? "frankfurt"
          : h >= 8 && h < 12 ? "asia"
            : h >= 4 && h < 8 ? "sydney"
              : null;
    if (activeSession !== formingSession) return;
    const id = setInterval(() => {
      if (document.hidden || !selectedDateRef.current) return;
      void fetchZones(selectedDateRef.current, symbol).then((data) => {
        if (data) setZones(data);
      });
    }, 5000);
    return () => clearInterval(id);
  }, [activeSession, selectedDate, symbol]);

  // Fetch line-toggle settings from backend (or fall back to localStorage)
  const fetchToggles = useCallback(async () => {
    if (resetLocalIfNewUtcDay()) {
      setToggles(getDefaultToggles());
      setCustomLevels([]);
      setAlertState(emptyAlertState());
    }
    try {
      const res = await fetch("/api/settings");
      if (res.ok) {
        const data = (await res.json()) as { lineToggles: LineToggles };
        const remote = data.lineToggles;
        setToggles((prev) => (areTogglesEqual(prev, remote) ? prev : remote));
        setLocalToggles(remote);
      }
    } catch {
      // Backend unavailable (GitHub Pages etc.) — keep local state
    }
  }, []);

  // Initial load of toggles + background poll for cross-browser sync
  useEffect(() => {
    // Seed from localStorage immediately so there's no flicker before the network round-trip
    if (resetLocalIfNewUtcDay()) {
      setToggles(getDefaultToggles());
      setCustomLevels([]);
      setAlertState(emptyAlertState());
    } else {
      const saved = getLocalToggles();
      if (saved) setToggles(saved);
    }

    void fetchToggles();

    const pollInterval = setInterval(() => {
      void fetchToggles();
    }, 2000);

    const onFocus = () => { void fetchToggles(); };
    window.addEventListener("focus", onFocus);

    // Cross-tab sync within the same browser
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY_TOGGLES && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue) as LineToggles;
          if (typeof parsed.weekly === "boolean") {
            setToggles((prev) => (areTogglesEqual(prev, parsed) ? prev : parsed));
          }
        } catch { }
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      clearInterval(pollInterval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
    };
  }, [fetchToggles]);

  const onToggle = useCallback((key: keyof LineToggles) => {
    setToggles((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      setLocalToggles(next);
      void fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      }).catch(() => { });
      return next;
    });
  }, []);

  const handleToggleSession = useCallback((session: SessionKey) => {
    userToggledSessionRef.current = true;
    setActiveSession((prev) => {
      const next = prev === session ? null : session;
      if (next !== null && selectedDateRef.current) {
        void fetchZones(selectedDateRef.current, symbol).then((data) => {
          if (data) setZones(data);
        });
      }
      return next;
    });
  }, [symbol]);

  const rawInterval =
    maximizedChart === "main"
      ? (singleTimeframe ?? chartConfig.charts.chart1.interval)
      : mainSyncs
        ? (selectedTimeframe ?? chartConfig.charts.chart1.interval)
        : chartConfig.charts.chart1.interval;
  const topHaInterval =
    maximizedChart === "ha-top"
      ? (singleTimeframe ?? (focusableChartId === "ha-top" && focusedChart ? (focusedTimeframe ?? chartConfig.charts.chart2.interval) : chartConfig.charts.chart2.interval))
      : focusableChartId === "ha-top" && focusedChart
        ? (focusedTimeframe ?? chartConfig.charts.chart2.interval)
        : haTopSyncs
          ? (selectedTimeframe ?? chartConfig.charts.chart2.interval)
          : chartConfig.charts.chart2.interval;
  const haBottomInterval =
    maximizedChart === "ha-bottom"
      ? (singleTimeframe ?? chartConfig.charts.chart3.interval)
      : focusableChartId === "ha-bottom" && focusedChart
        ? (focusedTimeframe ?? chartConfig.charts.chart3.interval)
        : haBottomSyncs
          ? (selectedTimeframe ?? chartConfig.charts.chart3.interval)
          : chartConfig.charts.chart3.interval;

  const isSynchronized = selectedTimeframe !== null && maximizedChart === null;

  const activeTimeframeInTopBar =
    maximizedChart !== null
      ? singleTimeframe
      : focusedChart && focusableChartId !== null && expandedHaChart === null
        ? focusedTimeframe
        : selectedTimeframe;

  const intervalToSeconds = (tf: string): number => {
    const m = /^(\d+)([mhdw])$/i.exec(tf.trim());
    if (!m) return Number.MAX_SAFE_INTEGER;
    const n = Number(m[1]);
    const unit = m[2]!.toLowerCase();
    if (unit === "m") return n * 60;
    if (unit === "h") return n * 3600;
    if (unit === "d") return n * 86400;
    return n * 604800;
  };

  const priceLevelRank = (rawLabel: string): number => {
    const s = rawLabel.toLowerCase();
    if (/^\d{2}-\d{2}\s+(high|low)/i.test(rawLabel) || /(sydney|asia|frankfurt|london)/.test(s)) return 1; // 4H
    if (/previous day|25%|75%|monday/.test(s)) return 2; // 1D / Monday
    if (/weekend/.test(s)) return 3; // Weekend
    if (/previous week/.test(s)) return 4; // 1W
    return 5; // Custom Liquidity Pool
  };

  const activeAlertItems = [
    ...alertState.emas
      .map((a) => {
        const tf =
          a.interval ??
          (a.chartId === "main"
            ? chartConfig.charts.chart1.interval
            : a.chartId === "ha-top"
              ? chartConfig.charts.chart2.interval
              : chartConfig.charts.chart3.interval);
        const closedVal = closedEmaPrices[`${tf}-${a.period}`];
        return {
          id: a.id,
          tf,
          period: a.period,
          label: `${tf} ${a.period} EMA`,
          priceText: closedVal != null ? String(closedVal) : undefined,
          priceValue: closedVal,
          onCancel: () => handleCancelEmaAlertById(a.id),
        };
      })
      .sort((a, b) => intervalToSeconds(a.tf) - intervalToSeconds(b.tf) || a.period - b.period)
      .map(({ id, label, priceText, priceValue, onCancel }) => ({
        id,
        label,
        priceText,
        priceValue,
        onCancel,
      })),
    ...alertState.prices
      .map((a) => {
        const isPool = /^Price hits\s+/i.test(a.speechText) || /Liquidity Pool/i.test(a.speechText);
        const baseName =
          a.label ??
          (isPool
            ? "Liquidity Pool"
            : a.speechText.replace(/^Price touching\s+/i, ""));
        const rounded = Math.round(a.price);
        return {
          id: a.id,
          price: a.price,
          rank: priceLevelRank(baseName),
          label: baseName,
          priceText: String(rounded),
          priceValue: rounded,
          onCancel: () => handleCancelPriceAlert(a.price),
        };
      })
      .sort((a, b) => a.rank - b.rank || a.price - b.price)
      .map(({ id, label, priceText, priceValue, onCancel }) => ({
        id,
        label,
        priceText,
        priceValue,
        onCancel,
      })),
    ...(alertState.macro.cancelled
      ? []
      : [
          {
            id: "macro-wall",
            label: `MACRO (${alertState.macro.armedIds.length})`,
            hitText:
              alertState.macro.hitIds.length > 0
                ? alertState.macro.hitIds
                    .map((id) => MACRO_TARGETS.find((t) => t.id === id)?.label ?? id)
                    .map((lbl) => `${lbl} HIT`)
                    .join(" · ")
                : undefined,
            tone: "macro" as const,
            onCancel: cancelMacroAlerts,
          },
        ]),
    ...alertState.signals
      .map((s) => ({
        id: s.id,
        tf: s.interval,
        dirRank: s.direction === "long" ? 0 : 1,
        label: `${s.interval} ${s.direction.toUpperCase()} SIGNAL`,
        tone: s.direction,
        onCancel: () => handleCancelSignalById(s.id),
      }))
      .sort((a, b) => intervalToSeconds(a.tf) - intervalToSeconds(b.tf) || a.dirRank - b.dirRank)
      .map(({ id, label, tone, onCancel }) => ({ id, label, tone, onCancel })),
  ];

  const handleTakeScreenshot = useCallback(async () => {
    const mainEl = document.querySelector<HTMLElement>("main.page");
    if (!mainEl) return;

    try {
      const mainRect = mainEl.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;

      const masterCanvas = document.createElement("canvas");
      masterCanvas.width = Math.round(mainRect.width * dpr);
      masterCanvas.height = Math.round(mainRect.height * dpr);

      const ctx = masterCanvas.getContext("2d");
      if (!ctx) return;

      // Scale context to DPR so all drawing uses standard CSS pixels
      ctx.scale(dpr, dpr);

      // Background matching page
      ctx.fillStyle = "#131722";
      ctx.fillRect(0, 0, mainRect.width, mainRect.height);

      // Cells and their getters
      const cellConfigs = [
        { selector: ".chart-main", getter: rawScreenshotRef.current },
        { selector: ".chart-ha-top", getter: haTopScreenshotRef.current },
        { selector: ".chart-ha-bottom", getter: haBottomScreenshotRef.current },
      ];

      for (const { selector, getter } of cellConfigs) {
        const cell = mainEl.querySelector<HTMLElement>(selector);
        if (!cell) continue;

        const cellRect = cell.getBoundingClientRect();
        if (cellRect.width <= 0 || cellRect.height <= 0) continue;
        const cellX = cellRect.left - mainRect.left;
        const cellY = cellRect.top - mainRect.top;
        const cellW = cellRect.width;
        const cellH = cellRect.height;

        // Draw cell container (background, border, rounded corner clipping)
        ctx.save();
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(cellX, cellY, cellW, cellH, 4);
        } else {
          ctx.rect(cellX, cellY, cellW, cellH);
        }
        ctx.fillStyle = "#141823";
        ctx.fill();
        ctx.strokeStyle = "#202636";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.clip();

        // 1. Draw chart canvas
        let drawn = false;
        if (getter) {
          try {
            const chartCanvas = getter();
            if (chartCanvas && chartCanvas.width > 0 && chartCanvas.height > 0) {
              ctx.drawImage(chartCanvas, cellX, cellY, cellW, cellH);
              drawn = true;
            }
          } catch (e) {
            console.error("Screenshot capture error", e);
          }
        }

        // Fallback: draw all canvas elements in cell
        if (!drawn) {
          const canvases = cell.querySelectorAll<HTMLCanvasElement>("canvas");
          canvases.forEach((c) => {
            const cr = c.getBoundingClientRect();
            if (cr.width > 0 && cr.height > 0) {
              ctx.drawImage(c, cr.left - mainRect.left, cr.top - mainRect.top, cr.width, cr.height);
            }
          });
        }

        // 2. Draw cell header DOM overlay
        const cellHeader = cell.querySelector<HTMLElement>(".cell-header");
        if (cellHeader) {
          drawDomTreeToCanvas(cellHeader, ctx, mainRect);
        }

        ctx.restore();
      }

      // Draw global TZ dropdown badge
      const tzWrapper = document.querySelector<HTMLElement>(".global-tz-wrapper");
      if (tzWrapper) {
        drawDomTreeToCanvas(tzWrapper, ctx, mainRect);
      }

      // Export PNG and trigger immediate download
      masterCanvas.toBlob((blob) => {
        if (!blob) return;

        // Copy to clipboard if supported
        if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
          try {
            void navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          } catch { }
        }

        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, "0");
        const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}`;
        const filename = `BTCUSDT_${dateStr}.png`;

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }, 200);

        const targetChartId = maximizedChartRef.current ?? "main";
        pushChartToast(targetChartId, "snapshot", `Snapshot saved: ${filename}`, 2500);
      }, "image/png");
    } catch (err) {
      console.error("handleTakeScreenshot failed", err);
    }
  }, []);

  return (
    <>
      <TopBar
        symbol={symbol}
        onDateChange={onDateChange}
        toggles={toggles}
        onToggle={onToggle}
        activeSession={activeSession}
        onToggleSession={handleToggleSession}
        sessions={zones?.sessions ?? null}
        tz={tz}
        selectedTimeframe={activeTimeframeInTopBar}
        onTimeframeChange={handleTimeframeChange}
        customLevelsReady={customLevelsReady}
        customLevelsError={customLevelsError}
        onAddCustom={(price, color) => customLevelsRequest("POST", { price, color })}
        onClearCustom={() => customLevelsRequest("DELETE")}
        beep5mEnabled={beep5mEnabled}
        onToggleBeep5m={toggleBeep5m}
        onTakeScreenshot={handleTakeScreenshot}
        externalDate={replayUtcDate}
      />
      <main className={`page${switchedLayout ? " switched" : ""}${maximizedChart ? ` maximized-${maximizedChart}` : ""}`}>
        <div
          className="cell chart-main"
          onPointerEnter={() => { activeChartRef.current = "main"; }}
          onPointerDown={() => { activeChartRef.current = "main"; }}
        >
          <Chart
            key={`raw-${symbol}-${rawInterval}-${isSynchronized && mainSyncs}`}
            symbol={symbol}
            interval={rawInterval}
            heikin={mainHeikin}
            emas={ALL_EMAS}
            defaultEmaOff={getEmaOff(chartConfig.charts.chart1.emas)}
            allowFootprint={false}
            defaultFootprintEnabled={false}
            allowLevelToggle={false}
            allowHtfEma={true}
            allowedHtfKeys={[
              "15m200",
              "1h200",
              // "4h200", // Hidden for now — uncomment to show 4h 200 EMA toggle on 5m
            ]}
            htfEnabled={htfEnabled}
            onHtfEnabledChange={handleHtfEnabledChange}
            levelsEnabled={levelsEnabledMain}
            onLevelsEnabledChange={setLevelsEnabledMain}
            tz={tz}
            zones={zones}
            lineToggles={toggles}
            activeSession={activeSession}
            customLevels={customLevels}
            onDeleteCustomLevel={onDeleteCustomLevel}
            onEditCustomLevel={onEditCustomLevel}
            onChartDoubleClick={() => handleChartDoubleClick("main")}
            isMaximized={maximizedChart === "main"}
            onToggleMaximize={() => handleToggleMaximize("main")}
            onRegisterScreenshot={(fn) => { rawScreenshotRef.current = fn; }}
            registerTimeScale={isSynchronized && mainSyncs ? registerLinkedTime : undefined}
            siblingScales={isSynchronized && mainSyncs ? linkedTimeScales : undefined}
            linkedCrosshairId="raw"
            registerLinkedCrosshair={registerLinkedCrosshair}
            onLinkedCrosshair={syncLinkedCrosshair}
            registerResetView={(fn) => { rawResetViewRef.current = fn; }}
            onResetView={isSynchronized && mainSyncs ? () => resetSyncedSiblings("main") : undefined}
            onResetAllScales={resetAllScales}
            onToggleInverseAll={toggleInverseAll}
            emaAlerts={alertState.emas.filter(
              (a) =>
                a.chartId === "main" &&
                (!a.interval || a.interval === rawInterval || a.interval === "15m" || a.interval === "1h" || a.interval === "4h"),
            )}
            priceAlerts={alertState.prices}
            allowPriceAlerts={true}
            onSetEmaAlert={(period, emaInterval) => handleSetEmaAlert("main", emaInterval ?? rawInterval, period)}
            onCancelEmaAlert={(period, emaInterval) => handleCancelEmaAlert("main", emaInterval ?? rawInterval, period)}
            onSetPriceAlert={handleSetPriceAlert}
            onCancelPriceAlert={handleCancelPriceAlert}
            onAlertTriggered={handleAlertTriggered}
            signalAlert={alertState.signals.find((s) => s.interval === rawInterval) ?? null}
            onCycleSignal={(barTime) => handleCycleSignal(rawInterval, barTime)}
            activeAlertItems={activeAlertItems}
            inverted={invertedCharts}
            scaleMargin={maximizedChart === "main" ? 0.08 : 0.2}
            isExtended={maximizedChart === "main"}
            onToggleExtend={() => handleToggleMaximize("main")}
            isLayoutSwapped={switchedLayout !== (chartConfig.charts.chart1.position === "right")}
            onToggleSwapLayout={maximizedChart === null ? toggleLayout : undefined}
            onCopyToast={(price) => pushChartToast("main", "copy", price, 3000)}
            onClosedEmasUpdate={handleClosedEmasUpdate}
            replayTimestampSec={replayTimestampSec}
            onExitReplay={exitReplayMode}
            onJumpReplayTimestamp={jumpReplayToTimestamp}
            hoverPriceScaleLabels={Boolean(chartConfig.defaultLayout.hoverPriceScaleLabels)}
          />
          {renderReplayStepper(rawInterval)}
          {chartToasts.some((t) => t.chartId === "main") && (
            <div
              className="copy-toast-stack"
              style={replayTimestampSec !== null ? { bottom: "68px" } : undefined}
              role="status"
            >
              {chartToasts
                .filter((t) => t.chartId === "main")
                .map((toast) => (
                  <div key={toast.id} className={toast.kind === "snapshot" ? "screenshot-toast" : "copy-toast"}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    {toast.kind === "snapshot" ? (
                      <span>{toast.text}</span>
                    ) : (
                      <span>
                        Successfully copied <strong>{toast.text}</strong> to the clipboard
                      </span>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
        <div
          className={`cell chart-ha-top ${chartConfig.charts.chart2.position === "bottom" ? "pos-bottom" : "pos-top"}${expandedHaChart === "ha-top" ? " expanded-ha" : expandedHaChart === "ha-bottom" ? " collapsed-ha" : ""
            }`}
          onPointerEnter={() => { activeChartRef.current = "ha-top"; }}
          onPointerDown={() => { activeChartRef.current = "ha-top"; }}
        >
          <Chart
            key={`ha-top-${symbol}-${topHaInterval}-${isSynchronized && haTopSyncs}`}
            symbol={symbol}
            interval={topHaInterval}
            heikin={
              focusableChartId === "ha-top"
                ? focusedChartHeikin
                : syncedHaId === "ha-top"
                  ? syncedHaHeikin
                  : chartConfig.charts.chart2.heikin
            }
            emas={ALL_EMAS}
            defaultEmaOff={getEmaOff(chartConfig.charts.chart2.emas)}
            allowFootprint={false}
            defaultFootprintEnabled={false}
            allowHtfEma={true}
            allowedHtfKeys={["15m200", "1h200"]}
            htfEnabled={htfEnabled3m}
            onHtfEnabledChange={handleHtfEnabled3mChange}
            levelsEnabled={levelsEnabledHaTop}
            onLevelsEnabledChange={setLevelsEnabledHaTop}
            tz={tz}
            zones={zones}
            lineToggles={toggles}
            activeSession={activeSession}
            customLevels={customLevels}
            onDeleteCustomLevel={onDeleteCustomLevel}
            onEditCustomLevel={onEditCustomLevel}
            onChartDoubleClick={() => handleChartDoubleClick("ha-top")}
            isMaximized={maximizedChart === "ha-top"}
            onToggleMaximize={() => handleToggleMaximize("ha-top")}
            onRegisterScreenshot={(fn) => { haTopScreenshotRef.current = fn; }}
            registerTimeScale={isSynchronized && haTopSyncs ? registerLinkedTime : undefined}
            siblingScales={isSynchronized && haTopSyncs ? linkedTimeScales : undefined}
            linkedCrosshairId="heikin"
            registerLinkedCrosshair={registerLinkedCrosshair}
            onLinkedCrosshair={syncLinkedCrosshair}
            registerResetView={(fn) => { haTopResetViewRef.current = fn; }}
            onResetView={isSynchronized && haTopSyncs ? () => resetSyncedSiblings("ha-top") : undefined}
            onResetAllScales={resetAllScales}
            onToggleInverseAll={toggleInverseAll}
            isFocused={focusableChartId === "ha-top" ? focusedChart : undefined}
            onToggleFocus={focusableChartId === "ha-top" ? handleToggleFocus : undefined}
            emaAlerts={alertState.emas.filter((a) => a.chartId === "ha-top" && (!a.interval || a.interval === topHaInterval))}
            onSetEmaAlert={(period) => handleSetEmaAlert("ha-top", topHaInterval, period)}
            onCancelEmaAlert={(period) => handleCancelEmaAlert("ha-top", topHaInterval, period)}
            onAlertTriggered={handleAlertTriggered}
            signalAlert={alertState.signals.find((s) => s.interval === topHaInterval) ?? null}
            onCycleSignal={(barTime) => handleCycleSignal(topHaInterval, barTime)}
            inverted={invertedCharts}
            scaleMargin={expandedHaChart === "ha-top" ? 0.2 : 0.08}
            isExtended={
              syncedHaId === "ha-top"
                ? expandedHaChart === "ha-top"
                : maximizedChart === "ha-top"
            }
            onToggleExtend={
              syncedHaId === "ha-top"
                ? handleToggleExtend
                : focusableChartId === "ha-top"
                  ? () => handleToggleMaximize("ha-top")
                  : undefined
            }
            onCopyToast={(price) => pushChartToast("ha-top", "copy", price, 3000)}
            onClosedEmasUpdate={handleClosedEmasUpdate}
            replayTimestampSec={replayTimestampSec}
            onExitReplay={exitReplayMode}
            onJumpReplayTimestamp={jumpReplayToTimestamp}
            hoverPriceScaleLabels={Boolean(chartConfig.defaultLayout.hoverPriceScaleLabels)}
          />
          {renderReplayStepper(topHaInterval)}
          {chartToasts.some((t) => t.chartId === "ha-top") && (
            <div
              className="copy-toast-stack"
              style={replayTimestampSec !== null ? { bottom: "68px" } : undefined}
              role="status"
            >
              {chartToasts
                .filter((t) => t.chartId === "ha-top")
                .map((toast) => (
                  <div key={toast.id} className={toast.kind === "snapshot" ? "screenshot-toast" : "copy-toast"}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    {toast.kind === "snapshot" ? (
                      <span>{toast.text}</span>
                    ) : (
                      <span>
                        Successfully copied <strong>{toast.text}</strong> to the clipboard
                      </span>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
        <div
          className={`cell chart-ha-bottom ${chartConfig.charts.chart3.position === "top" ? "pos-top" : "pos-bottom"}${expandedHaChart === "ha-bottom" ? " expanded-ha" : expandedHaChart === "ha-top" ? " collapsed-ha" : ""
            }`}
          onPointerEnter={() => { activeChartRef.current = "ha-bottom"; }}
          onPointerDown={() => { activeChartRef.current = "ha-bottom"; }}
        >
          <Chart
            key={`ha-bottom-${symbol}-${haBottomInterval}-${isSynchronized && haBottomSyncs}`}
            symbol={symbol}
            interval={haBottomInterval}
            heikin={
              focusableChartId === "ha-bottom"
                ? focusedChartHeikin
                : syncedHaId === "ha-bottom"
                  ? syncedHaHeikin
                  : chartConfig.charts.chart3.heikin
            }
            emas={ALL_EMAS}
            defaultEmaOff={getEmaOff(chartConfig.charts.chart3.emas)}
            allowFootprint={false}
            defaultFootprintEnabled={false}
            levelsEnabled={levelsEnabledHaBottom}
            onLevelsEnabledChange={setLevelsEnabledHaBottom}
            tz={tz}
            zones={zones}
            lineToggles={toggles}
            activeSession={activeSession}
            customLevels={customLevels}
            onDeleteCustomLevel={onDeleteCustomLevel}
            onEditCustomLevel={onEditCustomLevel}
            onChartDoubleClick={() => handleChartDoubleClick("ha-bottom")}
            isMaximized={maximizedChart === "ha-bottom"}
            onToggleMaximize={() => handleToggleMaximize("ha-bottom")}
            onRegisterScreenshot={(fn) => { haBottomScreenshotRef.current = fn; }}
            registerTimeScale={isSynchronized && haBottomSyncs ? registerLinkedTime : undefined}
            siblingScales={isSynchronized && haBottomSyncs ? linkedTimeScales : undefined}
            linkedCrosshairId="heikin-bottom"
            registerLinkedCrosshair={registerLinkedCrosshair}
            onLinkedCrosshair={syncLinkedCrosshair}
            registerResetView={(fn) => { haBottomResetViewRef.current = fn; }}
            onResetView={isSynchronized && haBottomSyncs ? () => resetSyncedSiblings("ha-bottom") : undefined}
            onResetAllScales={resetAllScales}
            onToggleInverseAll={toggleInverseAll}
            isFocused={focusableChartId === "ha-bottom" ? focusedChart : undefined}
            onToggleFocus={focusableChartId === "ha-bottom" ? handleToggleFocus : undefined}
            emaAlerts={alertState.emas.filter((a) => a.chartId === "ha-bottom" && (!a.interval || a.interval === haBottomInterval))}
            onSetEmaAlert={(period) => handleSetEmaAlert("ha-bottom", haBottomInterval, period)}
            onCancelEmaAlert={(period) => handleCancelEmaAlert("ha-bottom", haBottomInterval, period)}
            onAlertTriggered={handleAlertTriggered}
            signalAlert={alertState.signals.find((s) => s.interval === haBottomInterval) ?? null}
            onCycleSignal={(barTime) => handleCycleSignal(haBottomInterval, barTime)}
            inverted={invertedCharts}
            scaleMargin={expandedHaChart === "ha-bottom" ? 0.2 : 0.08}
            isExtended={
              syncedHaId === "ha-bottom"
                ? expandedHaChart === "ha-bottom"
                : maximizedChart === "ha-bottom"
            }
            onToggleExtend={
              syncedHaId === "ha-bottom"
                ? handleToggleExtend
                : focusableChartId === "ha-bottom"
                  ? () => handleToggleMaximize("ha-bottom")
                  : undefined
            }
            onCopyToast={(price) => pushChartToast("ha-bottom", "copy", price, 3000)}
            onClosedEmasUpdate={handleClosedEmasUpdate}
            replayTimestampSec={replayTimestampSec}
            onExitReplay={exitReplayMode}
            onJumpReplayTimestamp={jumpReplayToTimestamp}
            hoverPriceScaleLabels={Boolean(chartConfig.defaultLayout.hoverPriceScaleLabels)}
          />
          {renderReplayStepper(haBottomInterval)}
          {chartToasts.some((t) => t.chartId === "ha-bottom") && (
            <div
              className="copy-toast-stack"
              style={replayTimestampSec !== null ? { bottom: "68px" } : undefined}
              role="status"
            >
              {chartToasts
                .filter((t) => t.chartId === "ha-bottom")
                .map((toast) => (
                  <div key={toast.id} className={toast.kind === "snapshot" ? "screenshot-toast" : "copy-toast"}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    {toast.kind === "snapshot" ? (
                      <span>{toast.text}</span>
                    ) : (
                      <span>
                        Successfully copied <strong>{toast.text}</strong> to the clipboard
                      </span>
                    )}
                  </div>
                ))}
            </div>
          )}
        </div>
      </main>

      {/* Global TZ dropdown in bottom-right corner (under price scale) */}
      <div className="global-tz-wrapper">
        <select
          className="global-tz-select"
          value={tz}
          onChange={(e) => setTz(Number(e.target.value) as TzOffset)}
          title="Display timezone (all charts)"
        >
          <option value={0}>UTC</option>
          <option value={4}>UTC+4</option>
          <option value={8}>UTC+8</option>
        </select>
      </div>

      {replayModalOpen && (
        <div
          className="replay-modal-backdrop"
          onClick={() => setReplayModalOpen(false)}
        >
          <form
            className="replay-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              handleReplaySubmit(replayInput);
            }}
          >
            <div className="replay-input-wrap">
              <div className="replay-modal-ghost" aria-hidden="true">
                <span style={{ visibility: "hidden" }}>{replayInput}</span>
                <span className="replay-modal-ghost-rest">
                  {"BTCUSDT_20YY-MM-DD_HH-MM".slice(replayInput.length)}
                </span>
              </div>
              <input
                ref={replayInputRef}
                type="text"
                className="replay-modal-input"
                value={replayInput}
                onChange={(e) => {
                  let next = e.target.value;
                  if (next.length === replayInput.length + 1) {
                    if (/^[A-Z0-9]+_\d{4}$/i.test(next)) next += "-";
                    else if (/^[A-Z0-9]+_\d{4}-\d{2}$/i.test(next)) next += "-";
                    else if (/^[A-Z0-9]+_\d{4}-\d{2}-\d{2}$/i.test(next)) next += "_";
                    else if (/^[A-Z0-9]+_\d{4}-\d{2}-\d{2}_\d{2}$/i.test(next)) next += "-";
                  }
                  setReplayInput(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Tab") {
                    e.preventDefault();
                    if (replayInput.length < "BTCUSDT_202".length) {
                      setReplayInput("BTCUSDT_202");
                    }
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setReplayModalOpen(false);
                  }
                }}
                aria-label="Jump to screenshot timestamp"
              />
            </div>
            <span className="replay-modal-hint">
              Enter screenshot name to jump back, or blank/invalid to reset to live
            </span>
          </form>
        </div>
      )}
    </>
  );
}
