// Contract: the group view shows the stored member groups, clock shape and
// member delays, and writes none of them.
//
// The framework's group record carries member_groups (group ids, never
// device ids), clock_topology (flat_fanout or two_hop, derived on read)
// and member_delays (one entry per current member: kind device or group,
// member_id, delay_ms, 0 when none is set). members stays the device-id
// list. A missing member_groups or member_delays reads as an empty list; a
// missing or unknown clock_topology reads as flat_fanout. The view lists
// each member group, the clock-shape token, and each delay entry as its
// kind, its loaded name or else its id, and its milliseconds - a stored 0
// shows as 0 (lifted (delay row name): the middle token was the id). The glass
// sends set_member_delay, add_member_group and remove_member_group from one
// hook each (each lifted in its own row), and leader_ms is the control it
// already was.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-group-structure.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as dec from "../../src/features/multiroom/decoders.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(s: string, from: string, to: string): string {
  const a = s.indexOf(from);
  assert.ok(a >= 0, "missing " + from);
  const b = s.indexOf(to, a + from.length);
  assert.ok(b > a, "missing " + to);
  return s.slice(a, b);
}

const decode = (dec as Record<string, unknown>)["decodeGroupStructure"] as
  | ((entry: unknown) => { memberGroupIds: string[]; clockTopology: string; memberDelays: Array<{ kind: string; memberId: string; delayMs: number }> })
  | undefined;

test("missing fields read as empty lists and flat_fanout", () => {
  assert.ok(typeof decode === "function", "decodeGroupStructure is exported");
  assert.deepEqual(decode({ group_id: "g", members: ["d1"] }), { memberGroupIds: [], clockTopology: "flat_fanout", memberDelays: [] });
  assert.deepEqual(decode(null), { memberGroupIds: [], clockTopology: "flat_fanout", memberDelays: [] });
  assert.equal(decode({ clock_topology: "ring" }).clockTopology, "flat_fanout", "an unknown shape reads as flat_fanout");
  assert.equal(decode({ clock_topology: 7 }).clockTopology, "flat_fanout");
  assert.equal(decode({ clock_topology: "two_hop" }).clockTopology, "two_hop");
  assert.equal(decode({ clock_topology: "flat_fanout" }).clockTopology, "flat_fanout");
});

test("member groups and every delay entry decode in record order; a stored 0 stays 0; a device and a group with one id stay separate", () => {
  assert.ok(typeof decode === "function");
  const entry = {
    group_id: "g-main",
    members: ["d1", "shared"],
    member_groups: ["g-kitchen", "shared"],
    clock_topology: "two_hop",
    member_delays: [
      { kind: "device", member_id: "d1", delay_ms: 0 },
      { kind: "device", member_id: "shared", delay_ms: 15 },
      { kind: "group", member_id: "g-kitchen", delay_ms: 2000 },
      { kind: "group", member_id: "shared", delay_ms: 0 }
    ]
  };
  const s = decode(entry);
  assert.deepEqual(s.memberGroupIds, ["g-kitchen", "shared"]);
  assert.equal(s.clockTopology, "two_hop");
  assert.deepEqual(s.memberDelays, [
    { kind: "device", memberId: "d1", delayMs: 0 },
    { kind: "device", memberId: "shared", delayMs: 15 },
    { kind: "group", memberId: "g-kitchen", delayMs: 2000 },
    { kind: "group", memberId: "shared", delayMs: 0 }
  ], "no delay entry is dropped");
});

