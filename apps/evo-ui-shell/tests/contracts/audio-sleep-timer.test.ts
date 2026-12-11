// Contract: the operator sees, arms and cancels the sleep timer on the
// Alarms surface (./alarms-surface-home.test.ts), and nowhere else.
//
// The surface paints the timer from options.get_sleep_timer { v: 1 } on
// audio.options and never from options.get_settings: { v, armed, phase,
// seconds_remaining, fade_ms }. armed false is no timer. Waiting counts
// down locally from seconds_remaining, a second at a time, and reads once
// more when the count reaches 0; there is no other poll. Fading says it is
// fading. One write site, setSleepTimer, sends options.set_sleep_timer
// { v, seconds, fade_ms } on the Alarms hook, on the stored-bearer rule
// the backup, timezone and updater writes use; it is not the audio write
// path and not dispatchSetter. seconds and fade_ms are whole numbers, zero
// or greater; anything else sends nothing; there is no cap. Arm sends the
// two numbers once, when the operator commits. Cancel sends { seconds: 0,
// fade_ms: 0 } and nothing else. After either is answered ok the timer is
// read once. A refusal paints under the control.
// Run:
//   node --experimental-strip-types --test tests/contracts/audio-sleep-timer.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const alarmsDir = join(root, "features", "alarms");
const helperPath = join(alarmsDir, "sleep-timer.ts");
const read = (p: string): string => {
  assert.ok(existsSync(p), p.slice(root.length + 1) + " exists");
  return readFileSync(p, "utf8");
};
const decoders = readFileSync(join(root, "features", "audio", "audio-options-decoders.ts"), "utf8");
const audioHook = readFileSync(join(root, "features", "audio", "useAudioOptions.ts"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

async function helper(): Promise<typeof import("../../src/features/alarms/sleep-timer.ts")> {
  assert.ok(existsSync(helperPath), "features/alarms/sleep-timer.ts exists");
  return await import("../../src/features/alarms/sleep-timer.ts");
}

test("the shelf, the two verbs, the read payload", async () => {
  const h = await helper();
  assert.equal(h.SLEEP_TIMER_SHELF, "audio.options");
  assert.deepEqual(h.SLEEP_TIMER_VERBS, { set: "options.set_sleep_timer", get: "options.get_sleep_timer" });
  assert.deepEqual(h.SLEEP_TIMER_READ_PAYLOAD, { v: 1 });
});

test("the payload is { seconds, fade_ms }, whole numbers zero or greater, no cap; anything else is null", async () => {
  const { SLEEP_TIMER_CANCEL, parseWholeNumber, sleepTimerPayload } = await helper();
  assert.deepEqual(sleepTimerPayload(1800, 30000), { seconds: 1800, fade_ms: 30000 });
  assert.deepEqual(Object.keys(sleepTimerPayload(1, 0) ?? {}), ["seconds", "fade_ms"]);
  assert.deepEqual(sleepTimerPayload(0, 0), { seconds: 0, fade_ms: 0 });
  assert.deepEqual(sleepTimerPayload(864000, 600000), { seconds: 864000, fade_ms: 600000 }, "no cap");
  assert.equal(sleepTimerPayload(-1, 0), null, "negative seconds");
  assert.equal(sleepTimerPayload(60, -1), null, "negative fade");
  assert.equal(sleepTimerPayload(1.5, 0), null, "non-whole seconds");
  assert.equal(sleepTimerPayload(60, 0.5), null, "non-whole fade");
  assert.equal(sleepTimerPayload(Number.NaN, 0), null);
  assert.equal(sleepTimerPayload(60, Number.POSITIVE_INFINITY), null);
  assert.deepEqual(SLEEP_TIMER_CANCEL, { seconds: 0, fade_ms: 0 }, "cancel is the two zeros and nothing else");
  assert.equal(parseWholeNumber("90"), 90);
  assert.equal(parseWholeNumber(" 7 "), 7);
  assert.equal(parseWholeNumber(""), null, "an empty field is not zero");
  assert.equal(parseWholeNumber("  "), null);
  assert.equal(parseWholeNumber("1.5"), null);
  assert.equal(parseWholeNumber("-3"), null);
  assert.equal(parseWholeNumber("1e3"), null);
  assert.equal(parseWholeNumber("abc"), null);
  assert.ok(!/crossfade|dispatchSetter|get_settings/i.test(code(read(helperPath))), "the helper is not the crossfade and reads no settings");
});

test("the read decodes: none armed, waiting, fading; anything else is nothing", async () => {
  const { decodeSleepTimer, formatRemaining } = await helper();
  assert.deepEqual(decodeSleepTimer({ v: 1, armed: false, phase: null, seconds_remaining: null, fade_ms: null }), { armed: false });
  assert.deepEqual(decodeSleepTimer({ v: 1, armed: true, phase: "waiting", seconds_remaining: 95, fade_ms: 5000 }), { armed: true, phase: "waiting", secondsRemaining: 95, fadeMs: 5000 });
  assert.deepEqual(decodeSleepTimer({ v: 1, armed: true, phase: "fading", seconds_remaining: 0, fade_ms: 5000 }), { armed: true, phase: "fading", secondsRemaining: 0, fadeMs: 5000 });
  for (const bad of [null, {}, { v: 1 }, { v: 1, armed: "yes" }, { v: 1, armed: true, phase: "paused", seconds_remaining: 1, fade_ms: 0 }, { v: 1, armed: true, phase: "waiting", seconds_remaining: -1, fade_ms: 0 }, { v: 1, armed: true, phase: "waiting", seconds_remaining: 1.5, fade_ms: 0 }, { v: 1, armed: true, phase: "waiting", seconds_remaining: 3 }]) {
    assert.equal(decodeSleepTimer(bad), null, JSON.stringify(bad));
  }
  assert.equal(formatRemaining(0), "0:00");
  assert.equal(formatRemaining(95), "1:35");
  assert.equal(formatRemaining(3600), "1:00:00");
  assert.equal(formatRemaining(3725), "1:02:05");
});

test("the hook: get_sleep_timer on the anonymous socket; one setSleepTimer write site on the stored-bearer rule; a read after an ok", () => {
  const raw = read(join(alarmsDir, "useAlarms.ts"));
  const hook = code(raw);
  const readSleep = between(hook, "const readSleepTimer = useCallback(", "}, [seedTransport]);");
  assert.ok(/pluginRequest\(seed, SLEEP_TIMER_SHELF, SLEEP_TIMER_VERBS\.get, SLEEP_TIMER_READ_PAYLOAD\)/.test(readSleep), "the read is get_sleep_timer { v: 1 } on the anonymous socket");
  assert.ok(/decodeSleepTimer\(r\.value\)/.test(readSleep));
  const set = between(hook, "const setSleepTimer = useCallback(", "}, [writeTransport, readSleepTimer]);");
  assert.ok(/const payload = sleepTimerPayload\(seconds, fadeMs\);\s*if \(payload === null\) \{\s*return \{ ok: false,/.test(set), "a non-whole or negative number sends nothing");
  assert.ok(/const transport = writeTransport\(\);/.test(set));
  assert.equal((set.match(/pluginRequest\(/g) ?? []).length, 1, "one write");
  assert.ok(/pluginRequest\(transport, SLEEP_TIMER_SHELF, SLEEP_TIMER_VERBS\.set, \{\s*v: 1,\s*\.\.\.payload\s*\}\)/.test(set), "audio.options, the sleep verb, { v, seconds, fade_ms }");
  assert.equal((set.match(/readSleepTimer\(\)/g) ?? []).length, 1, "after an ok the timer is read once");
  assert.ok(set.indexOf("readSleepTimer()") > set.indexOf("if (r.error !== undefined)"), "only after the set is answered ok");
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(set), "a refusal keeps its subclass");
  assert.equal((hook.match(/pluginRequest\(/g) ?? []).length, 4, "four sends in all: the two reads, alarmVerb and setSleepTimer");
  assert.ok(!/writeRequest|useAudioOptions|dispatchSetter|intent\.apply/.test(hook), "not the audio write path");
});

test("the countdown is local; the one re-read is at 0; nothing else polls", () => {
  const hook = code(read(join(alarmsDir, "useAlarms.ts")));
  const count = between(hook, "useEffect(() => {\n    if (sleep === null", "}, [sleep, readSleepTimer]);");
  assert.ok(/if \(sleep === null \|\| !sleep\.armed \|\| sleep\.phase !== "waiting"\) \{/.test(count), "only a waiting timer counts down");
  assert.ok(/let left = sleep\.secondsRemaining;/.test(count), "from the device's seconds_remaining");
  assert.equal((count.match(/setTimeout\(/g) ?? []).length, 2, "a second at a time");
  assert.ok(/, 1000\)/.test(count));
  assert.equal((count.match(/readSleepTimer\(\)/g) ?? []).length, 1, "one re-read, at 0");
  assert.ok(count.indexOf("readSleepTimer()") > count.indexOf("if (left > 0)"), "after the count reaches 0");
  assert.ok(/clearTimeout\(/.test(count), "the count stops when the view closes or a new read lands");
  assert.ok(!/setInterval/.test(hook), "no interval");
  assert.equal((hook.match(/readSleepTimer\(\)/g) ?? []).length, 3, "the timer is read on open, after an ok, and at 0 - nowhere else");
});

test("the timer is never read from the settings", () => {
  assert.ok(!/sleep/i.test(code(decoders)), "the settings decoder carries no timer");
  assert.ok(!/sleep/i.test(code(audioHook)), "the audio options hook carries no timer");
  for (const f of ["useAlarms.ts", "AlarmsSurface.tsx", "sleep-timer.ts"]) {
    assert.ok(!/get_settings|getSettings|settings\??\.sleep|useAudioOptions/.test(code(read(join(alarmsDir, f)))), f + " never reads the settings");
  }
});

test("the block: arm sends once on commit; cancel sends the two zeros; the state is painted from the read; a refusal paints under it", () => {
  const raw = read(join(alarmsDir, "AlarmsSurface.tsx"));
  const surface = code(raw);
  const sleep = between(raw, 'className="audio-sleep-timer"', "{/* end alarms-sleep-timer */}");
  assert.ok(!/onChange=\{[^}]*setSleepTimer|onInput=\{[^}]*setSleepTimer|onInput=\{[^}]*onArmSleepTimer/.test(sleep), "typing sends nothing");
  assert.ok(/onClick=\{\(\) => void onArmSleepTimer\(\)\}/.test(sleep) && /onClick=\{\(\) => void onCancelSleepTimer\(\)\}/.test(sleep), "arm and cancel are commits");
  assert.ok(/sleepError !== null/.test(sleep) && /role="alert"/.test(sleep), "a refusal paints under the control");
  assert.ok(/\{sleepLine\(sleep, sleepReadError, remaining\)\}/.test(sleep), "the state line is the read's");
  const arm = between(surface, "const onArmSleepTimer = async", "\n  };");
  assert.ok(/if \(sleepBusy\) return;/.test(arm), "nothing is sent while a send is in flight");
  assert.ok(/const seconds = parseWholeNumber\(sleepSecondsDraft\);\s*const fadeMs = parseWholeNumber\(sleepFadeDraft\);\s*if \(seconds === null \|\| fadeMs === null\) return;/.test(arm), "an empty or non-whole field sends nothing");
  assert.equal((arm.match(/setSleepTimer\(/g) ?? []).length, 1, "arm sends once");
  assert.ok(/await setSleepTimer\(seconds, fadeMs\)/.test(arm));
  const cancel = between(surface, "const onCancelSleepTimer = async", "\n  };");
  assert.ok(/if \(sleepBusy\) return;/.test(cancel));
  assert.equal((cancel.match(/setSleepTimer\(/g) ?? []).length, 1);
  assert.ok(/await setSleepTimer\(SLEEP_TIMER_CANCEL\.seconds, SLEEP_TIMER_CANCEL\.fade_ms\)/.test(cancel), "cancel sends { seconds: 0, fade_ms: 0 }");
  for (const h of [arm, cancel]) {
    assert.ok(/if \(isHouseholdLocked\(r\)\) \{\s*setSleepError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(h), "a lock paints the household line and opens the door");
  }
  const line = between(surface, "function sleepLine(", "\n}");
  assert.ok(/if \(sleep === null\) \{/.test(line) && /if \(!sleep\.armed\) return t\("alarms\.sleep\.none"\);/.test(line), "no timer only from an answer of none");
  assert.ok(/sleep\.phase === "fading"/.test(line) && /formatRemaining\(remaining/.test(line), "fading, or the count");
});

test("the strings exist, are ASCII, do not call it crossfade, and no longer say it is not shown once set", () => {
  for (const key of ["alarms.sleep.title", "alarms.sleep.reading", "alarms.sleep.unread", "alarms.sleep.none", "alarms.sleep.waiting", "alarms.sleep.checking", "alarms.sleep.fading", "alarms.sleep.seconds", "alarms.sleep.fadeMs", "alarms.sleep.arm", "alarms.sleep.cancel", "alarms.sleep.note"]) {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
    assert.ok(m !== null, key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]), key + " is 7-bit ASCII");
    assert.ok(!/crossfade|cross-fade|cross fade/i.test(m[1]), key + " does not call it crossfade");
    assert.ok(!/not shown|never read|not read back/i.test(m[1]), key + " does not say the timer is not shown");
  }
  assert.ok(!/"audioopt\.sleep/.test(en), "the Audio options sleep copy is gone");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin reads { v, seconds, fade_ms } on options.set_sleep_timer and answers get_sleep_timer { v, armed, phase, seconds_remaining, fade_ms }", (t) => {
  const rs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.playback.options", "src", "lib.rs");
  if (!existsSync(rs)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  const fields = [...between(s, "struct SetSleepTimerPayload {", "\n}").matchAll(/^\s+(\w+): /gm)].map((m) => m[1] ?? "");
  assert.deepEqual(fields, ["v", "seconds", "fade_ms"]);
  assert.ok(/seconds: u32/.test(between(s, "struct SetSleepTimerPayload {", "\n}")) && /fade_ms: u32/.test(between(s, "struct SetSleepTimerPayload {", "\n}")), "whole numbers, zero or greater");
  assert.ok(s.includes('"options.set_sleep_timer"') && s.includes('"options.get_sleep_timer"'));
  const get = between(s, "async fn handle_get_sleep_timer(", "encode(req, &answer)");
  for (const k of ['"armed": true', '"phase": t.phase', '"seconds_remaining": t.seconds_remaining', '"fade_ms": t.fade_ms', '"armed": false', '"phase": null']) {
    assert.ok(get.includes(k), "the read answers " + k);
  }
});
