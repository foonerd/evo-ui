// Contract: the connected phone's own controls (AVRCP) on the glass.
//
// The Bluetooth sink's envelope carries remote?: { device: { address, name },
// volume_percent?, player?: { status, track?: { title?, artist?, album?,
// duration_ms?, track_number?, track_count? }, position_ms? } }, present
// only while a connected phone says something of its own controls, and
// absent while the sink is off or degraded. status is one of playing,
// paused, stopped, seeking_forward, seeking_back, error. No artwork is
// carried, and the glass invents none.
//
// receiver.bluetooth.control { v: 1, action } sends play, pause, stop,
// next or previous to the phone's player; it needs no scope, like the
// player's own transport verbs, and rides the same shared socket. While
// remote.player is present AND the sink is streaming or the player is
// stopped, the player's transport (play, resume, pause, stop, next,
// previous) goes to the phone through control. Local music that is playing
// or paused keeps the player's own verbs, even while a phone reports an idle
// player. Seek and volume stay the player's.
//
// Settings > Cast paints the remote: the phone, what its player is doing,
// the track it names, and the volume it set. The six sink verbs and their
// pin are as they were.
// Run:
//   node --experimental-strip-types --test tests/contracts/cast-bluetooth-avrcp.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const castDir = join(root, "features", "cast");
const remotePath = join(castDir, "bluetooth-remote.ts");
const read = (p: string): string => {
  assert.ok(existsSync(p), p.slice(root.length + 1) + " exists");
  return readFileSync(p, "utf8");
};
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

async function remote(): Promise<typeof import("../../src/features/cast/bluetooth-remote.ts")> {
  assert.ok(existsSync(remotePath), "features/cast/bluetooth-remote.ts exists");
  return await import("../../src/features/cast/bluetooth-remote.ts");
}

const PHONE = { address: "AA:BB:CC:DD:EE:01", name: "Lab phone" };
const REMOTE = {
  device: PHONE,
  volume_percent: 79,
  player: {
    status: "playing",
    track: { title: "Song", artist: "Band", album: "Record", duration_ms: 215000, track_number: 3, track_count: 11 },
    position_ms: 42000
  }
};
const ENVELOPE = {
  v: 1, state: "streaming", enabled: true, friendly_name: "Living room",
  adapter: { present: true, powered: true },
  streaming: { device: PHONE, since_ms: 9 },
  devices: [{ ...PHONE, paired: true, connected: true }],
  remote: REMOTE,
  last_update_at_ms: 1
};

test("the control verb, its actions, its payload; the player's statuses", async () => {
  const r = await remote();
  assert.equal(r.BT_CONTROL, "receiver.bluetooth.control");
  assert.deepEqual([...r.REMOTE_ACTIONS], ["play", "pause", "stop", "next", "previous"]);
  assert.deepEqual([...r.REMOTE_STATUSES], ["playing", "paused", "stopped", "seeking_forward", "seeking_back", "error"]);
  for (const a of r.REMOTE_ACTIONS) {
    assert.deepEqual(r.controlPayload(a), { v: 1, action: a });
    assert.deepEqual(Object.keys(r.controlPayload(a) ?? {}), ["v", "action"]);
  }
  for (const bad of ["PLAY", "seek", "", "volume", "rm -rf"]) assert.equal(r.controlPayload(bad), null, bad + " is not sent");
  assert.deepEqual(r.PLAYBACK_TO_REMOTE, { play: "play", resume: "play", pause: "pause", stop: "stop", next: "next", previous: "previous" });
});

