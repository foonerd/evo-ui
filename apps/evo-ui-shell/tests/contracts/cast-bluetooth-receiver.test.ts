// Contract: Settings > Cast turns the Bluetooth sink on and off, opens a
// bounded pairing window, and forgets a paired device - on the Device's
// verbs only.
//
// The sink answers six verbs on shelf audio.receiver: get_state (no
// scope); enable, disable, start_pairing { v: 1, seconds? },
// stop_pairing and forget_device { v: 1, address } (all
// write:network_admin, the same door as the DLNA renderer and AirPlay).
// Each answers { v, state: Envelope } and the subject
// audio_receiver_bluetooth carries the same Envelope: { v, state, reason?,
// enabled, friendly_name, adapter: { present, powered, address? },
// pairing?: { until_ms }, streaming?: { device: { address, name },
// since_ms }, blocked?, devices: [{ address, name, paired, connected }],
// last_update_at_ms }. It is off until the operator turns it on.
//
//  - Enabling lets paired devices connect; it never makes the device
//    visible. Only the explicit "pair a new device" press sends
//    start_pairing, with { v: 1 } - the Device's own default window - and
//    only while the sink is running. The window is shown with its end and
//    can be closed with stop_pairing. Nothing on the glass opens it on its
//    own or keeps it open.
//  - A degraded reason (bluetooth_unavailable, no_adapter,
//    adapter_blocked, endpoint_refused) and a blocked source
//    (capture_busy, playback_refused, loopback_unavailable,
//    transport_refused, unsupported_rate) each read as a sentence.
//  - Forget asks first, and sends forget_device only for a paired device
//    the Device listed; cancel sends nothing.
//  - A press is one send; nothing else is sent while it is in flight. The
//    writes ride the stored-bearer rule; the read and the subject ride the
//    shared page socket. A household lock opens the household door.
//  - The AirPlay and DLNA rows are as they were.
// Run:
//   node --experimental-strip-types --test tests/contracts/cast-bluetooth-receiver.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const castDir = join(root, "features", "cast");
const helperPath = join(castDir, "receiver-bluetooth.ts");
const hookPath = join(castDir, "useReceiverBluetooth.ts");
const rowPath = join(castDir, "BluetoothReceiverRow.tsx");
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

async function helper(): Promise<typeof import("../../src/features/cast/receiver-bluetooth.ts")> {
  assert.ok(existsSync(helperPath), "features/cast/receiver-bluetooth.ts exists");
  return await import("../../src/features/cast/receiver-bluetooth.ts");
}

const PHONE = { address: "AA:BB:CC:DD:EE:01", name: "Lab phone", paired: true, connected: true };
const ENVELOPE = {
  v: 1, state: "connected", enabled: true, friendly_name: "Living room",
  adapter: { present: true, powered: true, address: "00:11:22:33:44:55" },
  devices: [PHONE, { address: "AA:BB:CC:DD:EE:02", name: "Old tablet", paired: true, connected: false }],
  last_update_at_ms: 1
};

test("the shelf, the six verbs, the subject, the reasons, the blocked codes", async () => {
  const h = await helper();
  assert.equal(h.BT_SHELF, "audio.receiver");
  assert.deepEqual(h.BT_VERBS, {
    getState: "receiver.bluetooth.get_state",
    enable: "receiver.bluetooth.enable",
    disable: "receiver.bluetooth.disable",
    startPairing: "receiver.bluetooth.start_pairing",
    stopPairing: "receiver.bluetooth.stop_pairing",
    forgetDevice: "receiver.bluetooth.forget_device"
  });
  assert.equal(h.BT_SUBJECT, "audio_receiver_bluetooth");
  assert.deepEqual(h.BT_PAYLOAD, { v: 1 });
  assert.deepEqual([...h.BT_REASONS], ["bluetooth_unavailable", "no_adapter", "adapter_blocked", "endpoint_refused"]);
  assert.deepEqual([...h.BT_BLOCKED], ["capture_busy", "playback_refused", "loopback_unavailable", "transport_refused", "unsupported_rate"]);
});

