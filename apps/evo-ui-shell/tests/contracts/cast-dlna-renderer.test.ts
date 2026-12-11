// Contract: Settings > Cast turns the DLNA / UPnP renderer on and off.
//
// The renderer plugin answers three verbs on shelf audio.receiver:
// receiver.dlna.get_state (no capability), receiver.dlna.enable and
// receiver.dlna.disable (both write:network_admin). Each answers
// { v, state: { v, state, reason?, enabled, friendly_name, udn, port,
// last_update_at_ms } } and the subject audio_receiver_dlna carries the
// same envelope. It is off until the operator turns it on.
//
//  - Cast paints the state the device answers; until the read lands the
//    switch cannot be pressed. Nothing on the glass turns it on by itself
//    or says it is on by default.
//  - A press sends one verb: enable when the switch is off, disable when
//    it is on. While a send is in flight nothing else is sent. No probe,
//    no second send, no intent.apply.
//  - The write rides the stored-bearer rule (powerWriteSocket): with a
//    stored bearer a private socket that presents it (read at every
//    handshake, rotated on the bearer bus, closed on unmount); with none,
//    this hook's own anonymous socket. The read and the subject ride the
//    shared page socket, which is never given a bearer.
//  - A household lock paints the household line and opens the household
//    door; never Pair, never a bare refusal.
//  - The other Cast items stay listed as not yet available, and Cast is
//    partial, not available.
// Run:
//   node --experimental-strip-types --test tests/contracts/cast-dlna-renderer.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const helperPath = join(root, "features", "cast", "receiver-dlna.ts");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

async function helper(): Promise<typeof import("../../src/features/cast/receiver-dlna.ts")> {
  assert.ok(existsSync(helperPath), "features/cast/receiver-dlna.ts exists");
  return await import("../../src/features/cast/receiver-dlna.ts");
}

const ENVELOPE = {
  v: 1, state: "advertising", enabled: true, friendly_name: "Living room (evo)",
  udn: "2b5ef915-e6c6-4405-b2e4-3b227a88063e", port: 34713, last_update_at_ms: 1
};

test("the shelf, the three verbs, the payload, the subject", async () => {
  const h = await helper();
  assert.equal(h.RECEIVER_SHELF, "audio.receiver");
  assert.deepEqual(h.RECEIVER_DLNA_VERBS, {
    getState: "receiver.dlna.get_state",
    enable: "receiver.dlna.enable",
    disable: "receiver.dlna.disable"
  });
  assert.deepEqual(h.RECEIVER_DLNA_PAYLOAD, { v: 1 });
  assert.equal(h.RECEIVER_DLNA_SUBJECT, "audio_receiver_dlna");
});

test("the answer and the subject decode to the state; anything else is nothing", async () => {
  const h = await helper();
  const want = { phase: "advertising", reason: null, enabled: true, friendlyName: "Living room (evo)" };
  assert.deepEqual(h.decodeReceiverDlnaAnswer({ v: 1, state: ENVELOPE }), want);
  assert.deepEqual(
    h.decodeReceiverDlnaHappening({ type: "subject_state_changed", subject_type: "audio_receiver_dlna", new_state: ENVELOPE }),
    want
  );
  assert.deepEqual(
    h.decodeReceiverDlnaHappening({ happening: { type: "subject_state_changed", subject_type: "audio_receiver_dlna", new_state: ENVELOPE } }),
    want,
    "the wrapped frame too"
  );
  assert.equal(h.decodeReceiverDlnaHappening({ type: "subject_state_changed", subject_type: "storage_usb_drives", new_state: ENVELOPE }), null);
  assert.deepEqual(
    h.decodeReceiverDlnaAnswer({ v: 1, state: { ...ENVELOPE, state: "degraded", reason: "ssdp_bind", enabled: true } }),
    { phase: "degraded", reason: "ssdp_bind", enabled: true, friendlyName: "Living room (evo)" }
  );
  assert.deepEqual(
    h.decodeReceiverDlnaAnswer({ v: 1, state: { ...ENVELOPE, state: "disabled", enabled: false } })?.enabled,
    false
  );
  for (const bad of [null, {}, { v: 1 }, { v: 1, state: { ...ENVELOPE, state: "on" } }, { v: 1, state: { ...ENVELOPE, enabled: "yes" } }]) {
    assert.equal(h.decodeReceiverDlnaAnswer(bad), null, JSON.stringify(bad));
  }
});

test("a press sends the one verb that flips the operator switch", async () => {
  const h = await helper();
  assert.equal(h.receiverDlnaVerbFor(false), "receiver.dlna.enable", "off: turn it on");
  assert.equal(h.receiverDlnaVerbFor(true), "receiver.dlna.disable", "on (or degraded): turn it off");
});

