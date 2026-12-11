// Contract: Settings follows the device's language. A control on the
// System group - not inside a wizard - on shelf system.locale.
//
// When it opens it reads language.get { v: 1 } (answers { v, language },
// the language in force) and language.list { v: 1 } (answers { v,
// languages }, the tags a set would apply), once each, on its own
// anonymous socket. The language it marks is the one language.get
// answered, never the glass's own locale; when the glass has a catalogue
// for it, the glass switches to it through the existing locale switch, so
// a reload that brought back another locale from ui.locale follows the
// device again. The choices are the device's list, never a list the glass
// carries. Choosing one sends language.set { v: 1, language } once, only
// for a tag the list named; while a send is in flight the control sends
// nothing. The answer is the language the glass shows and marks, never the
// tag that was sent. A language the glass has no catalogue for is named in
// a note and the screen stays as it is. A failed read says what could not
// be read and offers nothing. The control does not write ui.locale; the
// ui.locale settings stream that the first-boot path follows stays. The
// set rides the backup bearer rule - a stored bearer on a private socket,
// no bearer on the seed socket - and is not the audio write path.
// Run:
//   node --experimental-strip-types --test tests/contracts/system-language.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as lang from "../../src/features/system/language.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const hook = readFileSync(join(root, "features", "system", "useSystemLocale.ts"), "utf8");
const row = readFileSync(join(root, "features", "system", "LanguageSettingsRow.tsx"), "utf8");
const helper = readFileSync(join(root, "features", "system", "language.ts"), "utf8");
const surface = readFileSync(join(root, "features", "system", "SystemSurface.tsx"), "utf8");
const app = readFileSync(join(root, "app", "App.tsx"), "utf8");
const backupHook = readFileSync(join(root, "features", "system", "useSystemBackup.ts"), "utf8");
const audioHook = readFileSync(join(root, "features", "audio", "useAudioOptions.ts"), "utf8");
const socketPin = readFileSync(join(here, "audio-write-socket.test.ts"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const h = lang as unknown as Record<string, unknown>;
const fn = <T,>(name: string): T => {
  assert.equal(typeof h[name], "function", "language.ts exports " + name);
  return h[name] as T;
};

test("the shelf, the three verbs, the read payload; the glass carries no list of its own", () => {
  assert.equal(lang.LOCALE_SHELF, "system.locale");
  assert.deepEqual(h["LANGUAGE_VERBS"], { set: "language.set", get: "language.get", list: "language.list" });
  assert.deepEqual(fn<() => unknown>("languageReadPayload")(), { v: 1 });
  assert.equal(h["OFFERED_LANGUAGES"], undefined, "no glass-only catalogue list");
  assert.ok(!/\[\s*"en"\s*\]/.test(code(helper)), "no hard-coded tag list");
});

test("a set is only for a tag the device listed", () => {
  const payload = fn<(tag: string, list: ReadonlyArray<string> | null) => unknown>("languagePayload");
  assert.deepEqual(payload("en", ["en"]), { v: 1, language: "en" });
  assert.deepEqual(Object.keys(payload("en", ["en"]) ?? {}), ["v", "language"]);
  assert.deepEqual(payload("de", ["en", "de"]), { v: 1, language: "de" }, "a listed tag, whatever the glass ships");
  for (const tag of ["de", "en-GB", "EN", "", " en"]) {
    assert.equal(payload(tag, ["en"]), null, `${JSON.stringify(tag)} is not listed: not sent`);
  }
  assert.equal(payload("en", null), null, "no list read: nothing is sent");
  assert.equal(payload("en", []), null);
});

test("the answers decode: the language in force, or nothing; the list in the device's order, or nothing", () => {
  assert.equal(lang.decodeLanguageAnswer({ v: 1, language: "en" }), "en");
  assert.equal(lang.decodeLanguageAnswer({ v: 1, language: "de" }), "de", "the answered language, whatever was sent");
  assert.equal(lang.decodeLanguageAnswer({ v: 1, language: "" }), null);
  assert.equal(lang.decodeLanguageAnswer({ v: 1 }), null);
  assert.equal(lang.decodeLanguageAnswer(null), null);
  const list = fn<(raw: unknown) => string[] | null>("decodeLanguageList");
  assert.deepEqual(list({ v: 1, languages: ["en"] }), ["en"]);
  assert.deepEqual(list({ v: 1, languages: ["pl", "en", "de"] }), ["pl", "en", "de"], "the device's order");
  assert.deepEqual(list({ v: 1, languages: ["en", "", 3, "de"] }), ["en", "de"], "what is not a tag is left out");
  assert.equal(list({ v: 1 }), null, "no list is not an empty list");
  assert.equal(list({ v: 1, languages: "en" }), null);
  assert.equal(list(null), null);
});

test("the hook: the two reads on the anonymous socket; the set on the backup bearer rule; not the audio write path", () => {
  const c = code(hook);
  assert.ok(/import \{ powerWriteSocket \} from "\.\/power-write-socket";/.test(hook), "the same rule function as the backup verbs");
  const pick = between(c, "const writeTransport = useCallback(", "}, [seedTransport]);");
  assert.ok(/if \(powerWriteSocket\(storedBearer\(\) !== undefined\) === "seed"\) \{\s*return seedTransport\(\);\s*\}/.test(pick), "no bearer: the seed socket");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\), bearerSource: storedBearer \}\)/.test(pick), "a stored bearer: a private socket that presents it");
  const seed = between(c, "const seedTransport = useCallback(", "}, []);");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\) \}\)/.test(seed) && !/bearer/i.test(seed), "the seed socket is anonymous");
  assert.equal((c.match(/bearerSource/g) ?? []).length, 1);
  assert.ok(/onBearerChange\(/.test(c) && /\.rotateBearer\(\)/.test(c) && /void tx\.close\(\)/.test(c) && /void seed\.close\(\)/.test(c));
  const get = between(c, "const getLanguage = useCallback(", "}, [seedTransport]);");
  assert.ok(/const transport = seedTransport\(\);/.test(get) && /pluginRequest\(transport, LOCALE_SHELF, LANGUAGE_VERBS\.get, languageReadPayload\(\)\)/.test(get) && /decodeLanguageAnswer\(r\.value\)/.test(get), "language.get on the anonymous socket");
  const list = between(c, "const listLanguages = useCallback(", "}, [seedTransport]);");
  assert.ok(/const transport = seedTransport\(\);/.test(list) && /pluginRequest\(transport, LOCALE_SHELF, LANGUAGE_VERBS\.list, languageReadPayload\(\)\)/.test(list) && /decodeLanguageList\(r\.value\)/.test(list), "language.list on the anonymous socket");
  const set = between(c, "const setLanguage = useCallback(", "}, [writeTransport]);");
  assert.ok(/const payload = languagePayload\(tag, list\);\s*if \(payload === null\) \{\s*return \{ ok: false,/.test(set), "a tag the list did not name is refused before any send");
  assert.ok(/const transport = writeTransport\(\);/.test(set) && /pluginRequest\(transport, LOCALE_SHELF, LANGUAGE_VERBS\.set, payload\)/.test(set));
  assert.ok(/decodeLanguageAnswer\(r\.value\)/.test(set));
  assert.equal((c.match(/pluginRequest\(/g) ?? []).length, 3, "three sends: the two reads and the set");
  assert.ok(!/tryUseFrameworkTransport|setBearerToken|writeRequest|useAudioOptions|ui\.locale|UI_LOCALE_SETTINGS_KEY|setSetting/.test(c), "not the shared socket, not the audio write path, never ui.locale");
  assert.equal((audioHook.match(/await writeRequest\(/g) ?? []).length, 12, "the audio write-socket count is 12: the alarm and the sleep timer left for the Alarms surface");
  assert.ok(/length, 12,/.test(socketPin));
  assert.ok(!/system\.locale|language\.(set|get|list)/.test(audioHook + socketPin));
  assert.ok(!/locale|language/i.test(code(backupHook)), "the backup hook is untouched");
});

test("the control: on the System group; reads both on open; marks and follows the device's language; offers the device's list; a choice sends once", () => {
  const group = between(surface, "function SystemGroup(", "/* ---------- Placeholder bodies");
  assert.ok(/<LanguageSettingsRow \/>/.test(group), "on the System group");
  const c = code(row);
  assert.ok(!/Wizard|wizard/.test(c), "not inside a wizard");
  const open = between(c, "useEffect(() => {", "}, []);");
  assert.equal((open.match(/await getLanguage\(\)/g) ?? []).length, 1, "language.get once on open");
  assert.equal((open.match(/await listLanguages\(\)/g) ?? []).length, 1, "language.list once on open");
  assert.ok(/if \(g\.ok\) \{\s*showAnswered\(g\.value\);/.test(open), "the device's language is what the row shows");
  const shown = between(c, "const showAnswered = (tag: string): void => {", "\n  };");
  assert.ok(/setLanguageState\(tag\);/.test(shown), "the answered language is the one marked");
  assert.ok(/if \(isLocaleId\(tag\)\) \{\s*setLocale\(tag\);\s*\} else \{\s*setNote\(t\("settings\.language\.cannotShow", \{ tag \}\)\);\s*\}/.test(shown), "the glass follows it when it can, and says so when it cannot");
  assert.equal((c.match(/setLocale\(/g) ?? []).length, 1, "the locale switch is only ever an answer");
  assert.ok(!/setLocale\(tag\)[\s\S]{0,40}onChoose|setLocale\("en"\)/.test(c), "never the sent tag");
  assert.ok(!/activeLocale\(/.test(c), "the mark is the device's language, never the glass's own locale");
  assert.ok(/aria-checked=\{language === tag\}/.test(c) && /className=\{language === tag \? "on" : undefined\}/.test(c), "marked from the answer");
  assert.ok(/languages\.map\(\(tag\) =>/.test(c) && /onClick=\{\(\) => void onChoose\(tag\)\}/.test(c), "only the device's list can be chosen");
  assert.ok(!/OFFERED_LANGUAGES/.test(c), "no glass-only list");
  const choose = between(c, "const onChoose = async", "\n  };");
  assert.ok(/if \(busy\) return;/.test(choose), "while a send is in flight the control sends nothing");
  assert.ok(/if \(languagePayload\(tag, languages\) === null\) return;/.test(choose), "only a listed tag");
  assert.equal((choose.match(/setLanguage\(/g) ?? []).length, 1, "one send");
  assert.ok(/const r = await setLanguage\(tag, languages\);/.test(choose));
  assert.ok(/showAnswered\(r\.value\);/.test(choose), "the answer, not the tag, is what the glass shows");
  assert.ok(/settings\.language\.unread/.test(c) && /settings\.language\.listUnread/.test(c), "a failed read says what could not be read");
  assert.ok(!/ui\.locale|UI_LOCALE_SETTINGS_KEY|setSetting|writeSetting/.test(c), "the control does not write ui.locale");
  // App-boot language follow (named, lifted with that row): ui.locale
  // applies while the device language is unknown (./app-language-follow.test.ts).
  assert.ok(/const runtimeLocale = payload\.settings\[UI_LOCALE_SETTINGS_KEY\];\s*if \(isLocaleId\(runtimeLocale\) && deviceLanguage\.current === null\) \{\s*setLocale\(runtimeLocale\);/.test(app), "ui.locale applies while the device language is unknown");
});

test("the strings exist, are ASCII, carry no row id, and no longer promise languages the glass alone ships", () => {
  for (const key of ["settings.language.title", "settings.language.help", "settings.language.name.en", "settings.language.cannotShow", "settings.language.unread", "settings.language.listUnread"]) {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
    assert.ok(m !== null, key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(m[1]), key + " carries no row id");
  }
  assert.ok(!/as they ship/.test(en), "the help names the device's list, not what the glass ships");
  for (const s of [helper, hook, row]) assert.ok(!/\b[A-Z][0-9]\b/.test(s), "no row id in source");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin reads { v, language } on system.locale; get answers the language in force and list the tags a set applies; neither is gated", (t) => {
  const rs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.identity.locale", "src", "lib.rs");
  const mf = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.identity.locale", "manifest.toml");
  if (!existsSync(rs) || !existsSync(mf)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  const fields = [...between(s, "struct SetPayload {", "\n}").matchAll(/^\s+(\w+): /gm)].map((x) => x[1]);
  assert.deepEqual(fields, ["v", "language"]);
  assert.ok(/"language": \*in_force/.test(s), "the set answer is the language in force");
  const get = between(s, "async fn handle_language_get(", "async fn handle_language_list(");
  assert.ok(/"language": in_force/.test(get), "get answers the language in force");
  const list = between(s, "async fn handle_language_list(", "\n    }\n");
  assert.ok(/"languages": self\.catalogues/.test(list), "list answers the catalogues a set applies");
  const m = readFileSync(mf, "utf8");
  // Timezone lift (named, accepted with that row): the respondent list
  // carries the three timezone verbs beside the language verbs.
  const types = between(m, "request_types = [", "]");
  assert.ok(/shelf = "system\.locale"/.test(m) && /"language\.set"/.test(types) && /"language\.get"/.test(types) && /"language\.list"/.test(types));
  assert.ok(!/"language\.(set|get|list)" = \{/.test(m), "no language verb declares a write or step-up capability");
});
