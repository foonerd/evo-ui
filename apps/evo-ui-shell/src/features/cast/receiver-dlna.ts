// The DLNA / UPnP renderer on shelf audio.receiver. Pure: no preact, no
// socket.
//
// The renderer plugin answers three verbs: receiver.dlna.get_state (no
// capability), receiver.dlna.enable and receiver.dlna.disable (both
// write:network_admin, with the household policy as the door on top).
// None takes a payload beyond the version. Each answers
// { v, state: Envelope }, and the subject audio_receiver_dlna carries the
// same Envelope. The renderer is off until the operator turns it on.

export const RECEIVER_SHELF = "audio.receiver";

export const RECEIVER_DLNA_VERBS = {
  getState: "receiver.dlna.get_state",
  enable: "receiver.dlna.enable",
  disable: "receiver.dlna.disable"
} as const;

export const RECEIVER_DLNA_PAYLOAD = { v: 1 } as const;

export const RECEIVER_DLNA_SUBJECT = "audio_receiver_dlna";

/** Where the renderer stands, in the device's own words. */
export type ReceiverDlnaPhase = "disabled" | "starting" | "advertising" | "degraded";

const PHASES: ReadonlySet<string> = new Set(["disabled", "starting", "advertising", "degraded"]);

export interface ReceiverDlnaState {
  phase: ReceiverDlnaPhase;
  /** The device's reason code when degraded, else null. */
  reason: string | null;
  /** The operator switch. */
  enabled: boolean;
  /** The name controllers show, or null when the device gave none. */
  friendlyName: string | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Decode the Envelope; null for anything that is not one. */
export function decodeReceiverDlnaEnvelope(raw: unknown): ReceiverDlnaState | null {
  if (!isObject(raw)) return null;
  const phase = raw["state"];
  const enabled = raw["enabled"];
  if (typeof phase !== "string" || !PHASES.has(phase) || typeof enabled !== "boolean") {
    return null;
  }
  const reason = raw["reason"];
  const name = raw["friendly_name"];
  return {
    phase: phase as ReceiverDlnaPhase,
    reason: typeof reason === "string" && reason.length > 0 ? reason : null,
    enabled,
    friendlyName: typeof name === "string" && name.length > 0 ? name : null
  };
}

/** Decode a verb answer: { v, state: Envelope }. */
export function decodeReceiverDlnaAnswer(raw: unknown): ReceiverDlnaState | null {
  if (!isObject(raw)) return null;
  return decodeReceiverDlnaEnvelope(raw["state"]);
}

/** Decode one happening frame; null when it is not this subject's. */
export function decodeReceiverDlnaHappening(raw: unknown): ReceiverDlnaState | null {
  if (!isObject(raw)) return null;
  const frame = isObject(raw["happening"]) ? raw["happening"] : raw;
  if (frame["type"] !== "subject_state_changed") return null;
  if (frame["subject_type"] !== RECEIVER_DLNA_SUBJECT) return null;
  return decodeReceiverDlnaEnvelope(frame["new_state"]);
}

/** The one verb a press sends: the one that flips the operator switch
 *  the device reported. */
export function receiverDlnaVerbFor(enabledNow: boolean): string {
  return enabledNow ? RECEIVER_DLNA_VERBS.disable : RECEIVER_DLNA_VERBS.enable;
}
