// Contract: Settings > System > Updates is a way into the Software update
// view, not a placeholder. The updater is fielded on the Update view; the
// System rail must not call it Planned. The stage names what the updater
// delivers (plugins and the host files) and offers one button that opens
// the Update view - the same shortcut shape as Settings > Multi-room. The
// stage sends nothing and mounts no updater of its own: there is one
// updater path. Maintenance is still planned and stays so; the System
// group stays partial.
// Run:
//   node --experimental-strip-types --test tests/contracts/system-updates-stage.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const surface = readFileSync(join(root, "features", "system", "SystemSurface.tsx"), "utf8");
const app = readFileSync(join(root, "app", "App.tsx"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");

const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

function str(key: string): string {
  const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  assert.ok(m !== null, key + " is in the catalogue");
  return m[1];
}

test("the rail does not call Updates Planned; Maintenance still is", () => {
  const c = code(surface);
  const summary = between(c, "function systemStageSummary(", "\n}");
  assert.ok(/if \(id === "updates"\) return t\("settings\.system\.summary\.updates"\);/.test(summary), "Updates has its own summary");
  assert.ok(/return t\("settings\.system\.summary\.planned"\);/.test(summary), "the planned fallback stays for Maintenance");
  assert.equal(str("settings.system.summary.updates"), "Check / apply");
  assert.notEqual(str("settings.system.summary.updates"), str("settings.system.summary.planned"));
});

test("the Updates stage opens the Update view and sends nothing", () => {
  const c = code(surface);
  const stage = between(c, 'if (id === "updates") {', "\n    }");
  assert.ok(/\{header\}/.test(stage), "the stage keeps its header");
  assert.ok(/t\("settings\.system\.updatesWhere"\)/.test(stage), "it says where updates are checked and applied");
  assert.ok(/<button[\s\S]*?onClick=\{onOpenUpdate\}[\s\S]*?t\("settings\.system\.openUpdate"\)[\s\S]*?<\/button>/.test(stage), "one button opens the Update view");
  assert.ok(!/stagePlaceholder/.test(stage), "not the placeholder");
  // One updater path: the System surface mounts no updater and sends no updater verb.
  assert.ok(!/SoftwareUpdateSurface|UpdaterPanel|useSystemUpdater|UPDATER_|updater\./.test(c), "no second updater path");
  // The placeholder stays only for the stages that are still planned.
  assert.ok(/t\("settings\.system\.stagePlaceholder"\)/.test(c), "Maintenance keeps its placeholder");
});

test("the shortcut is threaded the way Multi-room's is, and the app opens the Update view", () => {
  const c = code(surface);
  assert.equal((c.match(/onOpenUpdate: \(\) => void;/g) ?? []).length, 3, "SystemSurface, the group content and the System group take it");
  assert.ok(/onOpenUpdate=\{onOpenUpdate\}/.test(c), "SystemSurface hands it to the group content");
  assert.ok(/<SystemGroup diagnostics=\{props\.diagnostics\} onOpenUpdate=\{props\.onOpenUpdate\} \/>/.test(c), "the group content hands it to the System group");
  assert.ok(/onOpenUpdate=\{\(\) => navigateToView\("update"\)\}/.test(code(app)), "the app opens the Update view");
});

test("the strings say what the updater delivers, are ASCII, and carry no row id", () => {
  const intent = str("settings.system.intent.updates");
  assert.ok(/plugin/i.test(intent) && /host files/i.test(intent), "plugins and the host files");
  assert.ok(!/core/i.test(intent), "the updater does not deliver the core");
  for (const key of ["settings.system.summary.updates", "settings.system.intent.updates", "settings.system.updatesWhere", "settings.system.openUpdate"]) {
    const v = str(key);
    assert.ok(/^[\x20-\x7e]+$/.test(v), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), key + " carries no row id");
  }
  assert.equal(str("settings.system.openUpdate"), "Open Software update");
});
