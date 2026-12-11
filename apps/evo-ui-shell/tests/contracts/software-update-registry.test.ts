// Contract: Software update registers no update source. This
// distribution's updates are the device's own updater (shelf
// system.updater, ./software-update-updater.test.ts), which takes its
// source from its own configuration on the device, not from the steward's
// plugin registries. So nothing on this view, in the shell or at boot
// lists, registers, refreshes or unregisters a plugin registry, the
// update-source helpers and their copy are gone, and the view's comments
// no longer speak of a registration. This file turns RED if the registry
// path comes back.
//
// What stays: ComingSoon is off this view, the view itself has no channel
// picker (the updater's channel, chosen in its panel, is the only one -
// ./software-update-updater.test.ts),
// the dead update block on Operations stays gone, and the audio
// write-socket count is untouched.
// Run:
//   node --experimental-strip-types --test tests/contracts/software-update-registry.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const updateDir = join(root, "features", "update");
const viewPath = join(updateDir, "SoftwareUpdateSurface.tsx");
const view = readFileSync(viewPath, "utf8");
const app = readFileSync(join(root, "app", "App.tsx"), "utf8");
const boot = readFileSync(join(root, "runtime", "boot.tsx"), "utf8");
const ops = readFileSync(join(root, "features", "operations", "OperationsSurface.tsx"), "utf8");
const opsState = readFileSync(join(root, "features", "operations", "useOperationsState.ts"), "utf8");
const audioHook = readFileSync(join(root, "features", "audio", "useAudioOptions.ts"), "utf8");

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

const REGISTRY = /registerPluginRegistry|unregisterPluginRegistry|listPluginRegistries|refreshPluginRegistry|register_plugin_registry|unregister_plugin_registry|list_plugin_registries|refresh_plugin_registry/;

test("nothing on Software update lists, registers, refreshes or unregisters a plugin registry", () => {
  for (const f of sources(updateDir)) {
    const c = code(readFileSync(f, "utf8"));
    const rel = f.slice(root.length + 1);
    assert.ok(!REGISTRY.test(c), rel + " carries no registry op");
    assert.ok(!/PluginsAdminModule|PluginsModule/.test(c), rel + " uses no steward plugins module");
    assert.ok(!/evo-audio-prod|public_key_fingerprint|registry\.toml|registry\.sig|targetTriple/.test(c), rel + " carries no registration payload");
  }
});

test("no other place in the shell registers one, and nothing does at boot", () => {
  for (const f of sources(root)) {
    if (f.startsWith(join(root, "sdk") + "/")) continue;
    const c = code(readFileSync(f, "utf8"));
    assert.ok(!/registerPluginRegistry\(|register_plugin_registry/.test(c), f.slice(root.length + 1) + " registers no plugin registry");
  }
  assert.ok(!REGISTRY.test(code(app)) && !REGISTRY.test(code(boot)), "no registry op in the shell or at boot");
});

test("the update-source helpers and their copy are gone", () => {
  assert.ok(!existsSync(join(updateDir, "useSoftwareUpdate.ts")), "the update-source hook is gone");
  assert.ok(!existsSync(join(updateDir, "software-update.ts")), "the update-source helper is gone");
  for (const k of ["update.checking", "update.present", "update.registering", "update.registered", "update.refused", "update.listFailed", "update.noTriple"]) {
    assert.ok(!(k in en), k + " is gone");
  }
});

test("the view is the updater alone, and its comments no longer speak of a registration", () => {
  assert.ok(/<UpdaterPanel \/>/.test(view), "the view renders the updater");
  assert.ok(!/useSoftwareUpdate|phaseLine|UpdatePhase/.test(view), "no update-source check runs when the view opens");
  assert.ok(!/regist/i.test(view), "nothing in the view, comments included, speaks of registering");
});

test("ComingSoon is off this view; no channel picker; the strings that stay are ASCII and carry no row id", () => {
  const update = between(app, '{activeView === "update" ? (', ") : null}");
  assert.ok(/<SoftwareUpdateSurface \/>/.test(update), "the view is the update surface");
  assert.ok(!/ComingSoonSurface/.test(update), "ComingSoon is off this view");
  assert.ok(!/<select|EvoSelect|type="radio"|role="radio"|channel picker/i.test(view), "the view has no channel picker of its own");
  // Channel (named, lifted with that row): the only channel control is the
  // updater panel's, and it sends updater.channel.set alone.
  const panel = readFileSync(join(updateDir, "UpdaterPanel.tsx"), "utf8");
  assert.ok(!/setUpdateChannel|set_update_channel|getUpdateChannels/.test(code(panel)), "never the steward's channel ops");
  for (const key of ["update.title", "update.lede", "update.channelNote"]) {
    const v = (en as Record<string, string>)[key];
    assert.ok(typeof v === "string", key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(v), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), key + " carries no row id");
  }
  assert.ok(!/\b[A-Z][0-9]\b/.test(view), "no row id in the view");
});

test("the dead update block on Operations stays gone", () => {
  assert.ok(!/Core channel|Plugins channel|setUpdateChannel|applyUpdate|apply-core-update|apply-plugin-updates|updatesChannelStatus|updatesCoreStatus|updatesPluginsStatus|state\.updates/.test(ops), "no channel status, no channel buttons, no apply buttons");
  assert.ok(!/getUpdateStatus|UpdateStatusPayload|updates:/.test(opsState), "no dead update read");
  assert.ok(!/updatesChannelStatus|updatesCoreStatus|updatesPluginsStatus/.test(app), "the call site carries no update status");
  assert.ok(/setLogLevel|Toggle SSH/.test(ops), "the rest of Operations stays");
});

test("the audio write-socket count is untouched by this view", () => {
  assert.equal((audioHook.match(/await writeRequest\(/g) ?? []).length, 12);
});
