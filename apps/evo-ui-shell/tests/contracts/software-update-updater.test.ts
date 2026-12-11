// Contract: Software update paints the device's in-app updater, on the
// system.updater verbs and nothing else.
//
// The updater plugin answers on shelf system.updater, each verb { v: 1 }:
// updater.check and updater.apply { component, version } start work and
// are writes at system_admin; updater.status, updater.history { limit? }
// and updater.channel.get are reads. A verb that starts work answers at
// once { v, accepted: true, op } or { v, accepted: false, error: { code,
// detail } }; the glass then reads updater.status until the run settles
// (starting and applying are in flight; checked, applied, refused,
// rolled_back and idle are not). The status carries the channel and the
// last check's inventory: { v, channel, checked_at_utc, items: [{
// component, kind, installed_version, available_version, reason }],
// host_files: { state, code? } }.
//
//  - Reads ride this hook's anonymous socket. The two writes ride the
//    stored-bearer rule (powerWriteSocket), like the backup's: with a
//    stored bearer a private socket that presents it, with none the
//    anonymous socket.
//  - A press is one send. Apply names one offered item: its component and
//    the version the check offered. Nothing is sent while a send is in
//    flight or a run is in progress.
//  - Apply asks first. Pressing Apply raises the one guarded confirm,
//    which says the player restarts and the previous version is put back
//    if the new one does not start; only its confirm sends updater.apply,
//    and Cancel sends nothing.
//  - The steward's update ops (inventory, check, apply, channels,
//    auto-apply) are not on this surface.
//  - Channel (named, lifted with that row): the channel is chosen here
//    from the three the device names - production, test, alpha. A choice
//    other than the one in force sends one updater.channel.set
//    { v: 1, channel } on the write rule, and the status is read until it
//    settles (channel_set). The glass sends no other channel and no
//    other channel verb; the note under the channel says it is chosen
//    here and used by the next check.
//  - A household lock paints the household line and opens the household
//    door.
//  - The view is this panel alone (./software-update-registry.test.ts).
// Run:
//   node --experimental-strip-types --test tests/contracts/software-update-updater.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const updateDir = join(root, "features", "update");
const helperPath = join(updateDir, "updater.ts");
const hookPath = join(updateDir, "useSystemUpdater.ts");
const panelPath = join(updateDir, "UpdaterPanel.tsx");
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

async function helper(): Promise<typeof import("../../src/features/update/updater.ts")> {
  assert.ok(existsSync(helperPath), "features/update/updater.ts exists");
  return await import("../../src/features/update/updater.ts");
}

const INVENTORY = {
  v: 1,
  channel: "production",
  checked_at_utc: "2026-11-26T18:00:00Z",
  items: [
    { component: "org.evoframework.playback.mpd", kind: "plugin", installed_version: "2.3.0", available_version: "2.4.0", installed_bytes: "known", reason: "newer" },
    { component: "evo-host-files", kind: "host-files", installed_version: null, available_version: "2026.11.26", installed_bytes: "unknown", reason: "no_record" }
  ],
  host_files: { state: "ok" }
};

