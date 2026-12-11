// Contract: Settings > Cast turns the AirPlay receiver on and off, and
// About carries one line on the Apple-derived interoperability data.
//
// The receiver plugin answers three verbs on shelf audio.receiver:
// receiver.airplay.get_state (no scope), receiver.airplay.enable
// { v: 1, password? } and receiver.airplay.disable { v: 1 } (both
// write:network_admin, the same door as the DLNA renderer). Each answers
// { v, state: { v, state, reason?, enabled, friendly_name, port, open,
// session?, last_update_at_ms } }, and the subject audio_receiver_airplay
// carries the same envelope. It is off until the operator turns it on.
//
//  - Cast paints the state the device answers: off, starting, on under the
//    name senders show (which may carry #N), playing from a sender, or on
//    but degraded with a reason - avahi_unavailable, loopback_unavailable,
//    port_bind_failed, playback_refused, capture_busy, name_unavailable -
//    painted as a sentence. Until the read lands the switch cannot be pressed.
//  - Turning it on asks first for an optional pairing password. Empty is
//    open (any device on the network may send); 1 to 128 printable
//    characters is the password. The password goes only into the enable
//    payload: it is never kept after the send, never painted back, never
//    in the state, and never in a message. Cancel sends nothing. Turning it
//    off sends disable { v: 1 }.
//  - A press is one send; while it is in flight nothing else is sent. The
//    write rides the stored-bearer rule; the read and the subject ride the
//    shared page socket. A household lock opens the household door.
//  - About: one line, the NOTICE disclosure - no licence screen.
// Run:
//   node --experimental-strip-types --test tests/contracts/cast-airplay-receiver.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const castDir = join(root, "features", "cast");
const helperPath = join(castDir, "receiver-airplay.ts");
const hookPath = join(castDir, "useReceiverAirplay.ts");
const rowPath = join(castDir, "AirplayReceiverRow.tsx");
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

async function helper(): Promise<typeof import("../../src/features/cast/receiver-airplay.ts")> {
  assert.ok(existsSync(helperPath), "features/cast/receiver-airplay.ts exists");
  return await import("../../src/features/cast/receiver-airplay.ts");
}

const ENVELOPE = {
  v: 1, state: "advertising", enabled: true, friendly_name: "Living room (evo) #2",
  port: 7000, open: false, last_update_at_ms: 1
};

test("the shelf, the three verbs, the subject, the reasons", async () => {
  const h = await helper();
  assert.equal(h.AIRPLAY_SHELF, "audio.receiver");
  assert.deepEqual(h.AIRPLAY_VERBS, {
    getState: "receiver.airplay.get_state",
    enable: "receiver.airplay.enable",
    disable: "receiver.airplay.disable"
  });
  assert.equal(h.AIRPLAY_SUBJECT, "audio_receiver_airplay");
  assert.deepEqual(h.AIRPLAY_DISABLE_PAYLOAD, { v: 1 });
  assert.deepEqual([...h.AIRPLAY_REASONS], ["avahi_unavailable", "loopback_unavailable", "port_bind_failed", "playback_refused", "capture_busy", "name_unavailable"]);
});

