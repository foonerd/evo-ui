// Contract: the now-playing hero and the stage try a failed cover again.
//
// The first lookup of an album the device has not seen yet answers 404
// while it enriches, and the same URL answers with the image a few seconds
// later. CoverImg used to latch the failure until the URL string changed,
// so the hero and the stage stayed on the placeholder. Now those two
// surfaces, and only those two, try the same URL again a bounded number of
// times: the <img> is remounted with the same src, never a changed URL,
// and the retry is still running at three seconds. After the bound a URL
// that still fails stays on the placeholder. A different URL loads at once.
// Browse tiles and queue rows do not retry.
// Run:
//   node --experimental-strip-types --test tests/contracts/now-playing-art-retry.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const policyPath = join(root, "components", "cover-retry.ts");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

async function policy(): Promise<typeof import("../../src/components/cover-retry.ts")> {
  assert.ok(existsSync(policyPath), "components/cover-retry.ts exists");
  return await import("../../src/components/cover-retry.ts");
}

const URL_A = "/api/v1/audio/artwork?scheme=mpd-album&value=Band%7CRecord&size=original";
const URL_B = "/api/v1/audio/artwork?scheme=mpd-album&value=Other%7CAlbum&size=original";

test("one URL that fails and then succeeds is painted without a remount by the owner and without the URL changing", async () => {
  const p = await policy();
  let s = p.coverLoadStart(URL_A);
  assert.deepEqual(s, { src: URL_A, attempt: 0, broken: false });
  s = p.coverLoadReduce(s, { type: "error" });
  assert.equal(s.broken, true, "the first 404 shows the placeholder");
  const wait = p.coverRetryDelayMs(s, true);
  assert.ok(wait !== null && wait > 0, "a retry is scheduled");
  s = p.coverLoadReduce(s, { type: "retry" });
  assert.deepEqual(s, { src: URL_A, attempt: 1, broken: false }, "the same URL, a fresh attempt");
  assert.equal(p.coverImgKey(s), URL_A + "#1", "the <img> remounts on the same src");
  assert.notEqual(p.coverImgKey(s), p.coverImgKey(p.coverLoadStart(URL_A)));
  s = p.coverLoadReduce(s, { type: "load" });
  assert.equal(s.broken, false, "the image is painted");
  assert.equal(s.src, URL_A, "the URL never changed");
  assert.equal(p.coverRetryDelayMs(s, true), null, "nothing more is scheduled once it loaded");
});

test("the bound: still trying at three seconds, finite, then the placeholder stays", async () => {
  const p = await policy();
  const at = p.coverRetryScheduleMs();
  assert.ok(at.length >= 2 && at.length <= 6, "a bounded number of tries: " + at.join(","));
  assert.ok(at.some((t) => t >= 3000), "a try at or after three seconds");
  assert.ok(at[at.length - 1] <= 30000, "the last try is within thirty seconds");
  for (let i = 1; i < at.length; i++) assert.ok(at[i] > at[i - 1], "tries move forward in time");
  let s = p.coverLoadStart(URL_A);
  for (let i = 0; i < at.length; i++) {
    s = p.coverLoadReduce(s, { type: "error" });
    assert.ok(p.coverRetryDelayMs(s, true) !== null, "try " + (i + 1) + " is scheduled");
    s = p.coverLoadReduce(s, { type: "retry" });
  }
  s = p.coverLoadReduce(s, { type: "error" });
  assert.equal(s.broken, true);
  assert.equal(p.coverRetryDelayMs(s, true), null, "after the bound the placeholder stays");
  assert.equal(p.coverLoadReduce(s, { type: "retry" }).attempt, s.attempt, "a stray retry past the bound does nothing");
});

test("a different URL loads at once, from a fresh count", async () => {
  const p = await policy();
  let s = p.coverLoadStart(URL_A);
  s = p.coverLoadReduce(s, { type: "error" });
  s = p.coverLoadReduce(s, { type: "retry" });
  s = p.coverLoadReduce(s, { type: "error" });
  s = p.coverLoadReduce(s, { type: "src", src: URL_B });
  assert.deepEqual(s, { src: URL_B, attempt: 0, broken: false }, "no wait, no inherited failure");
  assert.equal(p.coverLoadReduce(s, { type: "src", src: URL_B }), s, "the same URL handed again is not a new load");
  assert.deepEqual(p.coverLoadReduce(s, { type: "src", src: null }), { src: null, attempt: 0, broken: false });
});

test("without retry a failure latches as before: a browse tile does not retry", async () => {
  const p = await policy();
  let s = p.coverLoadReduce(p.coverLoadStart(URL_A), { type: "error" });
  assert.equal(p.coverRetryDelayMs(s, false), null);
  s = p.coverLoadReduce(s, { type: "src", src: URL_B });
  assert.equal(s.broken, false, "a new URL still loads, as before");
});

test("CoverImg runs the policy; only the now-playing hero and the stage ask for retry", () => {
  const img = code(read("components/CoverImg.tsx"));
  assert.ok(/retry\?: boolean;/.test(img), "retry is an opt-in prop");
  assert.ok(/coverLoadReduce/.test(img) && /coverRetryDelayMs\(state, retry === true\)/.test(img), "the component runs the pure policy");
  assert.ok(/key=\{coverImgKey\(state\)\}/.test(img) && /src=\{state\.src\}/.test(img), "the remount keeps the same src");
  assert.ok(/window\.setTimeout\(/.test(img) && /window\.clearTimeout\(/.test(img) && !/setInterval/.test(img), "one timer at a time, cleared on change or unmount");
  for (const rel of ["features/playback/PlaybackSurface.tsx", "features/playback/StageSurface.tsx"]) {
    const s = code(read(rel));
    assert.ok(/<CoverImg\s+className="playback-hero-art-img"\s+src=\{track\?\.artworkUrl \?\? null\}\s+retry\s+fallback=\{<HeartbeatMark \/>\}\s*\/>/.test(s), rel + " retries its cover");
  }
  const tile = code(read("components/TrackTile.tsx"));
  assert.ok(/<CoverImg/.test(tile) && !/\bretry\b/.test(tile), "track tiles (browse, queue) do not retry");
  for (const rel of ["features/playback/PlaybackSurface.tsx", "features/playback/StageSurface.tsx"]) {
    assert.ok(!/artworkUrl\s*\+|[?&](t|retry|n|attempt)=/.test(code(read(rel))), rel + " puts no counter on the URL");
  }
});
