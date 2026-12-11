// The connected phone's own controls (AVRCP), as the Bluetooth sink reports
// them. Pure: no preact, no socket, no imports.
//
// The sink's envelope carries remote?: { device: { address, name },
// volume_percent?, player?: { status, track?, position_ms? } } while a
// connected phone says something of its own controls; it is absent while
// the sink is off or degraded. Only the named fields are carried, and the
// glass shows no picture for the phone's track because the Device sends
// none.
//
// receiver.bluetooth.control { v: 1, action } sends play, pause, stop, next
// or previous to the phone's player. It needs no scope, like the player's
// own transport verbs. What the phone does with it is the phone's; its
// answer arrives on the subject. The player's transport goes to the phone
// while the phone has a player AND either the sink is streaming (the
// phone's audio is what plays) or the player is stopped. Local music that
// is playing or paused keeps the player's own verbs, even while a phone
// reports an idle player. Volume stays the player's. A seek while the
// Bluetooth capture is the current track is receiver.bluetooth.seek.

export const BT_CONTROL = "receiver.bluetooth.control";

export const BT_SEEK = "receiver.bluetooth.seek";

/** The seek payload, or null for a position that is not one. */
export function bluetoothSeekPayload(positionMs: number): { v: 1; position_ms: number } | null {
  if (!Number.isFinite(positionMs) || positionMs < 0) return null;
  return { v: 1, position_ms: Math.round(positionMs) };
}

/** The player's path for the Bluetooth capture (its reserved Loopback).
 *  The player's own seek is refused on a live capture, so a seek of this
 *  path goes to the phone through receiver.bluetooth.seek. */
export const BLUETOOTH_CAPTURE_PATH = "alsa://hw:Loopback,1,5?format=44100:16:2";

/** Whether the current track is the Bluetooth capture. */
export function isBluetoothCapture(mpdPath: string | null): boolean {
  return mpdPath === BLUETOOTH_CAPTURE_PATH;
}

export const REMOTE_ACTIONS = ["play", "pause", "stop", "next", "previous"] as const;
export type RemoteAction = (typeof REMOTE_ACTIONS)[number];

export const REMOTE_STATUSES = ["playing", "paused", "stopped", "seeking_forward", "seeking_back", "error"] as const;

/** The player's transport verb, and the command the phone takes for it. */
export const PLAYBACK_TO_REMOTE = {
  play: "play",
  resume: "play",
  pause: "pause",
  stop: "stop",
  next: "next",
  previous: "previous"
} as const;

export interface RemoteTrack {
  title: string | null;
  artist: string | null;
  album: string | null;
  durationMs: number | null;
  trackNumber: number | null;
  trackCount: number | null;
}

export interface RemotePlayer {
  /** One of REMOTE_STATUSES; an unknown word is kept and named. */
  status: string;
  /** What the phone says it is playing, or null when it names nothing. */
  track: RemoteTrack | null;
  /** Where the phone said it was in the track, when it said. */
  positionMs: number | null;
}

export interface BluetoothRemote {
  device: { address: string; name: string };
  /** The volume the phone set, 0 to 100, once it has set one. */
  volumePercent: number | null;
  /** The phone's player, or null when it has none. */
  player: RemotePlayer | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function count(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;
}

function decodeTrack(raw: unknown): RemoteTrack | null {
  if (!isObject(raw)) return null;
  const t: RemoteTrack = {
    title: text(raw["title"]),
    artist: text(raw["artist"]),
    album: text(raw["album"]),
    durationMs: count(raw["duration_ms"]),
    trackNumber: count(raw["track_number"]),
    trackCount: count(raw["track_count"])
  };
  return Object.values(t).every((v) => v === null) ? null : t;
}

function decodePlayer(raw: unknown): RemotePlayer | null {
  if (!isObject(raw)) return null;
  const status = text(raw["status"]);
  if (status === null) return null;
  return { status, track: decodeTrack(raw["track"]), positionMs: count(raw["position_ms"]) };
}

/** Decode the envelope's remote; null for anything that is not one. */
export function decodeBluetoothRemote(raw: unknown): BluetoothRemote | null {
  if (!isObject(raw) || !isObject(raw["device"])) return null;
  const address = text(raw["device"]["address"]);
  if (address === null) return null;
  const name = text(raw["device"]["name"]) ?? address;
  const v = raw["volume_percent"];
  const volumePercent = typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100 ? v : null;
  return { device: { address, name }, volumePercent, player: decodePlayer(raw["player"]) };
}

/** The control payload for a named action, or null - nothing is sent. */
export function controlPayload(action: string): { v: 1; action: RemoteAction } | null {
  return (REMOTE_ACTIONS as ReadonlyArray<string>).includes(action) ? { v: 1, action: action as RemoteAction } : null;
}

/** Whether the phone takes the player's transport: while it has a player,
 *  and the sink is streaming or the player (localTransport, the player's own
 *  transport_state; null while unread) is stopped. */
export function phoneHasTransport(
  state: { phase: string; remote?: BluetoothRemote } | null,
  localTransport: string | null
): boolean {
  if (state === null || state.remote === undefined || state.remote.player === null) return false;
  return state.phase === "streaming" || localTransport === "stopped";
}

/** The line a known status paints, else null. */
export function remoteStatusKey(status: string): string | null {
  return (REMOTE_STATUSES as ReadonlyArray<string>).includes(status) ? `cast.bluetooth.remote.status.${status}` : null;
}
