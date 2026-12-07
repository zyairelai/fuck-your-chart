"use client";

/**
 * Top bar — date stepper + calendar modal (ported from bitcoin-history).
 * < DATE > arrows step the selected date by one trading day.
 * The selected date is the reference day for drawing horizontal levels.
 * It does not freeze or jump the live chart period.
 */

import React, { useEffect, useRef, useState } from "react";
import { CUSTOM_LEVEL_COLORS, type CustomLevelColor, type LineToggles, type SessionKey, type TzOffset } from "./Chart";

const SESSION_BUTTONS: { key: SessionKey; name: string; utcStartHour: number }[] = [
  { key: "sydney", name: "Sydney", utcStartHour: 20 },
  { key: "asia", name: "Asia", utcStartHour: 0 },
  { key: "frankfurt", name: "Frankfurt", utcStartHour: 4 },
  { key: "london", name: "London", utcStartHour: 8 },
];

function formatSessionLabel(utcStartHour: number, tz: TzOffset): string {
  const start = (utcStartHour + tz + 24) % 24;
  const end = (start + 4) % 24;
  return `${String(start).padStart(2, "0")}-${String(end).padStart(2, "0")}`;
}

const CUSTOM_COLORS: Record<CustomLevelColor, string> = CUSTOM_LEVEL_COLORS;

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayName(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  return DAY_NAMES[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!;
}

/** Step a YYYY-MM-DD date by +1 or -1 calendar days (no weekend skip — crypto trades every day). */
function stepDay(dateStr: string, delta: number): string | null {
  const [y, m, d] = dateStr.split("-").map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const now = new Date();
  if (dt > now) return null; // don't go into the future
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const rd = String(dt.getUTCDate()).padStart(2, "0");
  return `${ry}-${rm}-${rd}`;
}

export const TIMEFRAMES = [
  { label: "1m", value: "1m" },
  { label: "3m", value: "3m" },
  { label: "5m", value: "5m" },
  { label: "15m", value: "15m" },
  { label: "1h", value: "1h" },
  { label: "4h", value: "4h" },
  { label: "1D", value: "1d" },
] as const;

function roundPrice(n: number): number {
  return Math.round(n * 2) / 2;
}

interface Props {
  symbol?: string;
  /** Calendar date is the reference day for drawing levels — not the chart window. */
  onDateChange: (date: string) => void;
  toggles: LineToggles;
  onToggle: (key: keyof LineToggles) => void;
  activeSession: SessionKey | null;
  onToggleSession: (session: SessionKey) => void;
  sessions?: Record<SessionKey, { high: number; low: number } | null> | null;
  tz?: TzOffset;
  selectedTimeframe?: string | null;
  onTimeframeChange: (tf: string | null) => void;
  customLevelsReady: boolean;
  customLevelsError: string | null;
  onAddCustom: (price: number, color: CustomLevelColor) => Promise<void>;
  onClearCustom: () => Promise<void>;
  beep5mEnabled?: boolean;
  onToggleBeep5m?: () => void;
  onTakeScreenshot?: () => void;
}

export default function TopBar({
  symbol = "BTCUSDT",
  onDateChange,
  toggles,
  onToggle,
  activeSession,
  onToggleSession,
  sessions = null,
  tz = 8,
  selectedTimeframe = null,
  onTimeframeChange,
  customLevelsReady,
  customLevelsError,
  onAddCustom,
  onClearCustom,
  beep5mEnabled = false,
  onToggleBeep5m,
  onTakeScreenshot,
}: Props) {
  const [date, setDate] = useState(todayStr);
  const [calOpen, setCalOpen] = useState(false);
  const [calYear, setCalYear] = useState(() => new Date().getFullYear());
  const [calMonth, setCalMonth] = useState(() => new Date().getMonth());
  const boxRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const [customInput, setCustomInput] = useState("");
  const [customColor, setCustomColor] = useState<CustomLevelColor>("yellow");
  const [customActionError, setCustomActionError] = useState<string | null>(null);

  // Notify parent on mount and whenever date changes.
  useEffect(() => { onDateChange(date); }, [date, onDateChange]);

  // Update to today at midnight rollover.
  useEffect(() => {
    const now = new Date();
    const msUntilMidnight =
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime();
    const t = setTimeout(() => setDate(todayStr()), msUntilMidnight);
    return () => clearTimeout(t);
  }, []);

  // Close calendar on outside click.
  useEffect(() => {
    if (!calOpen) return;
    const handler = (e: MouseEvent) => {
      if (
        modalRef.current && !modalRef.current.contains(e.target as Node) &&
        boxRef.current && !boxRef.current.contains(e.target as Node)
      ) setCalOpen(false);
    };
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [calOpen]);

  const changeDate = (newDate: string | null) => {
    if (!newDate) return;
    setDate(newDate);
  };

  const openCalendar = (e: React.MouseEvent) => {
    e.stopPropagation();
    const [y, m] = date.split("-").map(Number) as [number, number];
    setCalYear(y);
    setCalMonth(m - 1);
    setCalOpen((v) => !v);
  };

  // Modal position below the date box.
  const getModalStyle = (): React.CSSProperties => {
    if (!boxRef.current) return { top: 50, left: 8 };
    const r = boxRef.current.getBoundingClientRect();
    const modalW = 250;
    let left = r.left + r.width / 2 - modalW / 2;
    if (left + modalW > window.innerWidth - 8) left = window.innerWidth - modalW - 8;
    if (left < 8) left = 8;
    return { top: r.bottom + 6, left };
  };

  const renderCalGrid = () => {
    const today = new Date();
    const firstDay = new Date(Date.UTC(calYear, calMonth, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(calYear, calMonth + 1, 0)).getUTCDate();
    const cells: React.ReactNode[] = [];

    for (let i = 0; i < firstDay; i++) {
      cells.push(<div key={`e${i}`} className="cal-day-cell empty" />);
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const dayObj = new Date(Date.UTC(calYear, calMonth, day));
      const ds = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const isFuture = dayObj > today;
      const isSelected = ds === date;
      let cls = "cal-day-cell";
      if (isFuture) cls += " disabled";
      else if (isSelected) cls += " selected";
      cells.push(
        <div
          key={ds}
          className={cls}
          onClick={isFuture ? undefined : (e) => { e.stopPropagation(); changeDate(ds); setCalOpen(false); }}
        >
          {day}
        </div>
      );
    }
    return cells;
  };

  const prevMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCalMonth((m) => { if (m === 0) { setCalYear((y) => y - 1); return 11; } return m - 1; });
  };
  const nextMonth = (e: React.MouseEvent) => {
    e.stopPropagation();
    const now = new Date();
    if (calYear === now.getFullYear() && calMonth === now.getMonth()) return;
    setCalMonth((m) => { if (m === 11) { setCalYear((y) => y + 1); return 0; } return m + 1; });
  };
  const isNextDisabled = () => {
    const now = new Date();
    return calYear === now.getFullYear() && calMonth === now.getMonth();
  };

  const prevDate = stepDay(date, -1);
  const nextDate = stepDay(date, +1);

  return (
    <header className="top-bar">
      {/* 5m Candle Alert Bell Toggle */}
      <button
        type="button"
        className={`topbar-bell-btn${beep5mEnabled ? " active" : " off"}`}
        title={
          beep5mEnabled
            ? "5m candle Alert: ON (rings every 5m) — Click to turn OFF"
            : "5m candle Alert: OFF — Click to turn ON"
        }
        onClick={onToggleBeep5m}
        aria-pressed={beep5mEnabled}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill={beep5mEnabled ? "currentColor" : "none"}
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
      </button>

      {/* Snapshot button: captures entire chart page without top bar */}
      <button
        type="button"
        className="camera-btn"
        title="Take screenshot"
        aria-label="Take screenshot"
        onClick={onTakeScreenshot}
      >
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
          <circle cx="12" cy="13" r="3" />
        </svg>
      </button>

      <div className="header-divider" />

      {/* Date stepper: < DATE > */}
      <div className="date-controls">
        <div className="date-stepper-container">
          <button
            className="date-stepper-btn"
            disabled={!prevDate}
            onClick={() => changeDate(prevDate)}
            title="Previous day"
          >{"<"}</button>

          <div
            className="date-box-wrapper"
            ref={boxRef}
            title="Click to open calendar"
            onClick={openCalendar}
          >
            <span className="date-dayname-text">{dayName(date)}</span>
            <span className="date-display-text">{date}</span>
          </div>

          <button
            className="date-stepper-btn"
            disabled={!nextDate}
            onClick={() => changeDate(nextDate)}
            title="Next day"
          >{">"}</button>
        </div>
      </div>

      {/* Calendar modal */}
      {calOpen && (
        <div
          className="calendar-modal"
          ref={modalRef}
          style={getModalStyle()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="cal-header">
            <button className="cal-nav-btn" onClick={prevMonth}>{"<"}</button>
            <span className="cal-title">{MONTH_NAMES[calMonth]} {calYear}</span>
            <button className="cal-nav-btn" onClick={nextMonth} disabled={isNextDisabled()}>{">"}</button>
          </div>
          <div className="cal-weekdays">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="cal-days-grid">
            {renderCalGrid()}
          </div>
        </div>
      )}

      <div className="header-divider" />

      {/* Timeframe toggle buttons: 3m 5m 15m 1h 4h 1D */}
      <div className="timeframe-group">
        {TIMEFRAMES.map(({ label, value }) => {
          const isActive = selectedTimeframe === value;
          return (
            <button
              key={value}
              type="button"
              className={`timeframe-btn${isActive ? " active" : ""}`}
              onClick={() => onTimeframeChange(isActive ? null : value)}
              title={isActive ? `Active: ${label} (Click to turn OFF)` : `Switch left charts to ${label}`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="header-divider" />
      <div className="top-bar-spacer" />
      <div className="header-divider" />

      <div className="level-toggles-group">
        <button
          type="button"
          className={`toggle-btn${toggles.weekend ? " active" : ""}`}
          title="Previous weekend high / low (white) and mid (dashed)"
          onClick={() => onToggle("weekend")}
        >
          Weekend
        </button>
        <button
          type="button"
          className={`toggle-btn${toggles.weekly ? " active" : ""}`}
          title="Previous week high / low (purple) and mid (dashed)"
          onClick={() => onToggle("weekly")}
        >
          PWHLM
        </button>
        <button
          type="button"
          className={`toggle-btn${toggles.monday ? " active" : ""}`}
          title="This week's Monday high / low (blue)"
          onClick={() => onToggle("monday")}
        >
          Monday
        </button>
        <button
          type="button"
          className={`toggle-btn${toggles.pdhlm ? " active" : ""}`}
          title="Previous day high / low (white) and mid (dashed)"
          onClick={() => onToggle("pdhlm")}
        >
          PDHLM
        </button>
        <button
          type="button"
          className={`toggle-btn${toggles.fibb ? " active" : ""}`}
          title="Prev 1D 75% / 25% (yellow dotted)"
          onClick={() => onToggle("fibb")}
        >
          25% / 75%
        </button>
      </div>

      <div className="header-divider" />

      <div className="level-toggles-group">
        {SESSION_BUTTONS.map((s) => {
          const available = Boolean(sessions?.[s.key]);
          const isActive = available && activeSession === s.key;
          const label = formatSessionLabel(s.utcStartHour, tz);
          const tzText = tz === 0 ? "UTC" : `UTC+${tz}`;
          return (
            <button
              key={s.key}
              type="button"
              aria-disabled={!available}
              className={`toggle-btn${!available ? " session-unavailable" : isActive ? " active" : ""}`}
              title={
                available
                  ? `${s.name} (${label} ${tzText})`
                  : `🚫 ${s.name} (${label} ${tzText}) — Not yet printed`
              }
              onClick={() => {
                if (!available) return;
                onToggleSession(s.key);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="header-divider" />

      <form
        className="custom-level-group"
        onSubmit={(e) => {
          e.preventDefault();
          if (!customLevelsReady) return;
          const value = customInput.trim();
          if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value)) {
            setCustomInput("");
            return;
          }
          const n = Number(value);
          if (!Number.isFinite(n) || n <= 0) {
            setCustomInput("");
            return;
          }
          setCustomActionError(null);
          void onAddCustom(roundPrice(n), customColor).catch((err: unknown) => {
            setCustomActionError(err instanceof Error ? err.message : "Could not add custom level");
          });
          setCustomInput("");
        }}
      >
        <details className="custom-color-picker">
          <summary
            className="custom-color-trigger"
            title={`Custom line color: ${customColor}`}
            aria-label={`Custom line color: ${customColor}`}
          >
            <span style={{ backgroundColor: CUSTOM_COLORS[customColor] }} />
          </summary>
          <div className="custom-color-menu">
            {(["red", "yellow", "green"] as const).map((color) => (
              <button
                key={color}
                type="button"
                className="custom-color-option"
                onClick={(event) => {
                  setCustomColor(color);
                  event.currentTarget.closest("details")?.removeAttribute("open");
                }}
              >
                <span style={{ backgroundColor: CUSTOM_COLORS[color] }} />
                {color.toUpperCase()}
              </button>
            ))}
          </div>
        </details>
        <input
          className="custom-level-input"
          value={customInput}
          disabled={!customLevelsReady}
          onChange={(e) => {
            const value = e.target.value;
            setCustomInput(/^\d*\.?\d*$/.test(value) ? value : "");
          }}
          placeholder="CUSTOM"
          inputMode="decimal"
          title={`Add a custom price level (${customColor})`}
        />
        <button type="submit" className="toggle-btn custom-add-btn" title="Add custom level" disabled={!customLevelsReady}>
          Add
        </button>
        <button
          type="button"
          className="trash-btn"
          title="Remove all custom levels"
          disabled={!customLevelsReady}
          onClick={() => {
            setCustomActionError(null);
            void onClearCustom().catch((err: unknown) => {
              setCustomActionError(err instanceof Error ? err.message : "Could not remove custom levels");
            });
          }}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
        </button>
        {(customLevelsError || customActionError) && (
          <span className="custom-level-error" role="alert">
            {customActionError ?? customLevelsError}
          </span>
        )}
      </form>
    </header>
  );
}