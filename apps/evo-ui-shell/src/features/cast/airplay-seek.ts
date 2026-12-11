// airplay-seek - seek while the AirPlay capture is the current track. Pure:
// no preact, no socket, no imports.
//
// The player's own seek is refused on a live capture. The AirPlay receiver
// answers receiver.airplay.seek { v: 1, position_ms } on shelf
// audio.receiver, sent to the sender as DACP dacp.playingtime, with no
// scope. The now-playing seek uses it only while the current track is the
// AirPlay capture. The Bluetooth capture uses receiver.bluetooth.seek.
// Every other track keeps the player's own seek.

/** The player's path for the AirPlay capture (its reserved Loopback). */
export const AIRPLAY_CAPTURE_PATH = "alsa://hw:Loopback,1,4?format=44100:16:2";

export const AIRPLAY_SEEK = "receiver.airplay.seek";

/** Whether the current track is the AirPlay capture. */
export function isAirplayCapture(mpdPath: string | null): boolean {
  return mpdPath === AIRPLAY_CAPTURE_PATH;
}

/** The seek payload, or null for a position that is not one. */
export function airplaySeekPayload(positionMs: number): { v: 1; position_ms: number } | null {
  if (!Number.isFinite(positionMs) || positionMs < 0) return null;
  return { v: 1, position_ms: Math.round(positionMs) };
}