test("the remote decodes: the phone, its volume, its player and the track it names; nothing else", async () => {
  const r = await remote();
  assert.deepEqual(r.decodeBluetoothRemote(REMOTE), {
    device: { address: PHONE.address, name: PHONE.name },
    volumePercent: 79,
    player: {
      status: "playing",
      track: { title: "Song", artist: "Band", album: "Record", durationMs: 215000, trackNumber: 3, trackCount: 11 },
      positionMs: 42000
    }
  });
  assert.deepEqual(r.decodeBluetoothRemote({ device: PHONE }), { device: PHONE, volumePercent: null, player: null }, "a phone that has said nothing of its player");
  assert.deepEqual(r.decodeBluetoothRemote({ device: PHONE, player: { status: "paused" } })?.player, { status: "paused", track: null, positionMs: null }, "a player that names no track");
  assert.deepEqual(r.decodeBluetoothRemote({ device: PHONE, player: { status: "paused", track: { title: "Only" } } })?.player?.track,
    { title: "Only", artist: null, album: null, durationMs: null, trackNumber: null, trackCount: null }, "a field the phone did not send is absent");
  assert.equal(r.decodeBluetoothRemote({ device: PHONE, player: { status: "warp" } })?.player?.status, "warp", "an unknown status is kept, and read as a sentence that names it");
  assert.equal(r.decodeBluetoothRemote({ device: PHONE, volume_percent: 130 })?.volumePercent, null, "a volume outside 0 to 100 is not painted");
  assert.equal(r.decodeBluetoothRemote({ device: PHONE, volume_percent: 12.5 })?.volumePercent, null);
  for (const bad of [null, {}, { device: {} }, { device: { name: "x" } }, "remote", [REMOTE]]) assert.equal(r.decodeBluetoothRemote(bad), null, JSON.stringify(bad));
  const leaked = r.decodeBluetoothRemote({ ...REMOTE, link_key: "secret", artwork_url: "http://x/a.jpg", player: { ...REMOTE.player, cover: "secret", track: { ...REMOTE.player.track, art: "secret" } } });
  assert.ok(leaked !== null && !/secret|artwork|cover|http/.test(JSON.stringify(leaked)), "no key, no artwork, nothing beyond the named fields");
});

test("the envelope carries the remote when the Device sends one, and none when it does not", async () => {
  const h = await import("../../src/features/cast/receiver-bluetooth.ts");
  const r = await remote();
  const s = h.decodeBluetoothAnswer({ v: 1, state: ENVELOPE });
  assert.ok(s !== null);
  assert.deepEqual(s.remote, r.decodeBluetoothRemote(REMOTE));
  const without = h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, remote: undefined, state: "connected", streaming: undefined } });
  assert.ok(without !== null && !("remote" in without), "no remote on the wire, none on the glass");
  // Streaming: the phone's audio is what plays, so the phone takes the transport.
  for (const local of ["playing", "paused", "stopped", null]) {
    assert.equal(r.phoneHasTransport(s, local), true, "streaming, local " + local);
  }
  // Connected with an idle player: only a stopped player hands it the transport.
  const idle = h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, state: "connected", streaming: undefined, remote: { device: PHONE, player: { status: "paused" } } } });
  assert.ok(idle !== null && idle.remote !== undefined);
  assert.equal(r.phoneHasTransport(idle, "stopped"), true, "the player is stopped: play goes to the phone");
  assert.equal(r.phoneHasTransport(idle, "playing"), false, "local music playing keeps its own verbs");
  assert.equal(r.phoneHasTransport(idle, "paused"), false, "local music paused keeps its own verbs");
  assert.equal(r.phoneHasTransport(idle, null), false, "an unread player keeps its own verbs");
  // No player, no remote, no state: never.
  const noPlayer = h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, remote: { device: PHONE } } });
  for (const local of ["playing", "paused", "stopped", null]) {
    assert.equal(r.phoneHasTransport(noPlayer, local), false, "a phone with no player, local " + local);
    assert.equal(r.phoneHasTransport(without, local), false);
    assert.equal(r.phoneHasTransport(null, local), false);
  }
});

