// Contract: seek while the AirPlay capture is the current track goes to the
// sender.
//
// The player's own seek is refused on a live capture. The AirPlay receiver
// answers receiver.airplay.seek { v: 1, position_ms } on shelf
// audio.receiver (sent to the sender as DACP dacp.playingtime; no scope).
// While the current track's path is the AirPlay capture,
// alsa://hw:Loopback,1,4?format=44100:16:2, the now-playing seek (the hero
// and the stage) sends that verb and not audio.playback seek. Any other
// path - a local or streamed track, and the Bluetooth capture - keeps
// audio.playback seek. Pause, next and previous are unchanged.
// Run:
//   node --experimental-strip-types --test tests/contracts/airplay-seek.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const modPath = join(root, "features", "cast", "airplay-seek.ts");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

async function mod(): Promise<typeof import("../../src/features/cast/airplay-seek.ts")> {
  assert.ok(existsSync(modPath), "features/cast/airplay-seek.ts exists");
  return await import("../../src/features/cast/airplay-seek.ts");
}

const AIRPLAY = "alsa://hw:Loopback,1,4?format=44100:16:2";
const BLUETOOTH = "alsa://hw:Loopback,1,5?format=44100:16:2";

test("only the AirPlay capture path goes to the sender", async () => {
  const m = await mod();
  assert.equal(m.AIRPLAY_CAPTURE_PATH, AIRPLAY);
  assert.equal(m.AIRPLAY_SEEK, "receiver.airplay.seek");
  assert.equal(m.isAirplayCapture(AIRPLAY), true);
  // Lifted (Bluetooth capture seek): the Bluetooth capture is not the
  // AirPlay capture, and it no longer stays on the player's seek.
  assert.equal(m.isAirplayCapture(BLUETOOTH), false, "the Bluetooth capture is not the AirPlay capture");
  for (const other of ["INTERNAL/Adele/21/Rumour Has It.mp3", "USB/Audio/Sting/x.mp3", "http://192.0.2.10:32469/object/abc/file.mp3", "alsa://hw:Loopback,1,4", "", null]) {
    assert.equal(m.isAirplayCapture(other), false, String(other) + " stays on the player");
  }
});

test("the payload is { v: 1, position_ms }, whole milliseconds, never negative", async () => {
  const m = await mod();
  assert.deepEqual(m.airplaySeekPayload(61234.6), { v: 1, position_ms: 61235 });
  assert.deepEqual(Object.keys(m.airplaySeekPayload(0) ?? {}), ["v", "position_ms"]);
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(m.airplaySeekPayload(bad), null, String(bad) + " is not sent");
});

test("the now-playing seek: AirPlay capture -> receiver.airplay.seek; anything else -> audio.playback seek", () => {
  const hook = code(read("features/playback/usePlayback.ts"));
  const session = code(read("features/playback/playback-session.ts"));
  assert.ok(/const senderSeek = isAirplayCapture\(sample\.nowPlaying\?\.track\?\.mpdPath \?\? null\);/.test(hook), "decided on the current track's path");
  const ret = between(hook, "  return {\n    connection,", "\n  };");
  assert.ok(/seek: senderSeek \? \(positionMs: number\) => dispatchSenderSeek\(transport, positionMs\) : btCapture \? \(positionMs: number\) => dispatchBluetoothSeek\(transport, positionMs\) : seek,/.test(ret), "AirPlay capture to the sender; Bluetooth capture to the phone; anything else to the player");
  assert.ok(/dispatchVerb\("seek", \{ position_ms: Math\.round\(positionMs\) \}\)/.test(hook), "the player's own seek is unchanged");
  // Lifted (AirPlay transport): on the AirPlay capture pause, next and
  // previous go to toSender, never to dispatchSenderSeek or the player's seek.
  for (const name of ["pause", "next", "previous"]) {
    const line = (ret.match(new RegExp("\\n\\s*" + name + ": [^\\n]*")) ?? [""])[0];
    assert.ok(new RegExp(name + ": senderSeek \\? \\(\\) => toSender\\(PLAYBACK_TO_AIRPLAY\\." + name + "\\)").test(line), name + " on the AirPlay capture goes to toSender");
    assert.ok(!/dispatchSenderSeek|dispatchVerb\("seek"|\bseek\(/.test(line), name + " never goes to dispatchSenderSeek or the player's seek");
  }
  const send = between(session, "export async function dispatchSenderSeek(", "\n}");
  assert.ok(/const payload = airplaySeekPayload\(positionMs\);/.test(send) && /if \(payload === null\)/.test(send));
  assert.ok(/pluginRequest\(\s*transport,\s*AIRPLAY_SHELF,\s*AIRPLAY_SEEK,\s*payload,\s*\{ signal: d\.signal \}\s*\)/.test(send), "one send on the shared socket, no bearer");
  assert.ok(!/bearer/i.test(hook + send));
  assert.ok(!/receiver\.bluetooth\.control/.test(send) && !/BT_CONTROL/.test(send), "the Bluetooth capture is never sent to the AirPlay seek");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: receiver.airplay.seek needs no scope; the AirPlay capture is that path", (t) => {
  const dev = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins");
  const mf = join(dev, "org.evoframework.receiver.airplay", "manifest.toml");
  const cap = join(dev, "org.evoframework.playback.mpd", "src", "capture.rs");
  if (!existsSync(mf) || !existsSync(cap)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const m = readFileSync(mf, "utf8");
  assert.ok(/shelf = "audio\.receiver"/.test(m));
  assert.ok(/"receiver\.airplay\.seek" = \{ kind = "none" \}/.test(m), "no scope");
  const c = readFileSync(cap, "utf8");
  const air = between(c, "pub(crate) const AIRPLAY: CaptureSource = CaptureSource {", "};");
  assert.ok(air.includes('uri: "' + AIRPLAY + '"'), "the AirPlay capture path");
  const bt = between(c, "pub(crate) const BLUETOOTH: CaptureSource = CaptureSource {", "};");
  assert.ok(bt.includes('uri: "' + BLUETOOTH + '"'), "the Bluetooth capture is the other loopback");
});