test("the envelope decodes; the name is painted as given, #N and all; a session names its sender; nothing carries a password", async () => {
  const h = await helper();
  const want = { phase: "advertising", reason: null, enabled: true, friendlyName: "Living room (evo) #2", open: false, session: null };
  assert.deepEqual(h.decodeAirplayAnswer({ v: 1, state: ENVELOPE }), want);
  assert.deepEqual(h.decodeAirplayHappening({ type: "subject_state_changed", subject_type: "audio_receiver_airplay", new_state: ENVELOPE }), want);
  assert.deepEqual(h.decodeAirplayHappening({ happening: { type: "subject_state_changed", subject_type: "audio_receiver_airplay", new_state: ENVELOPE } }), want, "the wrapped frame too");
  assert.equal(h.decodeAirplayHappening({ type: "subject_state_changed", subject_type: "audio_receiver_dlna", new_state: ENVELOPE }), null, "not the DLNA subject");
  assert.deepEqual(
    h.decodeAirplayAnswer({ v: 1, state: { ...ENVELOPE, state: "session", session: { peer: "192.0.2.7", since_ms: 5 } } })?.session,
    { peer: "192.0.2.7", sinceMs: 5 }
  );
  assert.deepEqual(
    h.decodeAirplayAnswer({ v: 1, state: { ...ENVELOPE, state: "degraded", reason: "name_unavailable" } }),
    { ...want, phase: "degraded", reason: "name_unavailable" }
  );
  const leaked = h.decodeAirplayAnswer({ v: 1, state: { ...ENVELOPE, password: "sekrit" } });
  assert.ok(leaked !== null && !Object.values(leaked).includes("sekrit") && !("password" in leaked), "a password in an answer is never carried");
  for (const bad of [null, {}, { v: 1 }, { v: 1, state: { ...ENVELOPE, state: "on" } }, { v: 1, state: { ...ENVELOPE, enabled: "yes" } }, { v: 1, state: { ...ENVELOPE, open: 1 } }]) {
    assert.equal(h.decodeAirplayAnswer(bad), null, JSON.stringify(bad));
  }
});

test("the enable payload: empty is open, 1 to 128 printable characters is the password, anything else sends nothing", async () => {
  const h = await helper();
  assert.deepEqual(h.airplayEnablePayload(""), { v: 1 }, "open: no password key at all");
  assert.deepEqual(h.airplayEnablePayload("s3cret pass"), { v: 1, password: "s3cret pass" }, "as typed");
  assert.deepEqual(Object.keys(h.airplayEnablePayload("x") ?? {}), ["v", "password"]);
  assert.deepEqual(h.airplayEnablePayload("a".repeat(128)), { v: 1, password: "a".repeat(128) });
  assert.equal(h.airplayEnablePayload("a".repeat(129)), null, "too long");
  assert.equal(h.airplayEnablePayload("line\nbreak"), null, "a control character");
  assert.equal(h.airplayEnablePayload("tab\there"), null);
});

test("the reasons read as sentences, never bare codes; an unknown one names its code in a sentence", async () => {
  const h = await helper();
  for (const r of h.AIRPLAY_REASONS) {
    const key = h.airplayReasonKey(r);
    assert.ok(key !== null, r + " has a line");
    const line = (en as Record<string, string>)[key];
    assert.ok(typeof line === "string" && /^[\x20-\x7e]+$/.test(line), key + " is ASCII");
    assert.ok(!line.includes(r), key + " is not the bare code");
  }
  assert.match((en as Record<string, string>)["cast.airplay.status.name_unavailable"], /name/i);
  // capture_busy (named, with that row): a sender was refused because the
  // player is playing another capture. It has its own line and never falls
  // through to the generic one.
  assert.equal(h.airplayReasonKey("capture_busy"), "cast.airplay.status.capture_busy", "capture_busy has its own line");
  assert.match((en as Record<string, string>)["cast.airplay.status.capture_busy"], /another source/i);
  assert.notEqual((en as Record<string, string>)["cast.airplay.status.capture_busy"], (en as Record<string, string>)["cast.airplay.status.degradedOther"]);
  assert.equal(h.airplayReasonKey("something_new"), null);
  assert.match((en as Record<string, string>)["cast.airplay.status.degradedOther"], /\{reason\}/);
});