test("the envelope decodes: the phase, the radio, the window, the devices, the stream, the blocked source; nothing else is carried", async () => {
  const h = await helper();
  const want = {
    phase: "connected", reason: null, enabled: true, friendlyName: "Living room",
    adapterPresent: true, pairingUntilMs: null, streaming: null, blocked: null,
    devices: [
      { address: "AA:BB:CC:DD:EE:01", name: "Lab phone", paired: true, connected: true },
      { address: "AA:BB:CC:DD:EE:02", name: "Old tablet", paired: true, connected: false }
    ]
  };
  assert.deepEqual(h.decodeBluetoothAnswer({ v: 1, state: ENVELOPE }), want);
  assert.deepEqual(h.decodeBluetoothHappening({ type: "subject_state_changed", subject_type: "audio_receiver_bluetooth", new_state: ENVELOPE }), want);
  assert.deepEqual(h.decodeBluetoothHappening({ happening: { type: "subject_state_changed", subject_type: "audio_receiver_bluetooth", new_state: ENVELOPE } }), want);
  assert.equal(h.decodeBluetoothHappening({ type: "subject_state_changed", subject_type: "audio_receiver_airplay", new_state: ENVELOPE }), null, "not the AirPlay subject");
  assert.equal(h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, state: "pairing", pairing: { until_ms: 5000 } } })?.pairingUntilMs, 5000);
  assert.deepEqual(
    h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, state: "streaming", streaming: { device: { address: PHONE.address, name: PHONE.name }, since_ms: 9 } } })?.streaming,
    { address: PHONE.address, name: PHONE.name, sinceMs: 9 }
  );
  assert.equal(h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, blocked: "capture_busy" } })?.blocked, "capture_busy");
  assert.deepEqual(
    h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, state: "degraded", reason: "adapter_blocked", devices: [] } }),
    { ...want, phase: "degraded", reason: "adapter_blocked", devices: [] }
  );
  const leaked = h.decodeBluetoothAnswer({ v: 1, state: { ...ENVELOPE, link_key: "secret", devices: [{ ...PHONE, link_key: "secret" }] } });
  assert.ok(leaked !== null && !JSON.stringify(leaked).includes("secret"), "nothing beyond the named fields is carried");
  for (const bad of [null, {}, { v: 1 }, { v: 1, state: { ...ENVELOPE, state: "on" } }, { v: 1, state: { ...ENVELOPE, enabled: "yes" } }, { v: 1, state: { ...ENVELOPE, devices: "none" } }]) {
    assert.equal(h.decodeBluetoothAnswer(bad), null, JSON.stringify(bad));
  }
});

test("the payloads: pairing is { v: 1 }, the Device's own window; forget names one paired device the Device listed", async () => {
  const h = await helper();
  assert.deepEqual(h.BT_START_PAIRING_PAYLOAD, { v: 1 }, "no window length the glass makes up");
  const state = h.decodeBluetoothAnswer({ v: 1, state: ENVELOPE });
  assert.ok(state !== null);
  assert.deepEqual(h.forgetDevicePayload(PHONE.address, state), { v: 1, address: PHONE.address });
  assert.deepEqual(Object.keys(h.forgetDevicePayload(PHONE.address, state) ?? {}), ["v", "address"]);
  assert.equal(h.forgetDevicePayload("AA:BB:CC:DD:EE:99", state), null, "not a device the Device listed");
  assert.equal(h.forgetDevicePayload("not-an-address", state), null);
  const unpaired = { ...state, devices: [{ ...state.devices[0], paired: false }] };
  assert.equal(h.forgetDevicePayload(PHONE.address, unpaired), null, "only a paired device");
  assert.equal(h.canPair(state), true, "a running sink may open a window");
  assert.equal(h.canPair({ ...state, phase: "pairing" }), false, "an open window is closed, not reopened, from the glass");
  for (const p of ["disabled", "starting", "degraded"]) assert.equal(h.canPair({ ...state, phase: p }), false, p + ": no window");
});

test("the lines: every reason and every blocked code reads as a sentence; an unknown one names its code inside one", async () => {
  const h = await helper();
  for (const r of h.BT_REASONS) {
    const key = h.bluetoothReasonKey(r);
    assert.ok(key !== null);
    const v = (en as Record<string, string>)[key];
    assert.ok(typeof v === "string" && /^[\x20-\x7e]+$/.test(v) && !v.includes(r), key);
  }
  for (const r of h.BT_BLOCKED) {
    const key = h.bluetoothBlockedKey(r);
    assert.ok(key !== null);
    const v = (en as Record<string, string>)[key];
    assert.ok(typeof v === "string" && /^[\x20-\x7e]+$/.test(v) && !v.includes(r), key);
  }
  assert.equal(h.bluetoothReasonKey("new_reason"), null);
  assert.match((en as Record<string, string>)["cast.bluetooth.status.degradedOther"], /\{reason\}/);
  assert.match((en as Record<string, string>)["cast.bluetooth.blocked.other"], /\{code\}/);
});