test("members stays the device-id list: no group id is added to it", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const groups = between(hook, "function decodeGroups(", "\nfunction decodeSourceHosts(");
  const pushes = groups.match(/memberDeviceIds\.push\([^)]*\)/g) ?? [];
  assert.deepEqual(pushes, ["memberDeviceIds.push(m)", "memberDeviceIds.push(id)"], "only the members array feeds the device list");
  assert.ok(/const members = entry\["members"\];/.test(groups));
  assert.ok(!/member_groups/.test(groups.slice(0, groups.indexOf("const structure"))), "member_groups is not read into the device list");
  assert.ok(/const structure = decodeGroupStructure\(entry\);/.test(groups), "the three fields come from the one decoder");
  assert.ok(/memberGroupIds: structure\.memberGroupIds,/.test(groups) && /clockTopology: structure\.clockTopology,/.test(groups) && /memberDelays: structure\.memberDelays/.test(groups));
  const summary = between(hook, "groupId: g.groupId,", "}));");
  assert.ok(/memberDeviceIds: g\.memberDeviceIds,/.test(summary), "the summary device list is the decoded device list");
  assert.ok(/memberGroupIds: g\.memberGroupIds,/.test(summary) && /clockTopology: g\.clockTopology,/.test(summary) && /memberDelays: g\.memberDelays/.test(summary));
});

test("the group view lists each member group, the clock shape and each delay entry with kind, id and milliseconds", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/group\.memberGroupIds\.map\(/.test(view), "every member group id");
  assert.ok(/group\.clockTopology/.test(view), "the clock-shape token");
  assert.ok(/group\.memberDelays\.map\(/.test(view), "every delay entry");
  // Lifted (delay row name): the middle token is the loaded name, else the
  // id; the name pins are at the end of this file.
  assert.ok(/d\.kind/.test(view) && /d\.memberId/.test(view) && /ms: d\.delayMs/.test(view), "kind, name or id, and milliseconds; a 0 is shown as 0");
  assert.ok(!/\bfilter\(/.test(view), "no entry is filtered out of the view");
  // Lifted (member delay control): the list itself holds no handler; its
  // one write is the delay control mounted per entry.
  assert.ok(!/onClick|onChange|<button|<input/.test(view), "the list itself holds no handler");
  assert.ok(/<MemberDelayControl[\s\S]*?setMemberDelay=\{setMemberDelay\}/.test(view), "each entry mounts the one delay control");
  // Lifted (member delay control): the mount carries the one write.
  // Lifted (release member group): the mount also carries the release.
  // Lifted (move member group): the mount also carries the loaded groups and the move.
  assert.ok(/<GroupStructure\s+group=\{group\}\s+setMemberDelay=\{setMemberDelay\}\s+releaseMemberGroup=\{releaseMemberGroup\}\s+allGroups=\{allGroups\}\s+moveMemberGroup=\{moveMemberGroup\}\s*\/>/.test(surface), "the group view mounts it");
  assert.ok(/<LeaderMsControl[\s\S]*?leaderMs=\{group\.leaderMs\}/.test(surface), "the leader_ms control is as it was");
});

test("the glass writes none of them", () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(n)) files.push(p);
    }
  };
  walk(root);
  for (const f of files) {
    const c = code(readFileSync(f, "utf8"));
    // Lifted (member delay control) for set_member_delay, and (add member
    // group) for add_member_group: each is sent from one place only.
    // Lifted (release member group): remove_member_group joins them.
    const hookFile = f.endsWith(join("multiroom", "useMultiroomState.ts"));
    for (const verb of ["set_member_delay", "add_member_group", "remove_member_group"]) {
      const sends = (c.match(new RegExp("[\"'`]" + verb + "[\"'`]", "g")) ?? []).length;
      if (hookFile) assert.equal(sends, 1, verb + " is sent from one place");
      else assert.equal(sends, 0, f.slice(root.length + 1) + " does not send " + verb);
    }
  }
});

// ---- the heading says this device applies its own stored delay ------------
// The receiver adds this device's own device-kind delay to its offset; a
// group-kind entry with the same id adds nothing. The heading says exactly
// that, the old "playback does not apply them yet" is gone, the comment
// above GroupStructure says the view is read only and this device applies
// its own stored device delay, and the view still cannot write.

