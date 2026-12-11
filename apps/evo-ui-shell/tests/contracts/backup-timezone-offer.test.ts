// Contract: after an import, a time zone the device refused is offered to
// the operator to apply with their own timezone.set.
//
// import_backup puts the language and the zone back after the settings.
// timezone.set is a write at system_admin, and the call the backup
// dispatches does not carry that grant, so the device answers it among
// the refused items as { domain: "settings", item: "timezone", reason }
// with the zone from the backup in the reason. The zone is the backup's
// own settings.locale.timezone: the glass takes it from the backup it
// sent, and keeps no store of its own.
//
//  - The refused list is painted as before, every item, the time zone
//    among them; nothing is hidden.
//  - When the refused items name the time zone and the backup sent carried
//    one, the Backup stage offers to apply that zone. The offer reads
//    timezone.list once; it can be pressed only when the zone is one the
//    device lists. A zone the device does not hold is named and not
//    offered.
//  - Pressing it sends timezone.set { v: 1, timezone } once, through the
//    timezone hook (the stored-bearer rule, the operator's own session);
//    while it waits nothing else is sent. The answer is the zone shown. A
//    household lock paints the household line and opens the household
//    door; any other refusal is shown as given.
//  - The backup hook is untouched: it neither reads nor sets a zone.
// Run:
//   node --experimental-strip-types --test tests/contracts/backup-timezone-offer.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const helperPath = join(root, "features", "system", "backup-timezone.ts");
const panel = readFileSync(join(root, "features", "system", "BackupPanel.tsx"), "utf8");
const backupHook = readFileSync(join(root, "features", "system", "useSystemBackup.ts"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

async function helper(): Promise<typeof import("../../src/features/system/backup-timezone.ts")> {
  assert.ok(existsSync(helperPath), "features/system/backup-timezone.ts exists");
  return await import("../../src/features/system/backup-timezone.ts");
}

const zoneRefusal = { domain: "settings", item: "timezone", reason: 'the zone "Europe/Warsaw" in the backup was not applied: verb_capability_scope_not_granted' };

test("the zone is the backup's own settings.locale.timezone, or none", async () => {
  const { backupZone } = await helper();
  assert.equal(backupZone({ v: 1, settings: { locale: { language: "en", timezone: "Europe/Warsaw" } } }), "Europe/Warsaw");
  for (const bad of [{}, { settings: {} }, { settings: { locale: null } }, { settings: { locale: { language: "en" } } }, { settings: { locale: { timezone: "" } } }, { settings: { locale: { timezone: 3 } } }, { settings: [] }]) {
    assert.equal(backupZone(bad as Record<string, unknown>), null, JSON.stringify(bad));
  }
});

test("the offer: a refused settings/timezone item and a zone in the backup sent; anything else is none", async () => {
  const { refusesTimezone, timezoneOffer } = await helper();
  assert.equal(refusesTimezone([zoneRefusal]), true);
  assert.equal(refusesTimezone([{ domain: "settings", item: "language", reason: "x" }, { domain: "config", item: "zone Kitchen", reason: "y" }]), false);
  assert.equal(refusesTimezone([{ domain: "config", item: "timezone", reason: "x" }]), false, "only the settings item");
  assert.equal(refusesTimezone([]), false);
  assert.equal(timezoneOffer([zoneRefusal], "Europe/Warsaw"), "Europe/Warsaw");
  assert.equal(timezoneOffer([zoneRefusal], null), null, "no zone in the backup sent: no offer");
  assert.equal(timezoneOffer([], "Europe/Warsaw"), null, "every item went back: no offer");
  assert.equal(timezoneOffer(null, "Europe/Warsaw"), null, "no import answered: no offer");
});

test("the stage: the zone comes from the backup sent; the refused list is painted whole; the offer reads the list once and sends one set", () => {
  const raw = panel;
  const c = code(panel);
  assert.ok(/import \{ useSystemTimezone \} from "\.\/useSystemTimezone";/.test(raw), "the timezone hook, the operator's own session");
  assert.ok(/import \{ backupZone, timezoneOffer \} from "\.\/backup-timezone";/.test(raw));
  const imp = between(c, "const onConfirmImport = async", "\n  };");
  assert.ok(/const backup = parseBackupText\(text\);\s*if \(backup === null\) return;\s*setImportedZone\(backupZone\(backup\)\);/.test(imp), "the zone is the one in the backup being sent");
  assert.ok(imp.indexOf("setImportedZone(") < imp.indexOf("await importBackup("), "taken before the send");
  assert.ok(/const offer = timezoneOffer\(refused, importedZone\);/.test(c));
  const shown = between(raw, "{refused !== null ? (", ") : null}");
  assert.ok(/refused\.map\(\(r, i\) =>/.test(shown) && !/refused\.filter\(/.test(c), "every refused item is painted; none is hidden");
  const list = between(c, "useEffect(() => {", "}, [offer]);");
  assert.ok(/if \(offer === null\) return;/.test(list), "no offer, no read");
  assert.equal((list.match(/await listTimezones\(\)/g) ?? []).length, 1, "timezone.list once when an offer appears");
  const apply = between(c, "const onApplyZone = async", "\n  };");
  assert.ok(/if \(offer === null \|\| zoneBusy\) return;/.test(apply), "nothing is sent while a set is in flight");
  assert.ok(/if \(timezoneSetPayload\(offer, zones\) === null\) return;/.test(apply), "only a zone the device lists");
  assert.equal((apply.match(/setTimezone\(/g) ?? []).length, 1, "one set");
  assert.ok(/const r = await setTimezone\(offer, zones\);/.test(apply));
  assert.ok(/if \(r\.ok\) \{\s*setZoneApplied\(r\.value\);\s*return;\s*\}/.test(apply), "the answer is the zone shown");
  assert.ok(/if \(isHouseholdLocked\(r\)\) \{\s*setZoneNote\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(apply), "a lock opens the household door");
  assert.ok(/setZoneNote\(r\.message\);/.test(apply), "any other refusal is shown as given");
  assert.ok(/onClick=\{\(\) => void onApplyZone\(\)\}/.test(raw));
  assert.ok(/disabled=\{zoneBusy \|\| timezoneSetPayload\(offer, zones\) === null\}/.test(raw), "off until the zone is one the device lists");
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(c), "no second store");
  assert.ok(/const locked = busy;/.test(c), "the stage lock is as it was");
});

test("the backup hook is untouched: it neither reads nor sets a zone", () => {
  assert.ok(!/timezone|locale|language/i.test(code(backupHook)));
  assert.equal((code(backupHook).match(/pluginRequest\(/g) ?? []).length, 2);
});

test("the strings exist, are ASCII, carry no row id, and say the zone was not applied", () => {
  const value = (key: string): string => {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
    assert.ok(m !== null, key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(m[1]), key + " carries no row id");
    return m[1];
  };
  assert.ok(/\{zone\}/.test(value("settings.backup.zoneOffer")) && /not applied/i.test(value("settings.backup.zoneOffer")));
  assert.ok(/\{zone\}/.test(value("settings.backup.zoneApply")));
  assert.ok(/\{zone\}/.test(value("settings.backup.zoneApplied")));
  assert.ok(/\{zone\}/.test(value("settings.backup.zoneNotHeld")));
  value("settings.backup.zoneListUnread");
  value("settings.backup.zoneSetting");
  assert.ok(!/\b[A-Z][0-9]\b/.test(code(readFileSync(helperPath, "utf8"))), "no row id in the helper");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin reports a zone it could not apply as settings / timezone, naming the zone from the backup", (t) => {
  const rs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.system.backup", "src", "lib.rs");
  if (!existsSync(rs)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  assert.ok(/for \(item, reason\) in put_locale\(d, locale\)\.await \{\s*put\("settings", item, Err\(reason\)\);/.test(s), "the locale items are settings items");
  const tz = between(s, '"timezone.set",', "not_back\n}");
  assert.ok(/"timezone"\.to_string\(\),\s*format!\(\s*"the zone \{:\?\} in the backup was not applied: \{reason\}",\s*locale\.timezone/.test(tz), "a refused set is item timezone, naming the backup's zone");
  assert.ok(/timezone: String,/.test(between(s, "struct LocaleRecord {", "\n}")), "the backup's locale carries the zone");
});
