// ---------------------------------------------------------------------------
// Alert persistence & TTS speech
// ---------------------------------------------------------------------------

export interface EmaAlert {
  id: string;
  kind: "ema";
  chartId: "main" | "ha-top" | "ha-bottom";
  interval?: string;
  period: number;
  speechText: string;
}

export interface PriceAlert {
  id: string;
  kind: "price";
  price: number;
  label?: string;
  speechText: string;
}

export type SignalDirection = "long" | "short";

export interface SignalAlert {
  id: string;
  kind: "signal";
  chartId?: "main" | "ha-top" | "ha-bottom";
  interval: string;
  direction: SignalDirection;
  armedAtBarTime: number;
  speechText: string;
}

export interface MacroTarget {
  id: string;
  interval: "15m" | "1h" | "4h" | "1d";
  period: 50 | 200;
  label: string;
  speechText: string;
}

export const MACRO_TARGETS: MacroTarget[] = [
  { id: "15m-200", interval: "15m", period: 200, label: "15m 200 EMA", speechText: "15 minute touching 200 E. M. A." },
  { id: "1h-200", interval: "1h", period: 200, label: "1h 200 EMA", speechText: "1 hour touching 200 E. M. A." },
  { id: "4h-200", interval: "4h", period: 200, label: "4h 200 EMA", speechText: "4 hour touching 200 E. M. A." },
  { id: "1d-50", interval: "1d", period: 50, label: "1d 50 EMA", speechText: "1 day touching 50 E. M. A." },
  { id: "1d-200", interval: "1d", period: 200, label: "1d 200 EMA", speechText: "1 day touching 200 E. M. A." },
];

export interface MacroAlertState {
  bucket4h: number;
  armedIds: string[];
  hitIds: string[];
  cancelled: boolean;
}

export type ChartAlert = EmaAlert | PriceAlert | SignalAlert;

export interface AlertState {
  emas: EmaAlert[];
  prices: PriceAlert[];
  signals: SignalAlert[];
  macro: MacroAlertState;
}

const STORAGE_KEY = "fuck-your-chart:alerts:v1";

function utcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function current4hBucket(): number {
  return Math.floor(Date.now() / (4 * 3600 * 1000));
}

export function defaultMacroState(bucket4h = current4hBucket()): MacroAlertState {
  return {
    bucket4h,
    armedIds: MACRO_TARGETS.map((t) => t.id),
    hitIds: [],
    cancelled: false,
  };
}

export function cancelledMacroState(bucket4h = current4hBucket()): MacroAlertState {
  return {
    bucket4h,
    armedIds: [],
    hitIds: [],
    cancelled: true,
  };
}

export function emptyAlertState(): AlertState {
  return { emas: [], prices: [], signals: [], macro: defaultMacroState() };
}

export function loadAlertState(): AlertState {
  if (typeof window === "undefined") return emptyAlertState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyAlertState();
    const parsed = JSON.parse(raw) as Partial<AlertState> & { utcDate?: string };
    if (parsed.utcDate && parsed.utcDate !== utcDateKey()) {
      window.localStorage.removeItem(STORAGE_KEY);
      return emptyAlertState();
    }
    const bucket = current4hBucket();
    const savedMacro = parsed.macro;
    const macro: MacroAlertState =
      savedMacro && savedMacro.bucket4h === bucket
        ? {
            bucket4h: bucket,
            armedIds: Array.isArray(savedMacro.armedIds) ? savedMacro.armedIds : [],
            hitIds: Array.isArray(savedMacro.hitIds) ? savedMacro.hitIds : [],
            cancelled: Boolean(savedMacro.cancelled),
          }
        : defaultMacroState(bucket);
    return {
      emas: Array.isArray(parsed.emas) ? parsed.emas : [],
      prices: Array.isArray(parsed.prices) ? parsed.prices : [],
      signals: Array.isArray(parsed.signals) ? parsed.signals : [],
      macro,
    };
  } catch {
    return emptyAlertState();
  }
}

export function saveAlertState(state: AlertState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ utcDate: utcDateKey(), ...state }),
    );
  } catch {}
}

// ---------------------------------------------------------------------------
// Text-to-speech — tries to pick a natural-sounding female voice
// ---------------------------------------------------------------------------

const PREFERRED_VOICES = [
  "Google US English",
  "Microsoft Jenny Online (Natural)",
  "Microsoft Aria Online (Natural)",
  "Microsoft Jenny",
  "Microsoft Zira Desktop",
  "Microsoft Zira",
  "Samantha",
  "Victoria",
  "Allison",
  "Ava",
];

function pickUsEnglishVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  for (const name of PREFERRED_VOICES) {
    const v = voices.find((v) => v.name === name || v.name.startsWith(name));
    if (v) return v;
  }
  const usFemale = voices.find(
    (v) => v.lang.toLowerCase() === "en-us" && v.name.toLowerCase().includes("female"),
  );
  if (usFemale) return usFemale;
  const usAny = voices.find((v) => v.lang.toLowerCase() === "en-us");
  if (usAny) return usAny;
  const enAny = voices.find((v) => v.lang.toLowerCase().startsWith("en"));
  return enAny ?? voices[0] ?? null;
}

export function speakAlertText(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

  const doSpeak = () => {
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel(); // stop any ongoing speech
    }
    if (synth.paused) {
      synth.resume();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "en-US";
    const voice = pickUsEnglishVoice();
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang || "en-US";
    }
    utterance.rate = 0.95;
    utterance.pitch = 1.05;
    utterance.volume = 1.0;
    synth.speak(utterance);
  };

  if (window.speechSynthesis.getVoices().length > 0) {
    doSpeak();
  } else {
    // Voices haven't loaded yet — wait for the event
    window.speechSynthesis.addEventListener("voiceschanged", doSpeak, { once: true });
  }
}
