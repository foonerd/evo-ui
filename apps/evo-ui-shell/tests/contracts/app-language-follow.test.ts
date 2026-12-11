// Contract: the shell follows the device's language from the start,
// before Settings opens.
//
// Once per shell load, the shell reads language.get { v: 1 } on
// system.locale on its own anonymous socket; it writes nothing (no
// language.set, no ui.locale). When the device answers a language the
// glass has a catalogue for, the shell switches to it through the existing
// locale switch, and that language wins: from then on the ui.locale
// settings stream does not switch the screen away from it. While the
// device language is unknown - no answer yet, a failed read, or a language
// the glass cannot show - ui.locale applies as it always has, so the
// first-boot path stays. The Settings language row keeps its own reads.
// Run:
//   node --experimental-strip-types --test tests/contracts/app-language-follow.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const hookPath = join(root, "features", "system", "useDeviceLanguage.ts");
const app = readFileSync(join(root, "app", "App.tsx"), "utf8");
const row = readFileSync(join(root, "features", "system", "LanguageSettingsRow.tsx"), "utf8");
const surface = readFileSync(join(root, "features", "system", "SystemSurface.tsx"), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const read = (p: string): string => {
  assert.ok(existsSync(p), p.slice(root.length + 1) + " exists");
  return readFileSync(p, "utf8");
};

test("the hook: one language.get per shell load, on its own anonymous socket; nothing written", () => {
  const raw = read(hookPath);
  const c = code(raw);
  const effect = between(c, "useEffect(() => {", "}, []);");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\) \}\)/.test(effect) && !/bearer/i.test(c), "an anonymous socket of its own");
  assert.equal((c.match(/pluginRequest\(/g) ?? []).length, 1, "one send");
  assert.ok(/pluginRequest\(seed, LOCALE_SHELF, LANGUAGE_VERBS\.get, languageReadPayload\(\)\)/.test(effect), "language.get { v: 1 }");
  assert.ok(/void seed\.close\(\)/.test(effect), "the socket closes when the read is done or the shell goes");
  assert.ok(!/LANGUAGE_VERBS\.set|language\.set|patchUiSettings|UI_LOCALE_SETTINGS_KEY|ui\.locale|setSetting|tryUseFrameworkTransport|writeRequest/.test(c), "no language.set, no ui.locale, not the shared socket");
  assert.ok(/const tag = decodeLanguageAnswer\(r\.value\);\s*if \(tag !== null && isLocaleId\(tag\)\) \{\s*known\.current = tag;\s*setLocale\(tag\);\s*\}/.test(effect), "a language the glass can show becomes the shell's, then the screen switches to it");
  assert.equal((c.match(/setLocale\(/g) ?? []).length, 1, "the switch is only ever the device's answer");
  assert.ok(/if \(cancelled \|\| r\.error !== undefined\) return;/.test(effect), "a failed read leaves the language unknown");
});

test("the shell mounts it once, at the top of the shell - not behind Settings", () => {
  const shell = between(app, "function AppShell(", "const applyUiSettings = useCallback(");
  assert.equal((code(app).match(/useDeviceLanguage\(\)/g) ?? []).length, 1, "one mount");
  assert.ok(/const deviceLanguage = useDeviceLanguage\(\);/.test(shell), "in the shell, before the settings apply");
  assert.ok(/import \{ useDeviceLanguage \} from "\.\.\/features\/system\/useDeviceLanguage";/.test(app));
  for (const [name, s] of [["the Settings row", row], ["the System surface", surface]] as const) {
    assert.ok(!/useDeviceLanguage/.test(s), name + " does not carry it: the row keeps its own reads");
  }
});

test("the device language wins; ui.locale applies only while it is unknown, so the first-boot path stays", () => {
  const apply = between(code(app), "const applyUiSettings = useCallback(", "\n  }, [");
  assert.ok(
    /const runtimeLocale = payload\.settings\[UI_LOCALE_SETTINGS_KEY\];\s*if \(isLocaleId\(runtimeLocale\) && deviceLanguage\.current === null\) \{\s*setLocale\(runtimeLocale\);\s*\}/.test(apply),
    "ui.locale switches the screen only while the device language is unknown"
  );
  assert.equal((apply.match(/setLocale\(/g) ?? []).length, 1, "the settings apply has the one ui.locale switch");
  assert.ok(!/patchUiSettings\(\{[^}]*ui\.locale|UI_LOCALE_SETTINGS_KEY\]\s*:/.test(code(app)), "the shell never writes ui.locale");
  assert.ok(!/language\.set|LANGUAGE_VERBS\.set/.test(code(app)), "no language.set at boot");
});
