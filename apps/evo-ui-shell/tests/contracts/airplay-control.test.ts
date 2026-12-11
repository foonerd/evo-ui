// Contract: the transport while the AirPlay capture is the current track
// goes to the sender.
//
// The AirPlay receiver answers receiver.airplay.control { v: 1, action } on
// shelf audio.receiver, sent to the sender's own player over DACP; action
// is play, pause, stop, next or previous (play is DACP playresume; there is
// no resume action), with no scope. While the current track's path is the
// AirPlay capture, the hero's and the stage's play, pause, stop, next and
// previous send that verb with that action, and resume sends action
// "play" - not the local verb and not the phone. Any other path keeps the
// phone-or-player rule exactly as before. Seek, volume and seekByDelta are
// unchanged.
// Run:
//   node --experimental-strip-types --test tests/contracts/airplay-control.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const modPath = join(root, "features", "cast", "airplay-control.ts");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

async function mod(): Promise<typeof import("../../src/features/cast/airplay-control.ts")> {
  assert.ok(existsSync(modPath), "features/cast/airplay-control.ts exists");
  return await import("../../src/features/cast/airplay-control.ts");
}

test("the verb, the actions, resume sends play, the payload", async () => {
  const m = await mod();
  assert.equal(m.AIRPLAY_CONTROL, "receiver.airplay.control");
  assert.deepEqual([...m.AIRPLAY_ACTIONS], ["play", "pause", "stop", "next", "previous"]);
  assert.deepEqual(m.PLAYBACK_TO_AIRPLAY, { play: "play", resume: "play", pause: "pause", stop: "stop", next: "next", previous: "previous" });
  for (const a of m.AIRPLAY_ACTIONS) assert.deepEqual(m.airplayControlPayload(a), { v: 1, action: a });
  assert.deepEqual(Object.keys(m.airplayControlPayload("play") ?? {}), ["v", "action"]);
  for (const bad of ["resume", "PLAY", "seek", "playresume", ""]) assert.equal(m.airplayControlPayload(bad), null, bad + " is not sent");
});

test("on the AirPlay capture the six transport verbs go to the sender; otherwise the phone-or-player rule", () => {
  const hook = code(read("features/playback/usePlayback.ts"));
  const session = code(read("features/playback/playback-session.ts"));
  assert.ok(/const senderSeek = isAirplayCapture\(sample\.nowPlaying\?\.track\?\.mpdPath \?\? null\);/.test(hook), "decided on the current track's path");
  assert.ok(/const toSender = useCallback\(\s*\(action: AirplayAction\) => dispatchSenderControl\(transport, action\),\s*\[transport\]\s*\);/.test(hook), "one send to the sender, on the shared transport");
  const ret = between(hook, "  return {\n    connection,", "\n  };");
  for (const [name, action] of [["play", "play"], ["pause", "pause"], ["resume", "resume"], ["stop", "stop"], ["next", "next"], ["previous", "previous"]] as const) {
    assert.ok(new RegExp("\\n\\s*" + name + ": senderSeek \\? \\(\\) => toSender\\(PLAYBACK_TO_AIRPLAY\\." + name + "\\) : phone \\? \\(\\) => toPhone\\(PLAYBACK_TO_REMOTE\\." + action + "\\) : " + name + ",").test(ret), name + ": AirPlay capture to the sender, else the phone-or-player rule");
  }
  assert.ok(/seek: senderSeek \? \(positionMs: number\) => dispatchSenderSeek\(transport, positionMs\) : btCapture \? \(positionMs: number\) => dispatchBluetoothSeek\(transport, positionMs\) : seek,/.test(ret), "seek: AirPlay capture to the sender, Bluetooth capture to the phone, else the player");
  for (const name of ["seekByDelta", "setVolume", "setMute"]) assert.ok(new RegExp("\\n\\s*" + name + ",").test(ret), name + " unchanged");
  const send = between(session, "export async function dispatchSenderControl(", "\n}");
  assert.ok(/const payload = airplayControlPayload\(action\);/.test(send) && /if \(payload === null\)/.test(send));
  assert.ok(/pluginRequest\(\s*transport,\s*AIRPLAY_SHELF,\s*AIRPLAY_CONTROL,\s*payload,\s*\{ signal: d\.signal \}\s*\)/.test(send), "one send, shared socket, no bearer");
  assert.ok(!/BT_CONTROL|receiver\.bluetooth/.test(send), "never the phone");
  assert.ok(!/bearer/i.test(hook + send));
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: receiver.airplay.control needs no scope and takes these five actions", (t) => {
  const plugin = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.receiver.airplay");
  if (!existsSync(join(plugin, "manifest.toml"))) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const m = readFileSync(join(plugin, "manifest.toml"), "utf8");
  assert.ok(/"receiver\.airplay\.control" = \{ kind = "none" \}/.test(m), "no scope");
  const dacp = readFileSync(join(plugin, "src", "dacp.rs"), "utf8");
  for (const w of ["play", "pause", "stop", "next", "previous"]) assert.ok(new RegExp('"' + w + '" => Some\\(Command::').test(dacp), w + " is a command the plugin takes");
  assert.ok(!/"resume" => Some\(Command::/.test(dacp), "there is no resume action");
});
