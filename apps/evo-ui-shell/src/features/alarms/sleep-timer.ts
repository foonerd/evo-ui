// sleep-timer - the sleep timer verbs on shelf audio.options, the set
// payload, the field parse, and the decoder for the read.
//
// One timer: after `seconds` the player fades the global volume to silence
// over `fade_ms` and pauses. Both are whole numbers, zero or greater;
// anything else is never sent, and there is no cap on the glass. Cancel is
// the two zeros and nothing else. The player keeps the timer in memory; it
// is not in the options settings. The read is its own verb,
// options.get_sleep_timer { v: 1 }: { v, armed, phase, seconds_remaining,
// fade_ms }, with armed false and the rest null when nothing is set, phase
// waiting while it counts down (the whole seconds to the fade, rounded up)
// and phase fading from the first fade step. This is not the between-track
// setting.

export const SLEEP_TIMER_SHELF = "audio.options";

export const SLEEP_TIMER_VERBS = {
  set: "options.set_sleep_timer",
  get: "options.get_sleep_timer"
} as const;

export const SLEEP_TIMER_READ_PAYLOAD = { v: 1 } as const;

export type SleepTimerPayload = { seconds: number; fade_ms: number };

/** Cancel: { seconds: 0, fade_ms: 0 } and nothing else. */
export const SLEEP_TIMER_CANCEL: Readonly<SleepTimerPayload> = Object.freeze({ seconds: 0, fade_ms: 0 });

function wholeAndNotNegative(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}

/** The payload, or null when either number is not a whole number zero
 *  or greater: nothing is sent. */
export function sleepTimerPayload(seconds: number, fadeMs: number): SleepTimerPayload | null {
  if (!wholeAndNotNegative(seconds) || !wholeAndNotNegative(fadeMs)) return null;
  return { seconds, fade_ms: fadeMs };
}

/** A field's text as a whole number zero or greater, or null - an empty
 *  field is not zero, and a sign, a point or an exponent is not whole. */
export function parseWholeNumber(raw: string): number | null {
  const s = raw.trim();
  if (!/^[0-9]+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** Where the timer stands, in the device's words. */
export type SleepTimerState =
  | { armed: false }
  | { armed: true; phase: "waiting" | "fading"; secondsRemaining: number; fadeMs: number };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function whole(v: unknown): v is number {
  return typeof v === "number" && wholeAndNotNegative(v);
}

/** The read answer, or null when it is not one. */
export function decodeSleepTimer(raw: unknown): SleepTimerState | null {
  if (!isObject(raw) || typeof raw["armed"] !== "boolean") return null;
  if (!raw["armed"]) return { armed: false };
  const phase = raw["phase"];
  const seconds = raw["seconds_remaining"];
  const fade = raw["fade_ms"];
  if ((phase !== "waiting" && phase !== "fading") || !whole(seconds) || !whole(fade)) return null;
  return { armed: true, phase, secondsRemaining: seconds, fadeMs: fade };
}

function two(n: number): string {
  return n < 10 ? "0" + String(n) : String(n);
}

/** Whole seconds as m:ss, or h:mm:ss from an hour. */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = s % 60;
  return h > 0 ? `${h}:${two(m)}:${two(rest)}` : `${m}:${two(rest)}`;
}
