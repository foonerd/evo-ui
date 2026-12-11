// cover-retry - the load state of one cover <img>, and the bounded retry the
// now-playing hero and the stage ask for. Pure: no preact, no timers.
//
// The first lookup of an album the device has not seen yet can answer 404
// while the device enriches it; the same URL answers with the image a few
// seconds later. A surface that opts in tries the SAME URL again, by
// remounting the <img> with the same src: no counter is put on the URL.
// The tries are bounded and still running at three seconds; after the last
// one a URL that still fails stays on the placeholder. A new URL is a new
// load at once, from a fresh count. Without the opt-in a failure latches
// until the URL changes, as before.

/** Waits before each try of the same URL, from the failure before it.
 *  Tries at about 1, 3, 6, 11 and 21 seconds after the first failure. */
export const COVER_RETRY_DELAYS_MS = [1000, 2000, 3000, 5000, 10000] as const;

export interface CoverLoad {
  src: string | null;
  /** How many tries of this src followed the first load. */
  attempt: number;
  /** The current load failed; the placeholder shows. */
  broken: boolean;
}

export type CoverLoadEvent =
  | { type: "src"; src: string | null }
  | { type: "error" }
  | { type: "load" }
  | { type: "retry" };

export function coverLoadStart(src: string | null): CoverLoad {
  return { src, attempt: 0, broken: false };
}

export function coverLoadReduce(state: CoverLoad, event: CoverLoadEvent): CoverLoad {
  switch (event.type) {
    case "src":
      return event.src === state.src ? state : coverLoadStart(event.src);
    case "error":
      return state.broken ? state : { ...state, broken: true };
    case "load":
      return state.broken ? { ...state, broken: false } : state;
    case "retry":
      if (!state.broken || state.attempt >= COVER_RETRY_DELAYS_MS.length) return state;
      return { ...state, attempt: state.attempt + 1, broken: false };
  }
}

/** How long to wait before trying the same src again, or null: no retry
 *  asked, nothing failed, or the tries are used up. */
export function coverRetryDelayMs(state: CoverLoad, retry: boolean): number | null {
  if (!retry || !state.broken || state.src === null) return null;
  return state.attempt < COVER_RETRY_DELAYS_MS.length ? COVER_RETRY_DELAYS_MS[state.attempt] : null;
}

/** When each try lands, in ms after the first failure. */
export function coverRetryScheduleMs(): number[] {
  let t = 0;
  return COVER_RETRY_DELAYS_MS.map((d) => (t += d));
}

/** The <img> key: a try remounts the element on the same src. */
export function coverImgKey(state: CoverLoad): string {
  return `${state.src ?? ""}#${state.attempt}`;
}