test("the hook: read and subject on the shared socket; one write site on the stored-bearer rule; the answer is what is painted", () => {
  const raw = read(hookPath);
  const hook = code(raw);
  assert.ok(/useShelfSubject<BluetoothState>\(\{\s*shelf: BT_SHELF,\s*readRequestType: BT_VERBS\.getState,/.test(hook));
  assert.ok(!/bearer/i.test(between(hook, "useShelfSubject<BluetoothState>({", "});")), "the read and the subject present no bearer");
  assert.ok(/import \{ powerWriteSocket \} from "\.\.\/system\/power-write-socket";/.test(raw));
  const pick = between(hook, "const writeTransport = useCallback(", "}, [seedTransport]);");
  assert.ok(/if \(powerWriteSocket\(storedBearer\(\) !== undefined\) === "seed"\) \{\s*return seedTransport\(\);\s*\}/.test(pick));
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\), bearerSource: storedBearer \}\)/.test(pick));
  assert.ok(/onBearerChange\(/.test(hook) && /\.rotateBearer\(\)/.test(hook) && /void tx\.close\(\)/.test(hook) && /void seed\.close\(\)/.test(hook));
  assert.equal((hook.match(/pluginRequest\(/g) ?? []).length, 1, "one write site");
  const send = between(hook, "const send = useCallback(", "}, [writeTransport, setState]);");
  assert.ok(/pluginRequest\(transport, BT_SHELF, verb, payload\)/.test(send));
  assert.ok(/const decoded = decodeBluetoothAnswer\(r\.value\);\s*if \(decoded !== null\) setState\(decoded\);/.test(send));
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(send));
  for (const [fn, expr] of [
    ["setEnabled", /send\(next \? BT_VERBS\.enable : BT_VERBS\.disable, BT_PAYLOAD\)/],
    ["startPairing", /send\(BT_VERBS\.startPairing, BT_START_PAIRING_PAYLOAD\)/],
    ["stopPairing", /send\(BT_VERBS\.stopPairing, BT_PAYLOAD\)/],
    ["forgetDevice", /send\(BT_VERBS\.forgetDevice, payload\)/]
  ] as const) {
    assert.ok(expr.test(between(hook, "const " + fn + " = useCallback(", "}, [")), fn + " sends its one verb");
  }
  assert.ok(/const payload = forgetDevicePayload\(address, state\);\s*if \(payload === null\) \{\s*return \{ ok: false,/.test(hook), "forget sends nothing for a device the Device did not list");
  assert.ok(!/useState|console\.|intent\.apply|setTimeout|setInterval|writeRequest/.test(hook));
});

test("the row: on Cast; the switch shows the device; enable never opens a window; pairing only on its own press while running; forget asks first; a lock is the household door", () => {
  const cast = code(read(join(castDir, "CastGroup.tsx")));
  assert.ok(/<BluetoothReceiverRow \/>/.test(cast) && /<AirplayReceiverRow \/>/.test(cast), "Cast renders the Bluetooth row beside AirPlay");
  const raw = read(rowPath);
  const row = code(raw);
  assert.ok(/checked=\{state\?\.enabled === true\}/.test(row) && /disabled=\{busy \|\| state === null\}/.test(row));
  const toggle = between(row, "const onToggle = (): void => {", "\n  };");
  assert.ok(/void run\(\(\) => setEnabled\(!state\.enabled\)\);/.test(toggle), "the switch sends enable or disable, one send");
  assert.ok(!/startPairing/.test(toggle), "enabling never opens a pairing window");
  const runFn = between(row, "const run = async", "\n  };");
  assert.ok(/if \(busy \|\| state === null\) return;/.test(runFn));
  assert.ok(/if \(isHouseholdLocked\(r\)\) \{\s*setError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(runFn));
  assert.equal((row.match(/run\(startPairing\)/g) ?? []).length, 1, "one place opens a window");
  assert.ok(/canPair\(state\) \? \(/.test(row) && /onClick=\{\(\) => void run\(startPairing\)\}/.test(row), "the pair button only while the sink is running");
  assert.ok(/state\.phase === "pairing" \? \(/.test(row) && /onClick=\{\(\) => void run\(stopPairing\)\}/.test(row), "an open window can be closed");
  assert.ok(/<ConfirmDialog/.test(row) && /onConfirm=\{\(\) => void onForgetConfirm\(\)\}/.test(row) && /onCancel=\{\(\) => setForgetAsk\(null\)\}/.test(row), "forget asks first; cancel sends nothing");
  assert.ok(/onClick=\{\(\) => setForgetAsk\(d\)\}/.test(row) && !/forgetDevice\(/.test(between(row, '<ul className="audio-named-output-rows">', "</ul>")), "the device list only asks");
  assert.ok(/bluetoothReasonKey\(/.test(row) && /bluetoothBlockedKey\(/.test(row), "reasons and blocked codes read as sentences");
  assert.ok(!/PasswordField|PairDeviceFlow|isPairRequired|setInterval|setTimeout|console\./.test(row));
});

test("the copy is ASCII, carries no row id, never says it is visible unless a window is open", () => {
  const keys = Object.keys(en).filter((k) => k.startsWith("cast.bluetooth."));
  assert.ok(keys.length >= 20);
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    assert.ok(/^[\x20-\x7e]+$/.test(v), k + " is ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), k + " carries no row id");
    assert.ok(!/on by default|always visible|always discoverable/i.test(v), k + " never claims it is on or visible by default");
  }
  assert.equal(en["cast.bluetooth.status.disabled"], "Off");
  assert.ok(/paired/i.test(en["cast.bluetooth.help"]) && /new/i.test(en["cast.bluetooth.help"]), "the help says enabling serves paired devices and pairing is separate");
  for (const p of [helperPath, hookPath, rowPath]) assert.ok(!/\b[A-Z][0-9]\b/.test(code(read(p))));
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: the six verbs on audio.receiver, the gates, the envelope, the window, the reasons", (t) => {
  const plugin = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.receiver.bluetooth");
  if (!existsSync(join(plugin, "manifest.toml"))) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const m = readFileSync(join(plugin, "manifest.toml"), "utf8");
  assert.ok(/shelf = "audio\.receiver"/.test(m));
  assert.ok(/"receiver\.bluetooth\.get_state" = \{ kind = "none" \}/.test(m));
  for (const v of ["enable", "disable", "start_pairing", "stop_pairing", "forget_device"]) {
    assert.ok(new RegExp('"receiver\\.bluetooth\\.' + v + '" = \\{ kind = "write", scope = "network_admin" \\}').test(m), v + " at write:network_admin");
  }
  const rt = readFileSync(join(plugin, "src", "runtime.rs"), "utf8");
  const env = between(rt, "pub struct Envelope {", "\n}");
  for (const k of ["pub state: &'static str", "pub reason: Option<String>", "pub enabled: bool", "pub friendly_name: String", "pub adapter: AdapterBrief", "pub pairing: Option<PairingInfo>", "pub streaming: Option<StreamingInfo>", "pub blocked: Option<String>", "pub devices: Vec<DeviceInfo>"]) {
    assert.ok(env.includes(k), "the envelope carries " + k);
  }
  assert.ok(/pub const SUBJECT_TYPE: &str = "audio_receiver_bluetooth";/.test(rt));
  assert.ok(/pub const WINDOW_DEFAULT: u32 = 120;/.test(rt) && /pub const WINDOW_MAX: u32 = 300;/.test(rt), "the Device's own window");
  for (const r of ["bluetooth_unavailable", "no_adapter", "adapter_blocked", "endpoint_refused"]) assert.ok(rt.includes('"' + r + '"'), r);
  assert.ok(/serde_json::json!\(\{ "v": 1, "state": env \}\)/.test(rt), "each verb answers { v, state }");
  const bz = readFileSync(join(plugin, "src", "bluez.rs"), "utf8");
  const dev = between(bz, "pub struct DeviceInfo {", "\n}");
  for (const k of ["pub address: String", "pub name: String", "pub paired: bool", "pub connected: bool"]) assert.ok(dev.includes(k), "a device carries " + k);
});