test("the shelf, the verbs the glass sends, the payloads", async () => {
  const h = await helper();
  assert.equal(h.UPDATER_SHELF, "system.updater");
  assert.deepEqual(h.UPDATER_VERBS, {
    check: "updater.check",
    status: "updater.status",
    apply: "updater.apply",
    history: "updater.history",
    channelGet: "updater.channel.get",
    channelSet: "updater.channel.set"
  });
  const hh = h as unknown as Record<string, unknown>;
  assert.deepEqual(hh["UPDATER_CHANNELS"], ["production", "test", "alpha"], "the three channels the device names");
  const setPayload = hh["channelSetPayload"] as (c: string, current: string | null) => unknown;
  assert.equal(typeof setPayload, "function");
  assert.deepEqual(setPayload("test", "production"), { v: 1, channel: "test" });
  assert.deepEqual(Object.keys((setPayload("alpha", "production") ?? {}) as object), ["v", "channel"]);
  assert.equal(setPayload("production", "production"), null, "the channel in force: nothing sent");
  for (const bad of ["beta", "Production", "dev", "prod", "", " test"]) {
    assert.equal(setPayload(bad, "production"), null, `${JSON.stringify(bad)} is not a channel the device names: nothing sent`);
  }
  assert.deepEqual(h.UPDATER_PAYLOAD, { v: 1 });
  const p = h.applyPayload("org.evoframework.playback.mpd", "2.4.0");
  assert.deepEqual(p, { v: 1, component: "org.evoframework.playback.mpd", version: "2.4.0" });
  assert.deepEqual(Object.keys(p), ["v", "component", "version"], "apply names one component and one version, nothing else");
  assert.deepEqual(h.historyPayload(), { v: 1, limit: h.HISTORY_LIMIT });
  assert.ok(h.HISTORY_LIMIT >= 1 && h.HISTORY_LIMIT <= 50, "within what the device answers");
});

test("the status decodes: channel, state, the run, the error, the inventory", async () => {
  const h = await helper();
  assert.deepEqual(h.decodeUpdaterStatus({ v: 1, channel: "production", state: "idle", inventory: null }), {
    channel: "production", state: "idle", op: null, component: null, version: null,
    startedAt: null, finishedAt: null, error: null, inventory: null
  });
  const checked = h.decodeUpdaterStatus({
    v: 1, channel: "production", state: "checked", op: "check",
    started_at_utc: "2026-11-26T18:00:00Z", finished_at_utc: "2026-11-26T18:00:04Z",
    summary: { items: 2 }, inventory: INVENTORY
  });
  assert.ok(checked !== null);
  assert.equal(checked.state, "checked");
  assert.equal(checked.op, "check");
  assert.equal(checked.finishedAt, "2026-11-26T18:00:04Z");
  assert.deepEqual(checked.inventory, {
    checkedAt: "2026-11-26T18:00:00Z",
    items: [
      { component: "org.evoframework.playback.mpd", kind: "plugin", installedVersion: "2.3.0", availableVersion: "2.4.0", reason: "newer" },
      { component: "evo-host-files", kind: "host-files", installedVersion: null, availableVersion: "2026.11.26", reason: "no_record" }
    ],
    hostFiles: { state: "ok", code: null }
  });
  const refused = h.decodeUpdaterStatus({
    v: 1, channel: "test", state: "refused", op: "apply", component: "org.evoframework.playback.mpd", version: "2.4.0",
    error: { code: "hash_mismatch", detail: "the bundle hash does not match" }, inventory: null
  });
  assert.deepEqual(refused?.error, { code: "hash_mismatch", detail: "the bundle hash does not match" });
  assert.equal(refused?.component, "org.evoframework.playback.mpd");
  const unavailable = h.decodeUpdaterStatus({ v: 1, channel: "alpha", state: "checked", inventory: { ...INVENTORY, items: [], host_files: { state: "unavailable", code: "fetch_failed" } } });
  assert.deepEqual(unavailable?.inventory?.hostFiles, { state: "unavailable", code: "fetch_failed" });
  assert.deepEqual(unavailable?.inventory?.items, [], "an empty offer is an empty list");
  const partial = h.decodeUpdaterStatus({ v: 1, channel: "production", state: "checked", inventory: { ...INVENTORY, items: [{ component: "x" }, INVENTORY.items[0]] } });
  assert.equal(partial?.inventory?.items.length, 1, "an item the glass could not apply is not painted");
  for (const bad of [null, {}, { v: 1, state: "idle" }, { v: 1, channel: "production" }, { v: 1, channel: 3, state: "idle" }, []]) {
    assert.equal(h.decodeUpdaterStatus(bad), null, JSON.stringify(bad));
  }
});

