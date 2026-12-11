// Contract (alarms-surface-home): the Alarms view (nav.alarm, view
// "alarm") is the one place the operator edits the wake-up alarm and the
// sleep timer. It is the live Alarms surface, not ComingSoon. Settings >
// Audio hosts neither: no block, no handler, no write site, no helper. No
// other surface edits them and the Home page carries no alarm widget: its
// Alarm tile only opens the view. On open the surface reads alarm.get and
// options.get_sleep_timer; until a read lands it says it is reading, and
// "no alarm" is painted only from an alarm.get that answered none.
//
// This file turns RED if the controls go back to Settings > Audio, if the
// Alarms view goes back to ComingSoon while the controls are live, or if
// the surface paints "no alarm" without reading.
// Run:
//   node --experimental-strip-types --test tests/contracts/alarms-surface-home.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const alarmsDir = join(root, "features", "alarms");
const read = (p: string): string => {
  assert.ok(existsSync(p), p.slice(root.length + 1) + " exists");
  return readFileSync(p, "utf8");
};
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

test("the Alarms view is the live Alarms surface, not ComingSoon", () => {
  const app = read(join(root, "app", "App.tsx"));
  assert.ok(/import \{ AlarmsSurface \} from "\.\.\/features\/alarms\/AlarmsSurface";/.test(app));
  const view = between(app, '{activeView === "alarm" ? (', ") : null}");
  assert.ok(/<AlarmsSurface \/>/.test(view), "the view renders the Alarms surface");
  assert.ok(!/ComingSoonSurface/.test(view), "ComingSoon is off the Alarms view");
  assert.ok(existsSync(join(alarmsDir, "AlarmsSurface.tsx")) && existsSync(join(alarmsDir, "useAlarms.ts")));
});

test("Settings > Audio hosts neither the alarm nor the sleep timer", () => {
  const panel = code(read(join(root, "features", "audio", "AudioOptionsPanel.tsx")));
  assert.ok(
    !/audio-alarm|audio-sleep-timer|setSleepTimer|setAlarm|clearAlarm|onArmSleepTimer|onCancelSleepTimer|onSetAlarm|onClearAlarm|alarmShown|ALARM_|SLEEP_TIMER|parseWholeNumber|toggleWeekday|audioopt\.(alarm|sleep)/.test(panel),
    "no block, no handler, no draft"
  );
  const hook = code(read(join(root, "features", "audio", "useAudioOptions.ts")));
  assert.ok(
    !/setSleepTimer|alarmVerb|setAlarm|clearAlarm|ALARM_SHELF|ALARM_VERBS|sleepTimerPayload|options\.(set|get)_sleep_timer|"alarm\.|AlarmVerbResult|from "\.\/alarm"|from "\.\/sleep-timer"/.test(hook),
    "no alarm or sleep write site on the audio write path"
  );
  assert.ok(!existsSync(join(root, "features", "audio", "alarm.ts")), "the alarm helper left the audio folder");
  assert.ok(!existsSync(join(root, "features", "audio", "sleep-timer.ts")), "the sleep helper left the audio folder");
});

test("one editor: nothing outside the Alarms surface names the verbs or uses its hook", () => {
  for (const f of sources(root)) {
    if (f.startsWith(alarmsDir + "/")) continue;
    const rel = f.slice(root.length + 1);
    const c = code(readFileSync(f, "utf8"));
    assert.ok(!/"alarm\.(set|clear|get)"|"options\.(set|get)_sleep_timer"|ALARM_VERBS|SLEEP_TIMER_VERBS|useAlarms/.test(c), rel + " edits no alarm and no sleep timer");
    if (rel !== "app/App.tsx") assert.ok(!/AlarmsSurface/.test(c), rel + " hosts no second Alarms surface");
  }
  const pivot = code(read(join(root, "features", "pivot", "PivotHome.tsx")));
  assert.ok(/onClick=\{\(\) => onNavigate\("alarm"\)\}/.test(pivot), "the Home page's Alarm tile only opens the view");
});

test("on open the surface reads both; until a read lands it says so; no alarm only from an answer of none", () => {
  const hook = code(read(join(alarmsDir, "useAlarms.ts")));
  const mount = between(hook, "useEffect(() => {\n    alive.current = true;", "}, []);");
  assert.equal((mount.match(/readAlarm\(\)/g) ?? []).length, 1, "one alarm.get on open");
  assert.equal((mount.match(/readSleepTimer\(\)/g) ?? []).length, 1, "one get_sleep_timer on open");
  assert.ok(/const \[alarmRead, setAlarmRead\] = useState<boolean>\(false\);/.test(hook), "nothing is known about the alarm until the read lands");
  const surface = code(read(join(alarmsDir, "AlarmsSurface.tsx")));
  const line = between(surface, "function alarmLine(", "\n}");
  assert.ok(/if \(!alarmRead\) \{\s*return alarmReadError !== null\s*\? t\("alarms\.alarm\.unread", \{ message: alarmReadError \}\)\s*: t\("alarms\.alarm\.reading"\);\s*\}/.test(line), "unread is reading or failed, never none");
  assert.ok(line.indexOf('t("alarms.alarm.none")') > line.indexOf("if (!alarmRead)"), "none is painted only after the read");
});
