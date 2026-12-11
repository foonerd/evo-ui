// CoverImg - THE canonical cover/artwork <img> for every art-bearing
// surface (track/queue rows, browse tiles, now-playing hero, stage).
//
// Why this exists: art URLs resolve lazily and can 404 while the device
// is still warming its cache (cold resolve, transient upstream). The old
// pattern hid a failed image by imperatively setting `style.display =
// "none"` on the element. That is sticky: the element stays hidden for
// its whole life, so when the SAME element is later handed a working src
// - the resolve finally succeeded, the operator hit Refresh, or the row
// scrolled to a different track - the recovered image never re-appears.
// It was the root of "artwork never updates / Refresh does nothing /
// blank forever after one failure".
//
// The fix is to manage broken-ness in state and key the <img> by its src:
//   - `key={src}` remounts a fresh element on every src change, so a new
//     URL always gets a clean load attempt (no inherited hidden style).
//   - `broken` resets whenever src changes, so a recovered URL re-shows.
//   - while broken (or src is null) we render `fallback` (a placeholder
//     glyph / gradient), never a broken-image box.
//
// A failed load stays failed until src changes, unless the owner asks for
// `retry`: the now-playing hero and the stage do, because the first lookup
// of an album the device has not seen yet can 404 while it enriches and
// the same URL answers a few seconds later. They try the same src again a
// bounded number of times (./cover-retry.ts) by remounting the <img>; the
// URL never changes. Browse tiles and queue rows do not ask for it.

import { useEffect, useReducer } from "preact/hooks";
import type { ComponentChildren } from "preact";
import {
  coverImgKey,
  coverLoadReduce,
  coverLoadStart,
  coverRetryDelayMs
} from "./cover-retry";

interface CoverImgProps {
  /** Resolved artwork URL, or null when there is nothing to show. */
  src: string | null;
  className?: string;
  alt?: string;
  /** Rendered when src is null OR the image failed to load. Defaults to
   *  nothing (surfaces that paint their own placeholder behind the img). */
  fallback?: ComponentChildren;
  /** Try a failed src again, a bounded number of times. */
  retry?: boolean;
}

export function CoverImg({ src, className, alt = "", fallback = null, retry }: CoverImgProps) {
  const [stored, dispatch] = useReducer(coverLoadReduce, src, coverLoadStart);
  // Any src change is a fresh load attempt from a fresh count, painted at
  // once: the render does not wait for the stored state to catch up.
  const state = stored.src === src ? stored : coverLoadStart(src);
  useEffect(() => {
    dispatch({ type: "src", src });
  }, [src]);
  // One pending try at a time; cleared when the state moves or on unmount.
  useEffect(() => {
    const wait = coverRetryDelayMs(state, retry === true);
    if (wait === null) return;
    const id = window.setTimeout(() => dispatch({ type: "retry" }), wait);
    return () => window.clearTimeout(id);
  }, [state, retry]);

  if (state.src === null || state.broken) {
    return <>{fallback}</>;
  }
  return (
    <img
      key={coverImgKey(state)}
      className={className}
      src={state.src}
      alt={alt}
      loading="lazy"
      onLoad={() => dispatch({ type: "load" })}
      onError={() => dispatch({ type: "error" })}
    />
  );
}