test("a start answers accepted or refused; anything else is nothing", async () => {
  const h = await helper();
  assert.deepEqual(h.decodeStartAnswer({ v: 1, accepted: true, op: "check" }), { accepted: true });
  assert.deepEqual(
    h.decodeStartAnswer({ v: 1, accepted: false, error: { code: "busy", detail: "another update is running" } }),
    { accepted: false, error: { code: "busy", detail: "another update is running" } }
  );
  assert.deepEqual(
    h.decodeStartAnswer({ v: 1, accepted: false, error: { code: "helper_unavailable" } }),
    { accepted: false, error: { code: "helper_unavailable", detail: null } }
  );
  for (const bad of [null, {}, { v: 1 }, { v: 1, accepted: "yes" }, { v: 1, accepted: false }]) {
    assert.equal(h.decodeStartAnswer(bad), null, JSON.stringify(bad));
  }
});

test("the history decodes newest first as the device answers it", async () => {
  const h = await helper();
  const entries = h.decodeHistory({
    v: 1,
    entries: [
      { v: 1, op: "apply", component: "org.evoframework.playback.mpd", version: "2.4.0", state: "rolled_back", error: { code: "rolled_back", detail: "not admitted" }, at_utc: "2026-11-26T18:10:00Z" },
      { v: 1, op: "channel", state: "channel_set", summary: { channel: "test" }, at_utc: "2026-11-26T18:05:00Z" }
    ]
  });
  assert.deepEqual(entries, [
    { at: "2026-11-26T18:10:00Z", op: "apply", state: "rolled_back", component: "org.evoframework.playback.mpd", version: "2.4.0", error: { code: "rolled_back", detail: "not admitted" } },
    { at: "2026-11-26T18:05:00Z", op: "channel", state: "channel_set", component: null, version: null, error: null }
  ]);
  assert.deepEqual(h.decodeHistory({ v: 1, entries: [] }), []);
  assert.equal(h.decodeHistory({ v: 1 }), null, "a failed read is not an empty history");
  assert.equal(h.decodeHistory(null), null);
});

test("starting and applying are in flight; everything else has settled", async () => {
  const h = await helper();
  for (const s of ["starting", "applying"]) assert.equal(h.isUpdaterRunning(s), true, s);
  for (const s of ["idle", "checked", "applied", "refused", "rolled_back", "channel_set", "anything"]) {
    assert.equal(h.isUpdaterRunning(s), false, s);
  }
});