test("the hook: read and subject on the shared socket; one write per press on the stored-bearer rule", () => {
  const hook = code(read("features/cast/useReceiverDlna.ts"));
  assert.ok(/useShelfSubject<ReceiverDlnaState>\(\{\s*shelf: RECEIVER_SHELF,\s*readRequestType: RECEIVER_DLNA_VERBS\.getState,/.test(hook), "the read is get_state through the one subject factory");
  const cfg = between(hook, "useShelfSubject<ReceiverDlnaState>({", "});");
  assert.ok(!/bearer/i.test(cfg), "the read and the subject present no bearer");
  assert.ok(/import \{ powerWriteSocket \} from "\.\.\/system\/power-write-socket";/.test(read("features/cast/useReceiverDlna.ts")), "the same rule function as the power and backup writes");
  const pick = between(hook, "const writeTransport = useCallback(", "}, [seedTransport]);");
  assert.ok(/if \(powerWriteSocket\(storedBearer\(\) !== undefined\) === "seed"\) \{\s*return seedTransport\(\);\s*\}/.test(pick), "no bearer: this hook's own anonymous socket");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\), bearerSource: storedBearer \}\)/.test(pick), "a stored bearer: a private socket that presents it");
  const seed = between(hook, "const seedTransport = useCallback(", "}, []);");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\) \}\)/.test(seed) && !/bearer/i.test(seed), "the write seed is anonymous");
  assert.ok(/onBearerChange\(/.test(hook) && /\.rotateBearer\(\)/.test(hook) && /void tx\.close\(\)/.test(hook) && /void seed\.close\(\)/.test(hook), "rotated on the bus, closed on unmount");
  const set = between(hook, "const setEnabled = useCallback(", "}, [writeTransport, setState]);");
  assert.equal((set.match(/pluginRequest\(/g) ?? []).length, 1, "one send per press");
  assert.ok(/pluginRequest\(transport, RECEIVER_SHELF, receiverDlnaVerbFor\(!next\), RECEIVER_DLNA_PAYLOAD\)/.test(set), "the verb that flips the switch, with the version payload");
  assert.ok(/const decoded = decodeReceiverDlnaAnswer\(r\.value\);\s*if \(decoded !== null\) setState\(decoded\);/.test(set), "the answer is what the glass paints");
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(set), "a refusal keeps its subclass");
  assert.ok(!/intent\.apply|setTimeout|setInterval|tryUseFrameworkTransport|writeRequest/.test(hook), "no probe, no poll, no shared-socket write, not the audio write path");
});

test("Cast: the state is painted, a press is guarded, a lock is the household door", () => {
  const cast = code(read("features/cast/CastGroup.tsx"));
  const press = between(cast, "const onToggle = async", "\n  };");
  assert.ok(/if \(busy \|\| state === null\) return;/.test(press), "nothing is sent before the read lands or while a send is in flight");
  assert.equal((press.match(/setEnabled\(/g) ?? []).length, 1, "one send");
  assert.ok(/const r = await setEnabled\(!state\.enabled\);/.test(press), "the press flips the operator switch the device reported");
  assert.ok(
    /if \(isHouseholdLocked\(r\)\) \{\s*setError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(press),
    "a lock paints the household line and opens the door"
  );
  assert.ok(!/PairDeviceFlow|setPairOpen|isPairRequired/.test(cast), "a lock never opens Pair");
  assert.ok(/checked=\{state\?\.enabled === true\}/.test(cast), "the switch shows what the device reported, off until it says on");
  assert.ok(/disabled=\{busy \|\| state === null\}/.test(cast));
  assert.equal((cast.match(/useHouseholdModal\(\)/g) ?? []).length, 1);
  // AirPlay receiver (named, with that row): AirPlay is live on its own row
  // (./cast-airplay-receiver.test.ts); the others stay listed as not yet
  // available.
  for (const k of ["settings.cast.item.roon", "settings.cast.item.spotify", "settings.cast.item.musiccast", "settings.cast.item.chromecast"]) {
    assert.ok(cast.includes(`t("${k}")`), k + " stays listed as not yet available");
  }
  assert.ok(!cast.includes('t("settings.cast.item.dlna")'), "DLNA is no longer a promise");
  assert.ok(/t\("settings\.placeholder\.reserved"\)/.test(cast));
});

test("Settings: Cast renders the live group and is partial", () => {
  const surface = read("features/system/SystemSurface.tsx");
  assert.ok(/cast: "partial",/.test(surface), "partial: one live item, the rest coming");
  assert.ok(/\{props\.group === "cast" \? <CastGroup \/> : null\}/.test(surface));
  assert.ok(!/props\.group === "cast" \? \(\s*<PlaceholderGroup/.test(surface), "no longer a placeholder");
});

test("the copy is ASCII, carries no row id, and never says on by default", () => {
  const keys = Object.keys(en).filter((k) => k.startsWith("cast.dlna."));
  assert.ok(keys.length >= 7, "the DLNA copy exists");
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    assert.ok(/^[\x20-\x7e]+$/.test(v), k + " is ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), k + " carries no row id");
    assert.ok(!/by default.*on|on by default|recommended|turned on for you/i.test(v), k + " never defaults it on");
  }
  assert.equal(en["cast.dlna.status.disabled"], "Off");
  for (const s of [read("features/cast/CastGroup.tsx"), read("features/cast/useReceiverDlna.ts")]) {
    assert.ok(!/\b[A-Z][0-9]\b/.test(code(s)), "no row id in source");
  }
});
