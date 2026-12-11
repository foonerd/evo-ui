// The Bluetooth sink on shelf audio.receiver. Pure: no preact, no socket.
//
// The sink plugin answers six verbs: receiver.bluetooth.get_state (no
// scope); enable, disable, start_pairing { v: 1, seconds? }, stop_pairing
// and forget_device { v: 1, address } (all write:network_admin, with the
// household policy as the door on top). Each answers { v, state: Envelope }
// and the subject audio_receiver_bluetooth carries the same Envelope. It is
// off until the operator turns it on. Enabling lets devices that are
// already paired connect; it never makes the device visible. Only a
// pairing window does that, opened on its own request, bounded by the
// Device (120 seconds unless asked otherwise, 300 at most), and closed on
// its own, on the first pairing, on stop_pairing and on disable. The glass
// asks for the Device's own window and keeps no pairing key: the stack
// holds them. While a connected phone says something of its own controls
// the envelope also carries remote (./bluetooth-remote.ts); it is carried
// only when the Device sends it.

import { decodeBluetoothRemote, type BluetoothRemote } from "./bluetooth-remote.ts";

export const BT_SHELF = "audio.receiver";

export const BT_VERBS = {
  getState: "receiver.bluetooth.get_state",
  enable: "receiver.bluetooth.enable",
  disable: "receiver.bluetooth.disable",
  startPairing: "receiver.bluetooth.start_pairing",
  stopPairing: "receiver.bluetooth.stop_pairing",
  forgetDevice: "receiver.bluetooth.forget_device"
} as const;

export const BT_SUBJECT = "audio_receiver_bluetooth";

export const BT_PAYLOAD = { v: 1 } as const;

/** The pairing window as the Device sets it: no length from the glass. */
export const BT_START_PAIRING_PAYLOAD = { v: 1 } as const;

/** Why a running sink is degraded. */
export const BT_REASONS = ["bluetooth_unavailable", "no_adapter", "adapter_blocked", "endpoint_refused"] as const;

/** Why a source that wants to play is not being taken. */
export const BT_BLOCKED = [
  "capture_busy",
  "playback_refused",
  "loopback_unavailable",
  "transport_refused",
  "unsupported_rate"
] as const;

export type BluetoothPhase = "disabled" | "starting" | "ready" | "pairing" | "connected" | "streaming" | "degraded";

const PHASES: ReadonlySet<string> = new Set(["disabled", "starting", "ready", "pairing", "connected", "streaming", "degraded"]);

export interface BluetoothDevice {
  address: string;
  name: string;
  paired: boolean;
  connected: boolean;
}

export interface BluetoothState {
  phase: BluetoothPhase;
  reason: string | null;
  enabled: boolean;
  friendlyName: string | null;
  /** Whether a radio is present (described only while the sink is on). */
  adapterPresent: boolean;
  /** When the open pairing window closes, else null. */
  pairingUntilMs: number | null;
  /** The source being played, else null. */
  streaming: { address: string; name: string; sinceMs: number } | null;
  /** Why a source that wants to play is not taken, else null. */
  blocked: string | null;
  /** The devices the stack knows; empty while off or degraded. */
  devices: BluetoothDevice[];
  /** The connected phone's own controls, only while the Device sends
   *  them; absent otherwise, as on the wire. */
  remote?: BluetoothRemote;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** Decode the Envelope; null for anything that is not one. Only the
 *  fields above are carried. */
export function decodeBluetoothEnvelope(raw: unknown): BluetoothState | null {
  if (!isObject(raw)) return null;
  const phase = raw["state"];
  const enabled = raw["enabled"];
  const devicesRaw = raw["devices"];
  if (typeof phase !== "string" || !PHASES.has(phase) || typeof enabled !== "boolean" || !Array.isArray(devicesRaw)) {
    return null;
  }
  const devices: BluetoothDevice[] = [];
  for (const d of devicesRaw) {
    if (!isObject(d)) continue;
    const address = text(d["address"]);
    if (address === null || typeof d["paired"] !== "boolean" || typeof d["connected"] !== "boolean") continue;
    devices.push({ address, name: text(d["name"]) ?? address, paired: d["paired"], connected: d["connected"] });
  }
  const adapter = raw["adapter"];
  const pairing = raw["pairing"];
  const s = raw["streaming"];
  const sd = isObject(s) && isObject(s["device"]) ? s["device"] : null;
  const remote = decodeBluetoothRemote(raw["remote"]);
  return {
    phase: phase as BluetoothPhase,
    reason: text(raw["reason"]),
    enabled,
    friendlyName: text(raw["friendly_name"]),
    adapterPresent: isObject(adapter) && adapter["present"] === true,
    pairingUntilMs: isObject(pairing) && typeof pairing["until_ms"] === "number" ? pairing["until_ms"] : null,
    streaming:
      sd !== null && text(sd["address"]) !== null && isObject(s) && typeof s["since_ms"] === "number"
        ? { address: text(sd["address"]) as string, name: text(sd["name"]) ?? (text(sd["address"]) as string), sinceMs: s["since_ms"] }
        : null,
    blocked: text(raw["blocked"]),
    devices,
    ...(remote !== null ? { remote } : {})
  };
}

/** Decode a verb answer: { v, state: Envelope }. */
export function decodeBluetoothAnswer(raw: unknown): BluetoothState | null {
  if (!isObject(raw)) return null;
  return decodeBluetoothEnvelope(raw["state"]);
}

/** Decode one happening frame; null when it is not this subject's. */
export function decodeBluetoothHappening(raw: unknown): BluetoothState | null {
  if (!isObject(raw)) return null;
  const frame = isObject(raw["happening"]) ? raw["happening"] : raw;
  if (frame["type"] !== "subject_state_changed") return null;
  if (frame["subject_type"] !== BT_SUBJECT) return null;
  return decodeBluetoothEnvelope(frame["new_state"]);
}

const ADDRESS_RE = /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/;

/** The forget payload: the address of a paired device the Device listed,
 *  or null - nothing is sent. */
export function forgetDevicePayload(address: string, state: BluetoothState | null): { v: 1; address: string } | null {
  if (state === null || !ADDRESS_RE.test(address)) return null;
  const known = state.devices.find((d) => d.address === address);
  if (known === undefined || !known.paired) return null;
  return { v: 1, address };
}

/** Whether a pairing window may be asked for: only while the sink runs and
 *  no window is open (an open one is closed, not reopened, from here). */
export function canPair(state: BluetoothState | null): boolean {
  return state !== null && (state.phase === "ready" || state.phase === "connected" || state.phase === "streaming");
}

/** The line a known degraded reason paints, else null. */
export function bluetoothReasonKey(reason: string): string | null {
  return (BT_REASONS as ReadonlyArray<string>).includes(reason) ? `cast.bluetooth.status.${reason}` : null;
}

/** The line a known blocked code paints, else null. */
export function bluetoothBlockedKey(code: string): string | null {
  return (BT_BLOCKED as ReadonlyArray<string>).includes(code) ? `cast.bluetooth.blocked.${code}` : null;
}