test("the hook: reads on the anonymous socket; the two writes on the stored-bearer rule; one send per press; the poll reads status only", () => {
  const raw = read(hookPath);
  const hook = code(raw);
  assert.ok(/import \{ powerWriteSocket \} from "\.\.\/system\/power-write-socket";/.test(raw), "the same rule function as the power and backup writes");
  const seed = between(hook, "const seedTransport = useCallback(", "}, []);");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\) \}\)/.test(seed) && !/bearer/i.test(seed), "the read socket is anonymous");
  const pick = between(hook, "const writeTransport = useCallback(", "}, [seedTransport]);");
  assert.ok(/if \(powerWriteSocket\(storedBearer\(\) !== undefined\) === "seed"\) \{\s*return seedTransport\(\);\s*\}/.test(pick), "no bearer: the anonymous socket");
  assert.ok(/new WsTransport\(\{ url: frameworkWsUrl\(\), bearerSource: storedBearer \}\)/.test(pick), "a stored bearer: a private socket that presents it");
  assert.ok(/onBearerChange\(/.test(hook) && /\.rotateBearer\(\)/.test(hook) && /void tx\.close\(\)/.test(hook) && /void seed\.close\(\)/.test(hook), "rotated on the bus, closed on unmount");

  const sends = hook.match(/pluginRequest\([^;]*\)/g) ?? [];
  assert.equal(sends.length, 3, "three sends in all: the status read, the history read, and the one write that check and apply share");
  for (const s of sends) assert.ok(/^pluginRequest\(\w+, UPDATER_SHELF, (UPDATER_VERBS\.\w+|verb),/.test(s), "every send is on the updater shelf: " + s);
  assert.ok(/pluginRequest\(seed, UPDATER_SHELF, UPDATER_VERBS\.status, UPDATER_PAYLOAD\)/.test(hook), "status is a read on the anonymous socket");
  assert.ok(/pluginRequest\(seed, UPDATER_SHELF, UPDATER_VERBS\.history, historyPayload\(\)\)/.test(hook), "history is a read on the anonymous socket");

  const check = between(hook, "const check = useCallback(", "}, [send]);");
  const apply = between(hook, "const apply = useCallback(", "}, [send]);");
  assert.ok(/send\(UPDATER_VERBS\.check, UPDATER_PAYLOAD\)/.test(check), "check sends updater.check with the version payload");
  assert.ok(/send\(UPDATER_VERBS\.apply, applyPayload\(item\.component, item\.availableVersion\)\)/.test(apply), "apply names the offered component and the offered version");
  const send = between(hook, "const send = useCallback(", "}, [writeTransport, startPolling]);");
  assert.equal((send.match(/pluginRequest\(/g) ?? []).length, 1, "one send per press");
  assert.ok(/pluginRequest\(transport, UPDATER_SHELF, verb, payload\)/.test(send), "the write rides the write socket");
  assert.ok(/if \(busyRef\.current\) return \{ ok: false,/.test(send), "nothing is sent while a send is in flight");
  assert.ok(/subclass: r\.error\.subclass \?\? null/.test(send), "a refusal keeps its subclass");
  assert.ok(/const answer = decodeStartAnswer\(r\.value\);/.test(send), "the start answer is decoded");
  assert.ok(/if \(!answer\.accepted\) \{[\s\S]*?return \{ ok: false,/.test(send), "a refused start is shown and nothing is polled");
  assert.ok(send.indexOf("startPolling()") > send.indexOf("if (!answer.accepted)"), "only an accepted start polls");

  const poll = between(hook, "const startPolling = useCallback(", "}, [readStatus, readHistory]);");
  assert.ok(/setTimeout\(/.test(poll) && /POLL_MS/.test(poll) && /POLL_LIMIT/.test(poll), "a bounded poll at the device's pace");
  assert.ok(/readStatus\(\)/.test(poll) && !/pluginRequest\(/.test(poll), "the poll is the status read");
  assert.ok(/isUpdaterRunning\(/.test(poll), "the poll ends when the run settles");
  assert.ok(/readHistory\(\)/.test(poll), "a settled run re-reads the history");
  assert.ok(/clearTimeout\(/.test(hook), "the poll stops on unmount");
  assert.ok(!/intent\.apply|writeRequest|useAudioOptions|tryUseFrameworkTransport|setInterval/.test(hook), "no probe, no shared-socket write, not the audio write path");
});

test("the steward's update ops are not on this surface; a channel is recorded only through the one listed channel.set", () => {
  const files = readdirSync(updateDir).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => join(updateDir, f));
  assert.ok(files.includes(helperPath) && files.includes(hookPath) && files.includes(panelPath));
  const steward = /UpdatesModule|UpdatesAdminModule|listUpdateInventory|list_update_inventory|checkUpdatesNow|check_updates_now|applyUpdate|apply_update|getUpdateChannels|get_update_channels|setUpdateChannel|set_update_channel|setAutoApplyPolicy|set_auto_apply_policy|getAutoApplyPolicies|get_auto_apply_policies/;
  for (const f of files) {
    const c = code(readFileSync(f, "utf8"));
    assert.ok(!steward.test(c), f.slice(root.length + 1) + " carries no steward update op");
    if (f !== helperPath) assert.ok(!/"updater\.channel\.set"/.test(c), f.slice(root.length + 1) + " names no channel verb of its own: it is named once, in the helper");
  }
  assert.ok(!steward.test(code(read(join(root, "app", "App.tsx")))), "nor does the shell");
});

test("the panel: painted from the status; a press is guarded; Apply is per offered item; a lock is the household door", () => {
  const panel = code(read(panelPath));
  assert.ok(/const \{ status, history, readError, busy, polling, stalled, check, apply, setChannel \} = useSystemUpdater\(\);/.test(panel));
  assert.ok(/const blocked = busy \|\| polling \|\| \(status !== null && isUpdaterRunning\(status\.state\)\);/.test(panel), "nothing is sent while a send or a run is in flight");
  assert.equal((panel.match(/disabled=\{blocked\}/g) ?? []).length, 3, "Check, each Apply and each channel are blocked together");
  assert.ok(/status\.inventory\.items\.map\(/.test(panel), "Apply is per offered item");
  assert.ok(/onPress\(check\)/.test(panel));
  assert.ok(/channel: status\.channel \}\)\}\s*<\/p>\s*<p className="feature-description settings-help">\{t\("update\.channelNote"\)\}<\/p>/.test(panel), "the note sits under the channel line");
  const press = between(panel, "const onPress = async", "\n  };");
  assert.ok(/if \(blocked\) return;/.test(press));
  assert.ok(
    /if \(isHouseholdLocked\(r\)\) \{\s*setError\(t\("household\.locked\.body"\)\);\s*if \(household !== null\) household\.open\(\);\s*return;\s*\}/.test(press),
    "a lock paints the household line and opens the door"
  );
  assert.ok(!/PairDeviceFlow|setPairOpen|isPairRequired/.test(panel), "a lock never opens Pair");
  assert.ok(!/<select|EvoSelect|type="radio"/.test(panel), "no select and no native radio");
  assert.ok(/t\("update\.updater\.channel", \{ channel: status\.channel \}\)/.test(panel), "the channel the device recorded is shown");
});

test("Apply asks first: the one guarded confirm; only its confirm sends; Cancel sends nothing", () => {
  const raw = read(panelPath);
  const panel = code(raw);
  assert.ok(/import \{ StepUpConfirm \} from "\.\.\/\.\.\/components\/StepUpConfirm";/.test(raw), "the shared guarded confirm, not a new modal");
  assert.ok(/const \[pending, setPending\] = useState<OfferedItem \| null>\(null\);/.test(panel));
  const list = between(panel, "status.inventory.items.map(", "</ul>");
  assert.ok(/onClick=\{\(\) => setPending\(item\)\}/.test(list), "Apply in the list raises the confirm");
  assert.ok(!/apply\(|onPress\(/.test(list), "Apply in the list sends nothing");
  assert.equal((panel.match(/\bapply\(/g) ?? []).length, 1, "one place sends updater.apply");
  assert.equal((panel.match(/<StepUpConfirm\b/g) ?? []).length, 1, "one confirm");
  const confirm = between(panel, "<StepUpConfirm", "onConfirm={onConfirmApply}");
  assert.ok(/body=\{t\("update\.updater\.applyHelp"\)\}/.test(confirm), "the confirm says the player restarts and the previous version comes back");
  assert.ok(/onCancel=\{\(\) => setPending\(null\)\}/.test(confirm), "Cancel only closes it");
  assert.ok(/pending !== null \? \(\s*<StepUpConfirm/.test(panel), "the confirm is up only for a pressed item");
  const go = between(panel, "const onConfirmApply = (): void => {", "\n  };");
  assert.ok(/const item = pending;\s*setPending\(null\);\s*if \(item !== null\) void onPress\(\(\) => apply\(item\)\);/.test(go), "the confirm sends the item it was raised for, once");
  assert.ok(!/setPending\(/.test(between(panel, "const onPress = async", "\n  };")), "a send never raises a confirm");
});

test("the view: the updater panel", () => {
  const view = read(join(updateDir, "SoftwareUpdateSurface.tsx"));
  assert.ok(/import \{ UpdaterPanel \} from "\.\/UpdaterPanel";/.test(view));
  assert.ok(/<UpdaterPanel \/>/.test(view));
});

test("the copy is ASCII, carries no row id, and tells the truth about applying", () => {
  const keys = Object.keys(en).filter((k) => k.startsWith("update.updater."));
  assert.ok(keys.length >= 20, "the updater copy exists");
  for (const k of keys) {
    const v = (en as Record<string, string>)[k];
    assert.ok(/^[\x20-\x7e]+$/.test(v), k + " is ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), k + " carries no row id");
  }
  assert.ok(/restart/i.test(en["update.updater.applyHelp"]), "applying says the player restarts");
  assert.ok(/previous/i.test(en["update.updater.applyHelp"]), "and that the previous version comes back if the new one does not start");
  assert.equal(en["update.channelNote"], "Choose the channel here. The next check looks for updates on it.");
  for (const p of [helperPath, hookPath, panelPath]) assert.ok(!/\b[A-Z][0-9]\b/.test(code(read(p))), "no row id in source");
});

// ---- the device, when its checkout is beside this one

test("the device: the six verbs, their gates, the status and inventory keys", (t) => {
  const repos = join(here, "..", "..", "..", "..", "..");
  const plugin = join(repos, "evo-device-audio", "plugins", "org.evoframework.system.updater");
  const checkRs = join(repos, "evo-device-audio", "crates", "evo-apply-update", "src", "check.rs");
  if (!existsSync(join(plugin, "manifest.toml")) || !existsSync(checkRs)) {
    t.skip("device checkout not beside this tree");
    return;
  }
  const m = readFileSync(join(plugin, "manifest.toml"), "utf8");
  assert.ok(/shelf = "system\.updater"/.test(m));
  for (const v of ["updater.check", "updater.apply", "updater.channel.set"]) {
    assert.ok(new RegExp('"' + v.replace(/\./g, "\\.") + '" = \\{ kind = "write", scope = "system_admin" \\}').test(m), v + " is a write at system_admin");
  }
  for (const v of ["updater.status", "updater.history", "updater.channel.get"]) {
    assert.ok(new RegExp('"' + v.replace(/\./g, "\\.") + '" = \\{ kind = "read", scope = "system" \\}').test(m), v + " is a read");
  }
  const lib = readFileSync(join(plugin, "src", "lib.rs"), "utf8");
  for (const k of ["state", "op", "component", "version", "started_at_utc", "finished_at_utc", "error", "summary"]) {
    assert.ok(lib.includes('"' + k + '",'), "status carries " + k);
  }
  assert.ok(/"inventory": self\.read_json\("inventory\.json"\)/.test(lib), "status carries the last inventory");
  assert.ok(/json!\(\{"v": PAYLOAD_VERSION, "accepted": true, "op": op\}\)/.test(lib), "an accepted start");
  const c = readFileSync(checkRs, "utf8");
  for (const k of ["component", "kind", "installed_version", "available_version", "reason"]) {
    assert.ok(c.includes('"' + k + '":'), "an offered item carries " + k);
  }
  assert.ok(/"checked_at_utc":/.test(c) && /"host_files": host_files/.test(c));
});

// ---- an apply the device refused because the host lacks a program

test("a refused apply for a missing host program has its own line, with the device's words, and says nothing was changed", () => {
  const panel = code(read(panelPath));
  const refused = between(panel, 'case "refused":', 'case "rolled_back":');
  assert.ok(/s\.error !== null && s\.error\.code === "host_package_missing"/.test(refused), "host_package_missing is told apart from the generic refusal");
  assert.ok(/t\("update\.updater\.state\.hostPackageMissing", \{ detail: s\.error\.detail \?\? s\.error\.code \}\)/.test(refused), "the device's detail names the program and its package");
  assert.ok(refused.indexOf('"host_package_missing"') < refused.indexOf('t("update.updater.state.refused"'), "checked before the generic line");
  const line = (en as Record<string, string>)["update.updater.state.hostPackageMissing"];
  assert.ok(typeof line === "string" && /^[\x20-\x7e]+$/.test(line), "ASCII");
  assert.ok(/\{detail\}/.test(line) && /nothing on the device was changed/i.test(line), "the detail, and that nothing changed");
  assert.ok(!/host_package_missing/.test(line), "not the bare code");
});

test("the device: an apply whose bundle needs a missing program is refused as host_package_missing, before anything changes", (t) => {
  const repos = join(here, "..", "..", "..", "..", "..");
  const rs = join(repos, "evo-device-audio", "crates", "evo-apply-update", "src", "apply_plugin.rs");
  const pk = join(repos, "evo-device-audio", "crates", "evo-apply-update", "src", "packages.rs");
  if (!existsSync(rs) || !existsSync(pk)) {
    t.skip("device checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  assert.ok(/"host_package_missing",\s*packages::describe\(&needed\),/.test(s));
  assert.ok(s.indexOf('"host_package_missing"') < s.indexOf("copy_tree(live, &rollback)"), "refused before the rollback copy or the swap");
  assert.ok(/which this device does not have/.test(readFileSync(pk, "utf8")), "the detail names what is missing");
});

// ---- the channel, chosen here

test("the channel: one listed choice is one updater.channel.set on the write rule; the status settles it; a refusal paints or opens the door", () => {
  const hook = code(read(hookPath));
  const set = between(hook, "const setChannel = useCallback(", "}, [send]);");
  assert.ok(/const payload = channelSetPayload\(channel, current\);\s*if \(payload === null\) \{\s*return \{ ok: false,/.test(set), "a channel the device does not name, or the one in force, sends nothing");
  assert.ok(/return await send\(UPDATER_VERBS\.channelSet, payload\);/.test(set), "the one write site, the channel verb");
  assert.equal((hook.match(/UPDATER_VERBS\.channelSet/g) ?? []).length, 1, "sent from one place");
  const panel = code(read(panelPath));
  const group = between(panel, 'role="radiogroup"', "</div>");
  assert.ok(/aria-label=\{t\("update\.updater\.channelPick"\)\}/.test(group));
  assert.ok(/UPDATER_CHANNELS\.map\(\(channel\) =>/.test(group), "only the channels the device names");
  assert.ok(/role="radio"/.test(group) && /aria-checked=\{status\.channel === channel\}/.test(group), "the channel in force is marked from the device");
  assert.ok(/disabled=\{blocked\}/.test(group), "nothing while a send or a run is in flight");
  assert.ok(/onClick=\{\(\) => void onPress\(\(\) => setChannel\(channel, status\.channel\)\)\}/.test(group), "a press is one send, through the guarded press (household door)");
  assert.ok(panel.indexOf('t("update.channelNote")') > panel.indexOf('role="radiogroup"') - 400, "the note sits with the channel");
  for (const c of ["production", "test", "alpha"]) {
    const v = (en as Record<string, string>)["update.updater.channelName." + c];
    assert.ok(typeof v === "string" && /^[\x20-\x7e]+$/.test(v), "the " + c + " channel has a name");
  }
});

test("the device: updater.channel.set takes alpha, test or production and nothing else", (t) => {
  const repos = join(here, "..", "..", "..", "..", "..");
  const g = join(repos, "evo-device-audio", "crates", "evo-apply-update", "src", "grammar.rs");
  const lib = join(repos, "evo-device-audio", "plugins", "org.evoframework.system.updater", "src", "lib.rs");
  if (!existsSync(g) || !existsSync(lib)) {
    t.skip("device checkout not beside this tree");
    return;
  }
  const s = readFileSync(g, "utf8");
  assert.ok(/"alpha" => Some\(Self::Alpha\),\s*"test" => Some\(Self::Test\),\s*"production" => Some\(Self::Production\),\s*_ => None,/.test(s), "exactly the three");
  const l = readFileSync(lib, "utf8");
  assert.ok(/struct ChannelPayload \{[\s\S]*?channel: String,/.test(l) && /soft_refusal\("bad_channel"/.test(l), "{ v, channel }; anything else is refused bad_channel");
});
