// airplay-control - the transport while the AirPlay capture is the current
// track. Pure: no preact, no socket, no imports.
//
// The AirPlay receiver answers receiver.airplay.control { v: 1, action } on
// shelf audio.receiver, sent to the sender's own player over DACP, with no
// scope. action is play, pause, stop, next or previous; play is DACP
// playresume, and there is no resume action, so the player's resume sends
// play. Which track is the AirPlay capture is ./airplay-seek.ts.

export const AIRPLAY_CONTROL = "receiver.airplay.control";

export const AIRPLAY_ACTIONS = ["play", "pause", "stop", "next", "previous"] as const;
export type AirplayAction = (typeof AIRPLAY_ACTIONS)[number];

/** The player's transport verb, and the action the sender takes for it. */
export const PLAYBACK_TO_AIRPLAY = {
  play: "play",
  resume: "play",
  pause: "pause",
  stop: "stop",
  next: "next",
  previous: "previous"
} as const;

/** The control payload for a named action, or null - nothing is sent. */
export function airplayControlPayload(action: string): { v: 1; action: AirplayAction } | null {
  return (AIRPLAY_ACTIONS as ReadonlyArray<string>).includes(action) ? { v: 1, action: action as AirplayAction } : null;
}
