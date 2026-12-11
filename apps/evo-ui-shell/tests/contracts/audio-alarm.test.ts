// Contract: the operator sees, sets and clears the alarm on the Alarms
// surface (./alarms-surface-home.test.ts), and nowhere else.
//
// On open the surface reads alarm.get { v: 1 } on audio.alarm: { v, alarm:
// { weekdays, time, playlist_name } } is the alarm on screen and fills the
// form once; { v, alarm: null } is no alarm. Until the read lands the
// surface says it is reading. The operator names weekdays (in the order
// given), a local time and a playlist; typing sends nothing. Set sends
// alarm.set { v: 1, weekdays, time, playlist_name } once; clear sends
// alarm.clear { v: 1 } once. A bad form - empty weekdays, a day twice, a
// token outside mon..sun, a time that is not HH:MM 00-23 / 00-59, an empty
// trimmed playlist name - sends nothing and the alarm on screen stays. A
// successful set answer is the alarm on screen, weekdays in the order
// answered; a refused set leaves it. A clear answered ok leaves no alarm.
// Both writes go through one alarmVerb site on the Alarms hook, on the
// stored-bearer rule the backup, timezone and updater writes use; the
// read rides the hook's anonymous socket. While a send is in flight
// nothing else is sent. A household lock opens the household door.
// Run:
//   node --experimental-strip-types --test tests/contracts/audio-alarm.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const alarmsDir = join(root, "features", "alarms");
const helperPath = join(alarmsDir, "alarm.ts");
const read = (p: string): string => {
  assert.ok(existsSync(p), p.slice(root.length + 1) + " exists");
  return readFileSync(p, "utf8");
};
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

async function helper(): Promise<typeof import("../../src/features/alarms/alarm.ts")> {
  assert.ok(existsSync(helperPath), "features/alarms/alarm.ts exists");
  return await import("../../src/features/alarms/alarm.ts");
}

test("the shelf, the three verbs, the read payload, the seven tokens", async () => {
  const h = await helper();
  assert.equal(h.ALARM_SHELF, "audio.alarm");
  assert.deepEqual(h.ALARM_VERBS, { set: "alarm.set", clear: "alarm.clear", get: "alarm.get" });
  assert.deepEqual(h.ALARM_READ_PAYLOAD, { v: 1 });
  assert.deepEqual([...h.ALARM_WEEKDAYS], ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]);
});