test("the member-delay heading is exactly the applied-on-this-device sentence", () => {
  const en = read("locales/en.ts");
  const m = en.match(/"multiroom\.memberDelays":\s*"([^"]*)"/);
  assert.ok(m !== null, "the heading key exists");
  assert.equal(m[1], "Member delays (this device applies its own stored delay)");
  assert.ok(!/playback does not apply them yet/.test(en), "the old sentence is gone");
  assert.equal(en.match(/"multiroom\.memberDelayRow":\s*"([^"]*)"/)?.[1], "{kind} {id}: {ms} ms", "the row template stays");
  const raw = read("features/multiroom/MultiroomSurface.tsx");
  const at = raw.indexOf("function GroupStructure(");
  const comment = raw.slice(raw.lastIndexOf("/**", at), at);
  // Lifted (member delay control): the comment names the one write.
  // Lifted (release member group): the comment names both writes.
  // Lifted (move member group): the comment also names Move.
  assert.ok(/the only writes/i.test(comment) && /set_member_delay/.test(comment) && /remove_member_group/.test(comment) && /\bmove_member_group/.test(comment) && /Move on each member group/.test(comment.replace(/\n\s*\*\s*/g, " ")), "the comment names the delay control, Release and Move as the only writes");
  // Lifted (parent delay): a group-kind delay is the parent delay for the
  // devices in that member group, not "not applied on this device".
  assert.ok(/a group-kind delay is the parent delay for the devices in that member group, and is not added as this device's own delay/.test(comment.replace(/\n\s*\*\s*/g, " ")), "the comment says a group-kind delay is the parent delay for that member group");
  assert.ok(/this device applies its own stored device delay/.test(comment), "the comment says this device applies its own stored device delay");
  assert.ok(!/playback does not apply/.test(comment), "the old comment is gone");
  const view = between(code(raw), "function GroupStructure(", "\n}\n");
  // Lifted (member delay control): the list holds no write of its own.
  assert.ok(!/onClick|onChange|onInput|onSubmit|<button|<input|<select|<textarea|dispatch|runGroupOp|set[A-Z]\w*\(/.test(view), "the list itself cannot write");
  assert.ok(/t\("multiroom\.memberDelays"\)/.test(view), "the heading is the one shown");
});

// ---- one control sets a listed member's delay ------------------------------
// Each listed delay has one number and Apply. Apply sends set_member_delay
// with group_id, member_kind (the listed device or group token), member_id
// and delay_ms, on the dispatch path set_group_leader_ms uses. A blank, a
// non-integer, or a value outside 0 through 2000 is not sent and is never
// clamped into a send. The leader control is unchanged.

test("the payload: the four fields, 0 through 2000, nothing else sent", () => {
  const pay = (dec as Record<string, unknown>)["memberDelayPayload"] as
    | ((g: string, k: string, m: string, draft: string) => Record<string, unknown> | null)
    | undefined;
  assert.ok(typeof pay === "function", "memberDelayPayload is exported");
  assert.deepEqual(pay("g1", "device", "d1", "0"), { group_id: "g1", member_kind: "device", member_id: "d1", delay_ms: 0 });
  assert.deepEqual(pay("g1", "group", "g2", "2000"), { group_id: "g1", member_kind: "group", member_id: "g2", delay_ms: 2000 });
  assert.deepEqual(pay("g1", "device", "d1", " 15 "), { group_id: "g1", member_kind: "device", member_id: "d1", delay_ms: 15 });
  assert.deepEqual(Object.keys(pay("g1", "device", "d1", "7") ?? {}), ["group_id", "member_kind", "member_id", "delay_ms"]);
  for (const bad of ["", " ", "2001", "-1", "1.5", "abc", "1e3", "0x10", "99999"]) {
    assert.equal(pay("g1", "device", "d1", bad), null, JSON.stringify(bad) + " is not sent");
  }
  assert.equal(pay("g1", "zone", "d1", "5"), null, "only the listed device or group token");
  assert.equal(pay("", "device", "d1", "5"), null);
  assert.equal(pay("g1", "device", "", "5"), null);
});

test("the hook sends set_member_delay only with the checked payload, on the group dispatch path", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "const setMemberDelay = useCallback(", "\n  );");
  assert.ok(/const payload = memberDelayPayload\(groupId, kind, memberId, draft\);/.test(fn));
  assert.ok(/if \(payload === null\) \{?\s*return \{ ok: false,/.test(fn), "an unchecked draft is not sent");
  assert.ok(/await runGroupOp\("set_member_delay", payload\)/.test(fn), "the same dispatch path as set_group_leader_ms");
  assert.ok(!/Math\.(min|max|round|floor|ceil)/.test(fn), "no clamping into a send");
  const leader = between(hook, "const setGroupLeaderMs = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("set_group_leader_ms", \{\s*group_id: groupId,\s*leader_ms: leaderMs,\s*step_up_token: "open-tier-stub"\s*\}\);/.test(leader), "the leader control's send is unchanged");
});

test("the control: one number and Apply per listed delay; Apply only for a checked draft; no clamping", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const ctl = between(surface, "function MemberDelayControl(", "\n}\n");
  assert.ok(/<input[\s\S]*?type="number"[\s\S]*?min=\{0\}[\s\S]*?max=\{MEMBER_DELAY_MAX_MS\}/.test(ctl), "one number, 0 through 2000");
  assert.ok((ctl.match(/<button/g) ?? []).length === 1 && /t\("multiroom\.memberDelayApply"\)/.test(ctl), "one Apply");
  assert.ok(/disabled=\{busy \|\| memberDelayPayload\(groupId, kind, memberId, draft\) === null\}/.test(ctl), "Apply is off for a blank, non-integer or out-of-range draft");
  assert.ok(/setMemberDelay\(groupId, kind, memberId, draft\)/.test(ctl), "Apply sends the draft for that member");
  assert.ok(!/Math\.(min|max|round|floor|ceil)/.test(ctl), "no clamping");
  assert.ok(!/runGroupOp|dispatch\(|add_member_group|remove_member_group/.test(ctl), "no other write");
  assert.ok(/<LeaderMsControl\s+groupId=\{group\.groupId\}\s+groupName=\{group\.displayName\}\s+leaderMs=\{group\.leaderMs\}\s+setGroupLeaderMs=\{setGroupLeaderMs\}\s*\/>/.test(surface), "the leader control mount is unchanged");
});

// ---- a delay row shows the loaded name -------------------------------------
// A device entry shows that device's displayName from the domain members the
// page already holds; a group entry shows that group's displayName from the
// groups the page already holds. An empty name, or a member that is not
// loaded, shows the id. The row is the kind, then that name or id, then the
// milliseconds; a 0 stays visible. The delay control is still handed the id,
// so set_member_delay still sends member_id as the id, never the name. No
// read is added: the names come from the same snapshot.

test("a delay entry's name comes from what is loaded; an unloaded member or an empty name keeps its id", () => {
  const key = (dec as Record<string, unknown>)["memberDelayKey"] as ((kind: string, id: string) => string) | undefined;
  const names = (dec as Record<string, unknown>)["memberDelayNames"] as
    | ((
        delays: ReadonlyArray<{ kind: string; memberId: string }>,
        devices: ReadonlyArray<{ deviceId: string; displayName: string }>,
        groups: ReadonlyArray<{ groupId: string; displayName: string }>
      ) => ReadonlyMap<string, string>)
    | undefined;
  assert.ok(typeof key === "function" && typeof names === "function", "memberDelayKey and memberDelayNames are exported");
  const devices = [
    { deviceId: "d-lounge", displayName: "Lounge" },
    { deviceId: "d-blank", displayName: "" },
    { deviceId: "g-kitchen", displayName: "Not the group" }
  ];
  const groups = [
    { groupId: "g-kitchen", displayName: "Kitchen" },
    { groupId: "d-lounge", displayName: "Not the device" },
    { groupId: "g-blank", displayName: "" }
  ];
  const delays = [
    { kind: "device", memberId: "d-lounge" },
    { kind: "group", memberId: "g-kitchen" },
    { kind: "device", memberId: "d-gone" },
    { kind: "group", memberId: "g-gone" },
    { kind: "device", memberId: "d-blank" },
    { kind: "group", memberId: "g-blank" },
    { kind: "zone", memberId: "d-lounge" }
  ];
  const m = names(delays, devices, groups);
  assert.equal(m.get(key("device", "d-lounge")), "Lounge", "a device entry shows that device's name");
  assert.equal(m.get(key("group", "g-kitchen")), "Kitchen", "a group entry shows that group's name");
  for (const [k, id] of [["device", "d-gone"], ["group", "g-gone"], ["device", "d-blank"], ["group", "g-blank"], ["zone", "d-lounge"]]) {
    assert.equal(m.has(key(k, id)), false, k + " " + id + " has no loaded name and keeps its id");
  }
  assert.equal(m.size, 2, "only the listed entries, each named from its own kind");
  assert.notEqual(key("device", "x"), key("group", "x"), "a device and a group with the same id stay apart");
});

test("the delay row is the kind, then the name or the id, then the milliseconds; the control is handed the id", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const summaries = between(hook, "function toGroupSummaries(", "\n}\n");
  assert.ok(
    /memberDelayNameByKey: memberDelayNames\(g\.memberDelays, snapshot\.domainMembers, snapshot\.groups\)/.test(summaries),
    "names from the domain members and groups already on the page"
  );
  assert.ok(!/dispatch\(|refreshAll\(|fetch\(/.test(summaries), "no new read");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  const row = between(view, "group.memberDelays.map((d, i) => (", "</li>");
  assert.ok(
    /t\("multiroom\.memberDelayRow",\s*\{\s*kind: d\.kind,\s*id: group\.memberDelayNameByKey\.get\(memberDelayKey\(d\.kind, d\.memberId\)\) \?\? d\.memberId,\s*ms: d\.delayMs\s*\}\)/.test(row),
    "the kind, then the name else the id, then the milliseconds as stored"
  );
  assert.ok(!/id: d\.memberId\s*[,}]/.test(row), "a known name is not shown as only the id");
  assert.ok(/memberId=\{d\.memberId\}/.test(row) && !/memberId=\{[^}]*(name|Name)/.test(row), "the delay control is handed the id, not the name");
  const fn = between(hook, "const setMemberDelay = useCallback(", "\n  );");
  assert.ok(/const payload = memberDelayPayload\(groupId, kind, memberId, draft\);/.test(fn), "set_member_delay sends the id it was handed");
  const pay = (dec as Record<string, unknown>)["memberDelayPayload"] as (g: string, k: string, m: string, draft: string) => Record<string, unknown> | null;
  assert.equal(pay("g1", "device", "d-lounge", "0")?.["member_id"], "d-lounge", "member_id is the id");
});

// ---- the delay field's label uses the same name ----------------------------
// The number field's accessible name is the label template with the same
// name or id the row shows: the loaded name, else the id. The control is
// still handed the id and sends that id; the label is never sent. The
// memberDelays comment says this device applies its own stored device
// delay and (lifted (parent delay)) a group-kind delay is the parent delay
// for the devices in that member group; it no longer says playback does
// not apply the delay.

test("the delay field's label is the same name or id the row shows; the control is handed the id and sends it", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  const row = between(view, "group.memberDelays.map((d, i) => (", "</li>");
  const shown = row.match(/\bid: (group\.memberDelayNameByKey\.get\(memberDelayKey\(d\.kind, d\.memberId\)\) \?\? d\.memberId),/)?.[1];
  assert.ok(shown !== undefined, "the row shows the name else the id");
  const mount = between(row, "<MemberDelayControl", "/>");
  assert.ok(mount.includes("label={" + shown + "}"), "the field is handed the same name or id the row shows");
  assert.ok(/memberId=\{d\.memberId\}/.test(mount) && !/memberId=\{[^}]*(name|Name|label)/.test(mount), "the control is handed the id, not the name");
  const ctl = between(surface, "function MemberDelayControl(", "\n}\n");
  assert.ok(/\blabel: string;/.test(ctl), "the control takes the label");
  assert.ok(/aria-label=\{t\("multiroom\.memberDelayInput", \{ kind, id: label \}\)\}/.test(ctl), "the field's accessible name uses the label");
  assert.ok(!/memberDelayInput",\s*\{[^}]*\bid: memberId\b/.test(ctl), "the field is not named by only the id when a name is loaded");
  assert.ok(/setMemberDelay\(groupId, kind, memberId, draft\)/.test(ctl), "Apply sends the id");
  assert.ok(/memberDelayPayload\(groupId, kind, memberId, draft\)/.test(ctl), "Apply is checked on the id");
  assert.ok(!/setMemberDelay\([^)]*label|memberDelayPayload\([^)]*label/.test(ctl), "the label is never sent");
  const en = read("locales/en.ts");
  assert.equal(en.match(/"multiroom\.memberDelayInput":\s*"([^"]*)"/)?.[1], "Delay for {kind} {id}, 0 to 2000 ms", "the label template stays");
});

test("the memberDelays comment says this device applies its own stored device delay", () => {
  const raw = read("features/multiroom/useMultiroomState.ts");
  const iface = between(raw, "export interface GroupSummary {", "\n}\n");
  const at = iface.indexOf("memberDelays: ReadonlyArray<MemberDelayEntry>;");
  assert.ok(at > 0, "the summary carries memberDelays");
  const comment = iface.slice(iface.lastIndexOf("/**", at), at).replace(/\n\s*\*\s*/g, " ").replace(/\s+/g, " ");
  assert.ok(/this device applies its own stored device delay/.test(comment), "this device applies its own stored device delay");
  // Lifted (parent delay): was "a group-kind delay is not applied on this device".
  assert.ok(/a group-kind delay is the parent delay for the devices in that member group/.test(comment), "a group-kind delay is the parent delay for that member group");
  assert.ok(!/not applied by playback|playback does not apply|nothing applies/i.test(comment), "the comment no longer says playback does not apply the delay");
});

// ---- the MemberDelayEntry comment says this device applies its own delay ---
// The decoder's type comment no longer says nothing applies a stored delay:
// on playback, this device applies its own stored device delay, and
// (lifted (parent delay)) a group-kind delay is the parent delay for the
// devices in that member group. The type is unchanged.

test("the MemberDelayEntry comment says this device applies its own stored device delay; the type is unchanged", () => {
  const raw = read("features/multiroom/decoders.ts");
  assert.ok(!/nothing applies/i.test(raw), "no nothing-applies sentence is left in the decoders");
  const at = raw.indexOf("export interface MemberDelayEntry {");
  assert.ok(at > 0, "the type is there");
  const comment = raw.slice(raw.lastIndexOf("/**", at), at).replace(/\n\s*\*\s*/g, " ").replace(/\s+/g, " ");
  assert.ok(/this device applies its own stored device delay/.test(comment), "this device applies its own stored device delay");
  // Lifted (parent delay): was "a group-kind delay is not applied on this device".
  assert.ok(/a group-kind delay is the parent delay for the devices in that member group/.test(comment), "a group-kind delay is the parent delay for that member group");
  assert.equal(between(raw, "export interface MemberDelayEntry {", "}"), "export interface MemberDelayEntry {\n  kind: string;\n  memberId: string;\n  delayMs: number;\n", "the type is unchanged");
});

// ---- a group-kind delay is the parent delay for that member group ----------
// The receiver adds this device's own device-kind delay, and the one
// group-kind entry, on another group, whose id is this device's group, as
// the parent delay. So each of the three delay comments says: this device
// applies its own stored device delay; a group-kind delay is the parent
// delay for the devices in that member group, and is not added as this
// device's own delay. None says a group-kind delay is not applied on this
// device. The heading stays.

test("the three delay comments say a group-kind delay is the parent delay for the devices in that member group", () => {
  const comments: Array<[string, string]> = [
    ["features/multiroom/MultiroomSurface.tsx", "function GroupStructure("],
    ["features/multiroom/useMultiroomState.ts", "  memberDelays: ReadonlyArray<MemberDelayEntry>;"],
    ["features/multiroom/decoders.ts", "export interface MemberDelayEntry {"]
  ];
  for (const [file, anchor] of comments) {
    const raw = read(file);
    const at = raw.indexOf(anchor);
    assert.ok(at > 0, file + ": " + anchor.trim());
    const comment = raw.slice(raw.lastIndexOf("/**", at), at).replace(/\n\s*\*\s*/g, " ").replace(/\s+/g, " ");
    assert.ok(!/not applied on this device/.test(comment), file + ": the comment no longer says a group-kind delay is not applied on this device");
    assert.ok(/a group-kind delay is the parent delay for the devices in that member group/.test(comment), file + ": a group-kind delay is the parent delay for the devices in that member group");
    assert.ok(/is not added as this device's own delay/.test(comment), file + ": and is not added as this device's own delay");
    assert.ok(/this device applies its own stored device delay/.test(comment), file + ": this device applies its own stored device delay");
  }
  const en = read("locales/en.ts");
  assert.equal(en.match(/"multiroom\.memberDelays":\s*"([^"]*)"/)?.[1], "Member delays (this device applies its own stored delay)", "the heading stays");
});

// ---- a group-kind delay row says it is the stored delay -------------------
// A group-kind delay row is the set_member_delay control for the number the
// member line shows as "Stored {ms} ms.". On that row only, a line of its
// own says "This is the delay stored for that member group.", visible
// before Apply and not the error line. A device-kind row does not show it.
// It never says this device applies that delay as its own. The row
// template, the heading, the field label and the send stay.

const enKey = (key: string): string | null => {
  const m = read("locales/en.ts").match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  return m === null ? null : m[1];
};

test("a group-kind delay row says it is the delay stored for that member group; a device-kind row does not", () => {
  const sentence = enKey("multiroom.groupDelayIsStored");
  assert.equal(sentence, "This is the delay stored for that member group.");
  assert.ok(!/this device|appl|its own|own delay/i.test(sentence ?? "this device applies"), "it never says this device applies that delay as its own");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const ctl = between(surface, "function MemberDelayControl(", "\n}\n");
  assert.ok(
    /^\s*\{kind === "group" \? <span className="feature-hint">\{t\("multiroom\.groupDelayIsStored"\)\}<\/span> : null\}$/m.test(ctl),
    "its own line, on a group-kind row only, shown before any Apply"
  );
  assert.equal((ctl.match(/multiroom\.groupDelayIsStored/g) ?? []).length, 1, "once");
  const note = ctl.indexOf('t("multiroom.groupDelayIsStored")');
  const err = ctl.indexOf("{error !== null ?");
  assert.ok(note > 0 && err > note, "before the error line, not inside it");
  assert.ok(/\{error !== null \? <span className="multiroom-create-group-error">\{error\}<\/span> : null\}/.test(ctl), "the error line is as it was");
  assert.ok(!/setError\([^)]*groupDelayIsStored/.test(ctl), "it is not set as an error");
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(!/groupDelayIsStored/.test(view), "the row shows it through the control, once");
  assert.ok(/<MemberDelayControl[\s\S]*?kind=\{d\.kind\}/.test(view), "the control is handed the row's kind");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(!/groupDelayIsStored/.test(hook), "the hook does not return it as a refusal");
  assert.equal(enKey("multiroom.memberDelayRow"), "{kind} {id}: {ms} ms", "the row template stays");
  assert.equal(enKey("multiroom.memberDelays"), "Member delays (this device applies its own stored delay)", "the heading stays");
  assert.equal(enKey("multiroom.memberDelayInput"), "Delay for {kind} {id}, 0 to 2000 ms", "the field label stays");
  const fn = between(hook, "const setMemberDelay = useCallback(", "\n  );");
  assert.ok(/const payload = memberDelayPayload\(groupId, kind, memberId, draft\);/.test(fn) && /await runGroupOp\("set_member_delay", payload\)/.test(fn), "Apply still sends set_member_delay for that id");
  assert.ok(/setMemberDelay\(groupId, kind, memberId, draft\)/.test(ctl) && /disabled=\{busy \|\| memberDelayPayload\(groupId, kind, memberId, draft\) === null\}/.test(ctl), "a whole number from 0 through 2000, as before");
  assert.equal(enKey("multiroom.memberGroupStoredDelay"), "Stored {ms} ms.", "the stored-delay line stays");
  assert.equal(enKey("multiroom.parentDelay"), "Delayed {ms} ms.", "the parent delay line stays");
  assert.equal(enKey("multiroom.addMemberGroupReadsZero"), "Adding a group reads 0.", "the Add sentence stays");
  assert.equal(enKey("multiroom.allOtherGroupsAlreadyMembers"), "Every other group is already in this group.", "the Add hint stays");
});