test("the transport: while the phone has a player and is streaming or the player is stopped, play, resume, pause, stop, next and previous go to it; a Bluetooth capture seek goes to the phone and volume stays the player's", () => {
  const hook = code(read(join(root, "features", "playback", "usePlayback.ts")));
  const session = code(read(join(root, "features", "playback", "playback-session.ts")));
  // The read and the subject ride the shared page socket, with no bearer.
  assert.ok(/useShelfSubject<BluetoothState>\(\{\s*shelf: BT_SHELF,\s*readRequestType: BT_VERBS\.getState,\s*decodeRead: decodeBluetoothAnswer,\s*decodeHappening: decodeBluetoothHappening,/.test(hook));
  assert.ok(!/bearer/i.test(hook), "no bearer on the playback hook");
  const phone = between(hook, "const phone = ", ";");
  assert.ok(/phoneHasTransport\(bluetooth\.state, sample\.nowPlaying\?\.transportState \?\? null\)/.test(phone), "the phone takes the transport only by the narrower rule, on the player's own state");
  assert.ok(/const toPhone = useCallback\(\s*\(action: RemoteAction\) => dispatchPhoneControl\(transport, action\),\s*\[transport\]\s*\);/.test(hook), "one control send, on the shared transport");
  const ret = between(hook, "  return {\n    connection,", "\n  };");
  for (const [name, action] of [["play", "play"], ["pause", "pause"], ["resume", "resume"], ["stop", "stop"], ["next", "next"], ["previous", "previous"]] as const) {
    // Lifted (AirPlay transport): an AirPlay branch comes first; without it
    // the phone-or-player line is as it was.
    assert.ok(new RegExp(name + ": senderSeek \\? \\(\\) => toSender\\(PLAYBACK_TO_AIRPLAY\\." + name + "\\) : phone \\? \\(\\) => toPhone\\(PLAYBACK_TO_REMOTE\\." + action + "\\) : " + name + ",").test(ret), name + " goes to the phone while it has a player, unless the AirPlay capture is current");
  }
  assert.ok(!/seek: phone/.test(ret), "play-style phone transport is not the seek route");
  assert.ok(/const senderSeek = isAirplayCapture\(sample\.nowPlaying\?\.track\?\.mpdPath \?\? null\);/.test(hook) &&
    /\n\s*seek: senderSeek \? \(positionMs: number\) => dispatchSenderSeek\(transport, positionMs\) : btCapture \? \(positionMs: number\) => dispatchBluetoothSeek\(transport, positionMs\) : seek,/.test(ret),
    "AirPlay capture seeks the sender; Bluetooth capture seeks the phone; anything else seeks the player");
  for (const name of ["seekByDelta", "setVolume", "setMute"]) {
    assert.ok(new RegExp("\\n\\s*" + name + ",").test(ret), name + " stays the player's");
  }
  // The player's own verbs are as they were.
  assert.ok(/const play = useCallback\(\(\) => dispatchVerb\("play", \{\}\), \[dispatchVerb\]\);/.test(hook));
  assert.ok(/const pause = useCallback\(\(\) => dispatchVerb\("pause", \{\}\), \[dispatchVerb\]\);/.test(hook));
  // The one control send.
  const send = between(session, "export async function dispatchPhoneControl(", "\n}");
  assert.ok(/const payload = controlPayload\(action\);/.test(send) && /if \(payload === null\)/.test(send), "only a named action is sent");
  assert.ok(/pluginRequest\(\s*transport,\s*BT_SHELF,\s*BT_CONTROL,\s*payload,\s*\{ signal: d\.signal \}\s*\)/.test(send));
  assert.equal((session.match(/BT_CONTROL/g) ?? []).length, 2, "one import, one send");
  assert.ok(!/end_capture|play_capture|set_capture_tags/.test(hook + session), "the glass never ends or starts the capture itself");
});

test("Settings > Cast paints the remote: the phone, its player, the track, the volume; no artwork", () => {
  const row = code(read(join(castDir, "BluetoothReceiverRow.tsx")));
  const block = between(row, "{state !== null && state.remote !== undefined ? (", ") : null}");
  assert.ok(/state\.remote\.device\.name/.test(block), "the phone");
  assert.ok(/remotePlayerLine\(/.test(block), "what its player is doing");
  assert.ok(/remoteTrackLine\(/.test(block), "the track it names");
  assert.ok(/state\.remote\.volumePercent !== null/.test(block) && /cast\.bluetooth\.remote\.volume/.test(block), "the volume it set");
  assert.ok(/cast\.bluetooth\.remote\.controls/.test(block), "it says when the transport goes to the phone");
  assert.ok(!/<img|artwork|cover|Art\b|background-image/i.test(block), "no artwork is painted");
  const r = code(read(remotePath));
  assert.ok(!/artwork|cover|image|<img/i.test(r), "the remote module carries no artwork");
});

test("the copy: every status reads as a sentence, an unknown one names itself; ASCII; no row id", async () => {
  const r = await remote();
  const e = en as Record<string, string>;
  for (const s of r.REMOTE_STATUSES) {
    const key = r.remoteStatusKey(s);
    assert.ok(key !== null, s);
    assert.ok(typeof e[key] === "string" && !e[key].includes(s), key);
  }
  assert.equal(r.remoteStatusKey("warp"), null);
  assert.match(e["cast.bluetooth.remote.status.other"], /\{status\}/);
  for (const k of Object.keys(e).filter((k) => k.startsWith("cast.bluetooth.remote.") || k === "cast.bluetooth.controlRefused")) {
    assert.ok(/^[\x20-\x7e]+$/.test(e[k]), k + " is ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(e[k]), k + " carries no row id");
  }
  assert.match(e["cast.bluetooth.remote.volume"], /\{percent\}/);
  assert.match(e["cast.bluetooth.remote.controls"], /\{name\}/);
  assert.match(e["cast.bluetooth.remote.controls"], /plays here/, "the copy names the streaming case");
  assert.match(e["cast.bluetooth.remote.controls"], /stopped/, "and the stopped case, and claims no more");
  assert.ok(!/\b[A-Z][0-9]\b/.test(code(read(remotePath))));
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: control needs no scope; the remote's fields, statuses and actions are the Device's", (t) => {
  const plugin = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.receiver.bluetooth");
  if (!existsSync(join(plugin, "manifest.toml"))) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const m = readFileSync(join(plugin, "manifest.toml"), "utf8");
  assert.ok(/"receiver\.bluetooth\.control" = \{ kind = "none" \}/.test(m), "control needs no scope");
  const rt = readFileSync(join(plugin, "src", "runtime.rs"), "utf8");
  const brief = between(rt, "pub struct RemoteBrief {", "\n}");
  for (const k of ["pub device: DeviceBrief", "pub volume_percent: Option<u8>", "pub player: Option<PlayerInfo>"]) assert.ok(brief.includes(k), "the remote carries " + k);
  const bz = readFileSync(join(plugin, "src", "bluez.rs"), "utf8");
  const track = between(bz, "pub struct TrackInfo {", "\n}");
  for (const k of ["pub title: Option<String>", "pub artist: Option<String>", "pub album: Option<String>", "pub duration_ms: Option<u32>", "pub track_number: Option<u32>", "pub track_count: Option<u32>"]) assert.ok(track.includes(k), "a track carries " + k);
  assert.ok(/#\[serde\(rename_all = "snake_case"\)\]\s*pub enum PlayStatus \{/.test(bz), "statuses are snake_case words");
  for (const v of ["Playing", "Paused", "Stopped", "SeekingForward", "SeekingBack", "Error"]) assert.ok(between(bz, "pub enum PlayStatus {", "\n}").includes(v), v);
  for (const w of ["play", "pause", "stop", "next", "previous"]) assert.ok(new RegExp('"' + w + '" => Some\\(PlayerCommand::').test(bz), w + " is a command the Device takes");
});
