// Contract: a seek is offered while the Bluetooth capture is the current
// track, and the position goes to the phone.
//
// The player refuses a seek of a live capture. While the current track's
// path is the Bluetooth capture, alsa://hw:Loopback,1,5?format=44100:16:2,
// both sliders stay offered and the position goes to
// receiver.bluetooth.seek { v: 1, position_ms }. The glass does not send
// fast-forward, rewind or release; the sink holds those. A local file
// keeps the player's seek. The AirPlay capture keeps
// receiver.airplay.seek. Play, pause, next, previous and volume are as
// they were. A disabled slider or a seek that sends nothing is the invert.
// Run:
//   node --experimental-strip-types --test tests/contracts/bluetooth-capture-seek.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as remote from "../../src/features/cast/bluetooth-remote.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

const BLUETOOTH = "alsa://hw:Loopback,1,5?format=44100:16:2";
const AIRPLAY = "alsa://hw:Loopback,1,4?format=44100:16:2";

test("only the Bluetooth capture path is the Bluetooth capture", () => {
  assert.equal((remote as Record<string, unknown>)["BLUETOOTH_CAPTURE_PATH"], BLUETOOTH);
  const is = (remote as Record<string, unknown>)["isBluetoothCapture"] as ((p: string | null) => boolean) | undefined;
  assert.ok(typeof is === "function");
  assert.equal(is(BLUETOOTH), true);
  for (const other of [AIRPLAY, "INTERNAL/Adele/21/Rumour Has It.mp3", "USB/Audio/Sting/x.mp3", "http://192.0.2.10:32469/object/abc/file.mp3", "alsa://hw:Loopback,1,5", "", null]) {
    assert.equal(is(other), false, String(other));
  }
});

test("the hook: the Bluetooth capture sends receiver.bluetooth.seek; a local file keeps the player's seek; AirPlay keeps the sender's", () => {
  const hook = code(read("features/playback/usePlayback.ts"));
  const session = code(read("features/playback/playback-session.ts"));
  assert.ok(/const btCapture = isBluetoothCapture\(sample\.nowPlaying\?\.track\?\.mpdPath \?\? null\);/.test(hook), "decided on the current track's path");
  const ret = between(hook, "  return {\n    connection,", "\n  };");
  assert.ok(/\n\s*seek: senderSeek \? \(positionMs: number\) => dispatchSenderSeek\(transport, positionMs\) : btCapture \? \(positionMs: number\) => dispatchBluetoothSeek\(transport, positionMs\) : seek,/.test(ret),
    "AirPlay capture: the sender; Bluetooth capture: the phone; anything else: the player's seek");
  assert.ok(/\n\s*canSeek: true,/.test(ret), "the slider is offered");
  assert.ok(!/noCaptureSeek|seekNotOffered/.test(hook), "nothing is withheld and the not-offered sentence is gone");
  assert.ok(/dispatchVerb\("seek", \{ position_ms: Math\.round\(positionMs\) \}\)/.test(hook), "the player's own seek is unchanged");
  const send = between(session, "export async function dispatchBluetoothSeek(", "\n}");
  assert.ok(/const payload = bluetoothSeekPayload\(positionMs\);/.test(send) && /if \(payload === null\)/.test(send));
  assert.ok(/pluginRequest\(\s*transport,\s*BT_SHELF,\s*BT_SEEK,\s*payload,\s*\{ signal: d\.signal \}\s*\)/.test(send), "one send of receiver.bluetooth.seek");
  assert.ok(!/dispatchVerb\("seek"/.test(send), "the player's seek is not the Bluetooth capture path");
  for (const name of ["play", "pause", "resume", "stop", "next", "previous"]) {
    assert.ok(new RegExp("\\n\\s*" + name + ": senderSeek \\? \\(\\) => toSender\\(PLAYBACK_TO_AIRPLAY\\." + name + "\\) : phone \\?").test(ret), name + " unchanged");
  }
  for (const name of ["seekByDelta", "setVolume", "setMute"]) assert.ok(new RegExp("\\n\\s*" + name + ",").test(ret), name + " unchanged");
  assert.ok(/canSeek: boolean;/.test(hook), "part of the playback state");
});

test("both sliders stay offered and the position goes to seek", () => {
  for (const [rel, name] of [["features/playback/StageSurface.tsx", "stage"], ["features/playback/PlaybackSurface.tsx", "player surface"]] as const) {
    const s = code(read(rel));
    const end = s.indexOf("} = usePlayback();");
    assert.ok(end > 0 && /\bcanSeek,/.test(s.slice(Math.max(0, end - 600), end)), name + " reads canSeek");
    assert.ok(!/isBluetoothCapture/.test(s), name + " does not special-case this capture into a disabled slider");
    const slider = s.slice(s.indexOf('"playback-progress-slider"'), s.indexOf("aria-label=", s.indexOf('"playback-progress-slider"')));
    assert.ok(/seek\(/.test(slider), name + ": the position goes to seek");
  }
});

test("no fast-forward, rewind or release; the phone's actions are unchanged", () => {
  assert.deepEqual([...remote.REMOTE_ACTIONS], ["play", "pause", "stop", "next", "previous"]);
  for (const rel of ["features/cast/bluetooth-remote.ts", "features/playback/playback-session.ts", "features/playback/usePlayback.ts"]) {
    assert.ok(!/fast_forward|fastforward|rewind|"release"|press_release/i.test(code(read(rel))), rel);
  }
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: the Bluetooth capture is that path, and the sink seeks by position", (t) => {
  const root = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins");
  const cap = join(root, "org.evoframework.playback.mpd", "src", "capture.rs");
  const sink = join(root, "org.evoframework.receiver.bluetooth", "src", "runtime.rs");
  if (!existsSync(cap) || !existsSync(sink)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const c = readFileSync(cap, "utf8");
  const bt = between(c, "pub(crate) const BLUETOOTH: CaptureSource = CaptureSource {", "};");
  assert.ok(bt.includes('uri: "' + BLUETOOTH + '"'));
  assert.ok(readFileSync(sink, "utf8").includes('"receiver.bluetooth.seek"'));
});