test("the hook: read and subject on the shared socket; one write per press on the stored-bearer rule; the password is never kept", () => {
  const raw = read(hookPath);
  const hook = code(raw);
  assert.ok(/useShelfSubject<AirplayState>\(\{\s*shelf: AIRPLAY_SHELF,\s*readRequestType: AIRPLAY_VERBS\.getState,/.test(hook), "the read is get_state through the one subject factory");
  const cfg = between(hook, "useShelfSubject<AirplayState>({", "});");
  assert.ok(!/bearer/i.test(cfg), "the read and the subject present no bearer");
  assert.ok(/import \{ powerWriteSocket \} from "\.\.\/system\/power-write-socket";/.test(raw));
  const pick = between(hook, "const writeTransport = useCallback(", "}, [seedTransport]);");
  assert.ok(/if \(powerWriteSocket\(storedBearer\(\) !== undefined\) === "seed"\) \{\s*return seedTransport\(\);\s*\}/.test(pick));
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\), bearerSource: storedBearer \}\)/.test(pick));
  assert.ok(/onBearerChange\(/.test(hook) && /\.rotateBearer\(\)/.test(hook) && /void tx\.close\(\)/.test(hook) && /void seed\.close\(\)/.test(hook));
  const set = between(hook, "const setEnabled = useCallback(", "}, [writeTransport, setState]);");
  assert.equal((set.match(/pluginRequest\(/g) ?? []).length, 1, "one send per press");
  assert.ok(/const payload = next \? airplayEnablePayload\(password\) : AIRPLAY_DISABLE_PAYLOAD;\s*if \(payload === null\) \{\s*return \{ ok: false,/.test(set), "a password outside the rule sends nothing");
  assert.ok(/pluginRequest\(transport, AIRPLAY_SHELF, next \? AIRPLAY_VERBS\.enable : AIRPLAY_VERBS\.disable, payload\)/.test(set));
  assert.ok(/const decoded = decodeAirplayAnswer\(r\.value\);\s*if \(decoded !== null\) setState\(decoded\);/.test(set), "the answer is what the glass paints");
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(set));
  assert.ok(!/useState|useRef<string|console\./.test(hook), "the hook keeps no password and logs nothing");
  assert.ok(!/intent\.apply|setTimeout|setInterval|writeRequest/.test(hook));
});

test("the row: on the Cast group; the switch shows the device; turning on asks first; the password goes only into the send and is cleared; off is one send; a lock is the household door", () => {
  const cast = code(read(join(castDir, "CastGroup.tsx")));
  assert.ok(/<AirplayReceiverRow \/>/.test(cast), "Cast renders the AirPlay row");
  assert.ok(!/t\("settings\.cast\.item\.airplay"\)/.test(cast), "AirPlay is no longer a promise");
  const rawRow = read(rowPath);
  const row = code(rawRow);
  assert.ok(/checked=\{state\?\.enabled === true\}/.test(row) && /disabled=\{busy \|\| state === null\}/.test(row), "the switch shows what the device reported");
  const toggle = between(row, "const onToggle = (): void => {", "\n  };");
  assert.ok(/if \(busy \|\| state === null\) return;/.test(toggle));
  assert.ok(/if \(state\.enabled\) \{\s*void send\(false\);\s*return;\s*\}/.test(toggle), "on: off is one send");
  assert.ok(/setAsking\(true\);/.test(toggle) && !/send\(true\)/.test(toggle), "off: turning on asks first");
  const send = between(row, "const send = async (next: boolean): Promise<void> => {", "\n  };");
  assert.ok(/if \(busy \|\| state === null\) return;/.test(send), "nothing while a send is in flight");
  assert.ok(/const typed = next \? password : "";/.test(send));
  assert.ok(/if \(next && airplayEnablePayload\(typed\) === null\) return;/.test(send));
  assert.equal((send.match(/setEnabled\(/g) ?? []).length, 1, "one send");
  assert.ok(/const r = await setEnabled\(next, typed\);/.test(send));
  assert.ok(send.indexOf('setPassword("")') > send.indexOf("await setEnabled(") && send.indexOf('setPassword("")') < send.indexOf("if (r.ok)"), "the password is cleared as soon as the send is answered, whatever the answer");
  assert.ok(/if \(isHouseholdLocked\(r\)\) \{\s*setError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(send));
  assert.ok(/onClick=\{\(\) => void send\(true\)\}/.test(row), "Turn on sends");
  assert.ok(/onClick=\{onCancel\}/.test(row) && /const onCancel = \(\): void => \{\s*setAsking\(false\);\s*setPassword\(""\);\s*\};/.test(row), "cancel sends nothing and forgets the password");
  const input = between(rawRow, 'id="cast-airplay-password"', "/>");
  assert.ok(/type="password"/.test(input) && /autoComplete="new-password"/.test(input) && /maxLength=\{AIRPLAY_PASSWORD_MAX\}/.test(input), "a password field");
  assert.ok(/value=\{password\}/.test(input));
  assert.ok(!/\{password\}/.test(rawRow.replace("value={password}", "")), "the password is painted nowhere but its own field");
  assert.ok(!/t\([^)]*\bpassword\b/.test(row), "and never in a line");
  assert.ok(!/PasswordField|PairDeviceFlow|isPairRequired|console\./.test(row), "a plain field; a lock never opens Pair; nothing logged");
  assert.ok(/airplayReasonKey\(/.test(row) && /cast\.airplay\.status\.degradedOther/.test(row), "a reason reads as a sentence");
  assert.ok(/state\.friendlyName/.test(row), "the name senders show");
});

test("About: one line, the NOTICE disclosure; no licence screen", () => {
  const surface = read(join(root, "features", "system", "SystemSurface.tsx"));
  const about = between(surface, "function AboutGroup(", "\n}\n");
  assert.equal((about.match(/t\("settings\.about\.airplayNotice"\)/g) ?? []).length, 1, "one line");
  assert.ok(about.indexOf('t("settings.about.airplayNotice")') < about.indexOf("<CreditsPanel />"), "beside the credits");
  const line = (en as Record<string, string>)["settings.about.airplayNotice"];
  assert.ok(typeof line === "string" && /^[\x20-\x7e]+$/.test(line), "ASCII");
  assert.ok(/Apple/.test(line) && /NOTICE/.test(line), "it names the Apple-derived data and the NOTICE");
  assert.ok(!/licen[cs]e screen|LicenseScreen|LicenceScreen|NoticeSurface|NoticePanel/.test(surface), "no licence screen");
});

test("the copy is ASCII, carries no row id, and never says on by default", () => {
  const keys = Object.keys(en).filter((k) => k.startsWith("cast.airplay."));
  assert.ok(keys.length >= 15, "the AirPlay copy exists");
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    assert.ok(/^[\x20-\x7e]+$/.test(v), k + " is ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), k + " carries no row id");
    assert.ok(!/on by default|turned on for you|recommended/i.test(v), k + " never defaults it on");
  }
  assert.equal(en["cast.airplay.status.disabled"], "Off");
  assert.ok(!("settings.cast.item.airplay" in en), "the promise is gone");
  for (const p of [helperPath, hookPath, rowPath]) assert.ok(!/\b[A-Z][0-9]\b/.test(code(read(p))), "no row id in source");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin: the three verbs on audio.receiver, the gates, the envelope keys, the reasons", (t) => {
  const plugin = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.receiver.airplay");
  if (!existsSync(join(plugin, "manifest.toml"))) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const m = readFileSync(join(plugin, "manifest.toml"), "utf8");
  assert.ok(/shelf = "audio\.receiver"/.test(m));
  assert.ok(/"receiver\.airplay\.get_state" = \{ kind = "none" \}/.test(m));
  assert.ok(/"receiver\.airplay\.enable" = \{ kind = "write", scope = "network_admin" \}/.test(m));
  assert.ok(/"receiver\.airplay\.disable" = \{ kind = "write", scope = "network_admin" \}/.test(m));
  const rt = readFileSync(join(plugin, "src", "runtime.rs"), "utf8");
  const env = between(rt, "pub struct Envelope {", "\n}");
  for (const k of ["pub v: u32", "pub state: &'static str", "pub reason: Option<String>", "pub enabled: bool", "pub friendly_name: String", "pub open: bool", "pub session: Option<SessionInfo>"]) {
    assert.ok(env.includes(k), "the envelope carries " + k);
  }
  assert.ok(!/password/.test(env.replace(/\/\/\/[^\n]*/g, "")), "the envelope carries no password");
  assert.ok(/pub const SUBJECT_TYPE: &str = "audio_receiver_airplay";/.test(rt));
  for (const r of ["avahi_unavailable", "loopback_unavailable", "port_bind_failed", "playback_refused", "capture_busy", "name_unavailable"]) {
    assert.ok(rt.includes('"' + r + '"'), "the plugin can degrade with " + r);
  }
  assert.ok(/serde_json::json!\(\{ "v": 1, "state": env \}\)/.test(rt), "each verb answers { v, state }");
});
