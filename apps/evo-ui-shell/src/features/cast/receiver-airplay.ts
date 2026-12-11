// The AirPlay receiver on shelf audio.receiver. Pure: no preact, no socket.
//
// The receiver plugin answers three verbs: receiver.airplay.get_state (no
// scope), receiver.airplay.enable { v: 1, password? } and
// receiver.airplay.disable { v: 1 } (both write:network_admin, with the
// household policy as the door on top). Each answers { v, state: Envelope }
// and the subject audio_receiver_airplay carries the same Envelope:
// { v, state, reason?, enabled, friendly_name, port, open, session?,
// last_update_at_ms }. It is off until the operator turns it on. The
// pairing password is optional: without one the receiver is open to any
// device on the local network. The password is never part of the
// envelope, and nothing here keeps it.

export const AIRPLAY_SHELF = "audio.receiver";

export const AIRPLAY_VERBS = {
  getState: "receiver.airplay.get_state",
  enable: "receiver.airplay.enable",
  disable: "receiver.airplay.disable"
} as const;

export const AIRPLAY_SUBJECT = "audio_receiver_airplay";

export const AIRPLAY_DISABLE_PAYLOAD = { v: 1 } as const;

/** The longest pairing password the receiver takes, in characters. */
export const AIRPLAY_PASSWORD_MAX = 128;

/** Where the receiver stands, in the device's own words. */
export type AirplayPhase = "disabled" | "starting" | "advertising" | "session" | "degraded";

const PHASES: ReadonlySet<string> = new Set(["disabled", "starting", "advertising", "session", "degraded"]);

/** The reason codes the device gives when it is degraded. */
export const AIRPLAY_REASONS = [
  "avahi_unavailable",
  "loopback_unavailable",
  "port_bind_failed",
  "playback_refused",
  "capture_busy",
  "name_unavailable"
] as const;

export interface AirplayState {
  phase: AirplayPhase;
  /** The device's reason code when degraded, else null. */
  reason: string | null;
  /** The operator switch. */
  enabled: boolean;
  /** The name senders show (it may carry #N), or null when none. */
  friendlyName: string | null;
  /** True when no password is set: any device on the network may send. */
  open: boolean;
  /** The stream in progress, while there is one. */
  session: { peer: string; sinceMs: number } | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Decode the Envelope; null for anything that is not one. Only the
 *  fields above are carried - nothing else in an answer is kept. */
export function decodeAirplayEnvelope(raw: unknown): AirplayState | null {
  if (!isObject(raw)) return null;
  const phase = raw["state"];
  const enabled = raw["enabled"];
  const open = raw["open"];
  if (typeof phase !== "string" || !PHASES.has(phase) || typeof enabled !== "boolean" || typeof open !== "boolean") {
    return null;
  }
  const reason = raw["reason"];
  const name = raw["friendly_name"];
  const s = raw["session"];
  const session =
    isObject(s) && typeof s["peer"] === "string" && typeof s["since_ms"] === "number"
      ? { peer: s["peer"], sinceMs: s["since_ms"] }
      : null;
  return {
    phase: phase as AirplayPhase,
    reason: typeof reason === "string" && reason.length > 0 ? reason : null,
    enabled,
    friendlyName: typeof name === "string" && name.length > 0 ? name : null,
    open,
    session
  };
}

/** Decode a verb answer: { v, state: Envelope }. */
export function decodeAirplayAnswer(raw: unknown): AirplayState | null {
  if (!isObject(raw)) return null;
  return decodeAirplayEnvelope(raw["state"]);
}

/** Decode one happening frame; null when it is not this subject's. */
export function decodeAirplayHappening(raw: unknown): AirplayState | null {
  if (!isObject(raw)) return null;
  const frame = isObject(raw["happening"]) ? raw["happening"] : raw;
  if (frame["type"] !== "subject_state_changed") return null;
  if (frame["subject_type"] !== AIRPLAY_SUBJECT) return null;
  return decodeAirplayEnvelope(frame["new_state"]);
}

function printable(text: string): boolean {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c < 0xa0)) return false;
  }
  return true;
}

/** The enable payload: { v: 1 } when the password is empty (the receiver
 *  is open), { v: 1, password } for 1 to 128 printable characters as
 *  typed, or null - nothing is sent. */
export function airplayEnablePayload(password: string): { v: 1 } | { v: 1; password: string } | null {
  if (password.length === 0) return { v: 1 };
  if ([...password].length > AIRPLAY_PASSWORD_MAX || !printable(password)) return null;
  return { v: 1, password };
}

/** The line a known degraded reason paints, or null for one the glass does
 *  not know (painted with its code inside a sentence). */
export function airplayReasonKey(reason: string): string | null {
  return (AIRPLAY_REASONS as ReadonlyArray<string>).includes(reason) ? `cast.airplay.status.${reason}` : null;
}