test("the set payload keeps the operator's order; a bad form is null", async () => {
  const { alarmSetPayload } = await helper();
  assert.deepEqual(alarmSetPayload(["fri", "mon", "wed"], "07:30", "  Morning "), { weekdays: ["fri", "mon", "wed"], time: "07:30", playlist_name: "Morning" }, "the order given, not reordered");
  assert.deepEqual(Object.keys(alarmSetPayload(["mon"], "00:00", "A") ?? {}), ["weekdays", "time", "playlist_name"]);
  assert.deepEqual(alarmSetPayload(["sun"], "23:59", "A")?.time, "23:59", "the edges are inside");
  assert.equal(alarmSetPayload([], "07:30", "Morning"), null, "empty weekdays");
  assert.equal(alarmSetPayload(["mon", "mon"], "07:30", "Morning"), null, "a day named twice");
  assert.equal(alarmSetPayload(["mon", "Mon"], "07:30", "Morning"), null, "a token outside the seven (case)");
  assert.equal(alarmSetPayload(["monday"], "07:30", "Morning"), null, "a token outside the seven");
  for (const bad of ["7:30", "07:3", "24:00", "07:60", "0730", "07:30:00", " 07:30", "ab:cd", ""]) {
    assert.equal(alarmSetPayload(["mon"], bad, "Morning"), null, `time ${JSON.stringify(bad)}`);
  }
  assert.equal(alarmSetPayload(["mon"], "07:30", "   "), null, "an empty trimmed playlist name");
  assert.ok(!/\.sort\(/.test(code(read(helperPath))), "nothing is reordered");
});

test("toggling a day appends it or takes it out, never reorders", async () => {
  const { toggleWeekday } = await helper();
  assert.deepEqual(toggleWeekday([], "fri"), ["fri"]);
  assert.deepEqual(toggleWeekday(["fri"], "mon"), ["fri", "mon"]);
  assert.deepEqual(toggleWeekday(["fri", "mon", "wed"], "mon"), ["fri", "wed"]);
});

test("the answers decode: set is the alarm in the order answered; clear ok is true; the read is an alarm or none", async () => {
  const { decodeAlarmAnswer, decodeAlarmCleared, decodeAlarmRead } = await helper();
  assert.deepEqual(decodeAlarmAnswer({ v: 1, alarm: { weekdays: ["sat", "mon"], time: "09:15", playlist_name: "Weekend" } }), { weekdays: ["sat", "mon"], time: "09:15", playlistName: "Weekend" });
  assert.equal(decodeAlarmAnswer({ v: 1, alarm: { weekdays: [], time: "09:15", playlist_name: "W" } }), null);
  assert.equal(decodeAlarmAnswer({ v: 1, alarm: { weekdays: ["mon"], time: 915, playlist_name: "W" } }), null);
  assert.equal(decodeAlarmAnswer({ v: 1, alarm: { weekdays: ["mon"], time: "09:15", playlist_name: "" } }), null);
  assert.equal(decodeAlarmAnswer({ v: 1 }), null);
  assert.equal(decodeAlarmCleared({ v: 1, status: "ok" }), true);
  assert.equal(decodeAlarmCleared({ v: 1, status: "no" }), null);
  assert.equal(decodeAlarmCleared(null), null);
  assert.deepEqual(decodeAlarmRead({ v: 1, alarm: null }), { alarm: null }, "none stored is no alarm");
  assert.deepEqual(decodeAlarmRead({ v: 1, alarm: { weekdays: ["tue", "mon"], time: "06:45", playlist_name: "Wake" } }), { alarm: { weekdays: ["tue", "mon"], time: "06:45", playlistName: "Wake" } });
  for (const bad of [null, {}, { v: 1 }, { v: 1, alarm: { weekdays: [], time: "06:45", playlist_name: "W" } }, { v: 1, alarm: "x" }]) {
    assert.equal(decodeAlarmRead(bad), null, "not an answer is not none: " + JSON.stringify(bad));
  }
});

test("the hook: alarm.get on the anonymous socket; one alarmVerb write site on the stored-bearer rule; the answer is the alarm", () => {
  const raw = read(join(alarmsDir, "useAlarms.ts"));
  const hook = code(raw);
  assert.ok(/import \{ powerWriteSocket \} from "\.\.\/system\/power-write-socket";/.test(raw), "the same rule function as the backup, timezone and updater writes");
  const readAlarm = between(hook, "const readAlarm = useCallback(", "}, [seedTransport]);");
  assert.ok(/pluginRequest\(seed, ALARM_SHELF, ALARM_VERBS\.get, ALARM_READ_PAYLOAD\)/.test(readAlarm), "the read is alarm.get { v: 1 } on the anonymous socket");
  assert.ok(/const answered = decodeAlarmRead\(r\.value\);/.test(readAlarm));
  assert.ok(/if \(answered === null\) \{[\s\S]*?return;\s*\}\s*setAlarmState\(answered\.alarm\);\s*setAlarmRead\(true\);/.test(readAlarm), "a bad answer paints nothing; an answer is the alarm or none");
  const verb = between(hook, "const alarmVerb = useCallback(", "}, [writeTransport]);");
  assert.ok(/const transport = writeTransport\(\);/.test(verb));
  assert.equal((verb.match(/pluginRequest\(/g) ?? []).length, 1, "one write");
  assert.ok(/pluginRequest\(transport, ALARM_SHELF, requestType, \{\s*v: 1,\s*\.\.\.payload\s*\}\)/.test(verb), "audio.alarm, { v: 1, ...payload }");
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(verb), "a refusal keeps its subclass");
  const set = between(hook, "const setAlarm = useCallback(", "}, [alarmVerb]);");
  assert.ok(/await alarmVerb\(ALARM_VERBS\.set, payload, decodeAlarmAnswer\);\s*if \(r\.ok\) setAlarmState\(r\.value\);/.test(set), "the set answer is the alarm on screen; a refusal leaves it");
  const clear = between(hook, "const clearAlarm = useCallback(", "}, [alarmVerb]);");
  assert.ok(/await alarmVerb\(ALARM_VERBS\.clear, \{\}, decodeAlarmCleared\);\s*if \(r\.ok\) setAlarmState\(null\);/.test(clear), "clear sends { v: 1 } only; ok leaves no alarm");
  assert.equal((hook.match(/setAlarmState\(/g) ?? []).length, 3, "the alarm on screen changes only on the read, a set answer or a clear answer");
  assert.ok(!/writeRequest|useAudioOptions|dispatchSetter|intent\.apply/.test(hook), "not the audio write path");
  assert.equal((code(read(helperPath)).match(/"alarm\.(set|clear|get)"|"audio\.alarm"/g) ?? []).length, 4, "the verbs and the shelf are named once, in the helper");
});

test("the block: typing sends nothing; set and clear send once; a bad form sends nothing; the read fills the form once; a lock is the household door", () => {
  const raw = read(join(alarmsDir, "AlarmsSurface.tsx"));
  const surface = code(raw);
  const block = between(raw, 'className="audio-alarm"', "{/* end alarms-alarm */}");
  assert.ok(!/(onInput|onChange)=\{[^}]*(\bsetAlarm\(|\bclearAlarm\(|onSetAlarm|onClearAlarm)/.test(block), "typing sends nothing");
  assert.ok(/onInput=\{\(ev\) => setAlarmTimeDraft\(/.test(block) && /onInput=\{\(ev\) => setAlarmPlaylistDraft\(/.test(block), "the fields only fill drafts");
  assert.ok(/onClick=\{\(\) => setAlarmDays\(\(cur\) => toggleWeekday\(cur, day\)\)\}/.test(block), "a day button only edits the draft");
  assert.ok(/onClick=\{\(\) => void onSetAlarm\(\)\}/.test(block) && /onClick=\{\(\) => void onClearAlarm\(\)\}/.test(block));
  assert.ok(/alarmError !== null/.test(block) && /role="alert"/.test(block), "a refusal paints under the control");
  assert.ok(!/setSleepTimer|onArmSleepTimer|onCancelSleepTimer/.test(block), "not the sleep timer");
  const set = between(surface, "const onSetAlarm = async", "\n  };");
  assert.ok(/if \(alarmBusy\) return;/.test(set), "nothing is sent while a send is in flight");
  assert.ok(/const payload = alarmSetPayload\(alarmDays, alarmTimeDraft, alarmPlaylistDraft\);\s*if \(payload === null\) return;/.test(set), "a bad form sends nothing, the alarm on screen stays");
  assert.equal((set.match(/setAlarm\(/g) ?? []).length, 1, "set sends once");
  const clear = between(surface, "const onClearAlarm = async", "\n  };");
  assert.ok(/if \(alarmBusy\) return;/.test(clear));
  assert.equal((clear.match(/clearAlarm\(/g) ?? []).length, 1, "clear sends once");
  for (const h of [set, clear]) {
    assert.ok(/if \(isHouseholdLocked\(r\)\) \{\s*setAlarmError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(h), "a lock paints the household line and opens the door");
  }
  const fill = between(surface, "if (!alarmRead || filled.current) return;", "}, [alarmRead, alarm]);");
  assert.ok(/filled\.current = true;/.test(fill), "the form is filled once, from the read");
  assert.ok(/setAlarmDays\(\[\.\.\.alarm\.weekdays\]\)/.test(fill) && /setAlarmTimeDraft\(alarm\.time\)/.test(fill) && /setAlarmPlaylistDraft\(alarm\.playlistName\)/.test(fill), "in the order answered");
  assert.ok(!/\.sort\(/.test(surface), "the weekdays are never reordered");
});

test("the strings exist and are ASCII; the copy no longer says the alarm is not read back; no row ids", () => {
  const keys = ["alarms.alarm.title", "alarms.alarm.reading", "alarms.alarm.unread", "alarms.alarm.none", "alarms.alarm.shown", "alarms.alarm.days", "alarms.alarm.time", "alarms.alarm.playlist", "alarms.alarm.playlistPlaceholder", "alarms.alarm.set", "alarms.alarm.clear", "alarms.alarm.note", "alarms.alarm.day.mon", "alarms.alarm.day.tue", "alarms.alarm.day.wed", "alarms.alarm.day.thu", "alarms.alarm.day.fri", "alarms.alarm.day.sat", "alarms.alarm.day.sun"];
  for (const key of keys) {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"((?:[^"\\\\]|\\\\.)*)"'));
    assert.ok(m !== null, key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b|sleep timer/i.test(m[1]), key + " is operator-facing, carries no row id, and is not the sleep timer");
    assert.ok(!/does not read|not read back|no alarm shown/i.test(m[1]), key + " does not say the alarm is not read back");
  }
  assert.ok(!/"audioopt\.alarm/.test(en), "the Audio options alarm copy is gone");
  for (const p of [helperPath, join(alarmsDir, "useAlarms.ts"), join(alarmsDir, "AlarmsSurface.tsx")]) {
    assert.ok(!/\b[A-Z][0-9]\b/.test(code(read(p))), p.slice(root.length + 1) + " carries no row id");
  }
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin reads { v, weekdays, time, playlist_name }; answers { v, alarm }, { v, status } and alarm.get { v, alarm | null }", (t) => {
  const rs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.alarm", "src", "lib.rs");
  const mf = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.alarm", "manifest.toml");
  if (!existsSync(rs) || !existsSync(mf)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  const fields = [...between(s, "struct SetPayload {", "\n}").matchAll(/^\s+(\w+): /gm)].map((m) => m[1] ?? "");
  assert.deepEqual(fields, ["v", "weekdays", "time", "playlist_name"]);
  assert.ok(/struct AlarmResponse \{\s*v: u32,\s*alarm: Alarm,\s*\}/.test(s));
  assert.ok(/struct StatusResponse \{\s*v: u32,\s*status: &'static str,\s*\}/.test(s));
  assert.ok(/struct StoredAlarmResponse \{\s*v: u32,\s*alarm: Option<[A-Za-z]+>,\s*\}/.test(s), "alarm.get answers an alarm or null");
  assert.ok(/pub const VERB_GET: &str = "alarm\.get";/.test(s));
  const m = readFileSync(mf, "utf8");
  assert.ok(/shelf = "audio\.alarm"/.test(m) && /"alarm\.get"/.test(m));
});
