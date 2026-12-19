// Contract: a listed member group can be released.
//
// Each member group the group view lists has one Release. Release sends
// remove_member_group { group_id, member_group_id } - the listed group -
// through the group dispatch add_member_group uses, from one hook only.
// The member group is released from this group, not deleted: Release never
// sends delete_group. A refusal is shown. A device remove stays
// remove_group_member { group_id, device_id }. The Add member button, both
// add sends, the delay control and the leader control are as accepted.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-release-member-group.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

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

const en = (key: string): string | null => {
  const m = read("locales/en.ts").match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  return m === null ? null : m[1];
};

test("the hook: Release sends remove_member_group with group_id and member_group_id; never delete_group; the device remove is unchanged", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const rel = between(hook, "const releaseMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("remove_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(rel), "the verb and its two fields, on the group dispatch");
  assert.ok(!/delete_group|remove_group_member|device_id/.test(rel), "a release is not a delete and not a device remove");
  const dev = between(hook, "const removeGroupMember = useCallback(", "\n  );");
  assert.ok(/transport\.dispatch\("remove_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(dev), "the device remove is unchanged");
  assert.ok(/releaseMemberGroup: \(groupId: string, memberGroupId: string\) => Promise<GroupActionResult>;/.test(hook));
});

test("the view: one Release per listed member group; it releases that group; a refusal is shown", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/group\.memberGroupIds\.map\(\(id\) => \([\s\S]*?<MemberGroupRelease[\s\S]*?groupId=\{group\.groupId\}[\s\S]*?memberGroupId=\{id\}[\s\S]*?releaseMemberGroup=\{releaseMemberGroup\}/.test(view), "each listed member group gets one Release");
  const ctl = between(surface, "function MemberGroupRelease(", "\n}\n");
  assert.equal((ctl.match(/<button/g) ?? []).length, 1, "one button");
  assert.ok(/t\("multiroom\.releaseMemberGroup"\)/.test(ctl));
  assert.ok(/await releaseMemberGroup\(groupId, memberGroupId\)/.test(ctl), "it releases the listed group from this group");
  assert.ok(/if \(!r\.ok\) setError\(r\.message\);/.test(ctl) && /\{error !== null \?/.test(ctl), "a refusal is shown");
  assert.ok(!/delete_group|deleteGroup|runGroupOp|dispatch\(/.test(ctl), "no delete and no other write");
  assert.equal(en("multiroom.releaseMemberGroup"), "Release");
  assert.ok(!/delete|dissolve/i.test(en("multiroom.releaseMemberGroup") ?? "delete"), "it does not say Delete or Dissolve");
  assert.ok(/releaseMemberGroup=\{releaseMemberGroup\}/.test(between(surface, "<GroupDetailView", "/>")), "the view is handed the release");
});

test("the Add button, both adds, the delay control and the leader control are as accepted", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  assert.ok(/disabled=\{addingMember \|\| \(soloDevices\.length === 0 && addableGroups\.length === 0\) \|\| opBusy !== null\}/.test(surface));
  assert.ok(/<span>\{t\("multiroom\.addMember"\)\}<\/span>/.test(surface));
  assert.ok(/onAdd=\{async \(deviceId\) => addGroupMember\(group\.groupId, deviceId\)\}/.test(surface));
  assert.ok(/onAddGroup=\{async \(memberGroupId\) => addMemberGroup\(group\.groupId, memberGroupId\)\}/.test(surface));
  assert.ok(/<LeaderMsControl\s+groupId=\{group\.groupId\}\s+groupName=\{group\.displayName\}\s+leaderMs=\{group\.leaderMs\}\s+setGroupLeaderMs=\{setGroupLeaderMs\}\s*\/>/.test(surface));
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(/await runGroupOp\("set_member_delay", payload\)/.test(hook));
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(hook));
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(hook));
});

// ---- a listed member group shows its name ---------------------------------
// The member-group row shows that group's displayName from the groups the
// page already holds; a group with no loaded name shows its id. Release
// still sends remove_member_group with the group's id, never its name. No
// new read is added.

import * as dec from "../../src/features/multiroom/decoders.ts";

test("names come from the groups already loaded; an unknown group keeps its id", () => {
  const names = (dec as Record<string, unknown>)["memberGroupNames"] as
    | ((ids: ReadonlyArray<string>, groups: ReadonlyArray<{ groupId: string; displayName: string }>) => ReadonlyMap<string, string>)
    | undefined;
  assert.ok(typeof names === "function", "memberGroupNames is exported");
  const groups = [
    { groupId: "g-main", displayName: "Main" },
    { groupId: "g-kitchen", displayName: "Kitchen" }
  ];
  const m = names(["g-kitchen", "g-gone"], groups);
  assert.equal(m.get("g-kitchen"), "Kitchen", "a known group shows its name");
  assert.equal(m.has("g-gone"), false, "a group with no loaded name is left to show its id");
  assert.equal(m.has("g-main"), false, "only the listed member groups");
});

test("the row shows the name; Release sends the id", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const summaries = between(hook, "function toGroupSummaries(", "\n}\n");
  assert.ok(/memberGroupNameById: memberGroupNames\(g\.memberGroupIds, snapshot\.groups\)/.test(summaries), "names from the groups already on the page; no new read");
  assert.ok(!/dispatch\(|refreshAll\(/.test(summaries));
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  const row = between(view, "group.memberGroupIds.map((id) => (", "</li>");
  assert.ok(/\{group\.memberGroupNameById\.get\(id\) \?\? id\}/.test(row), "the name, else the id");
  assert.ok(!/^\s*\{id\}\s*$/m.test(row), "a known name is not shown as only the id");
  assert.ok(/memberGroupId=\{id\}/.test(row) && !/memberGroupId=\{[^}]*(name|Name)/.test(row), "Release is handed the id, not the name");
  const rel = between(hook, "const releaseMemberGroup = useCallback(", "\n  );");
  assert.ok(/member_group_id: memberGroupId/.test(rel), "Release sends the id it was handed");
});

// ---- Release says the stored delay is dropped -----------------------------
// remove_member_group ends the membership and drops the group-kind delay
// this group stores for that member; the member group itself stays, and a
// device-kind delay that shares the id stays. The Release control says the
// first, in its own line, visible before a release and not only after a
// refusal; it is not the error line, it never says the group is deleted,
// and it never says a device-kind delay is dropped. The button word, the
// send and the Release mount stay.

test("Release says the delay stored for this group is dropped, before a release and not as an error; nothing else moves", () => {
  const sentence = en("multiroom.releaseMemberGroupDropsDelay");
  assert.equal(sentence, "Release drops the delay stored for this group.");
  assert.ok(!/delet|dissolv|destroy|erase|gone/i.test(sentence ?? "deleted"), "it never says the group is deleted");
  assert.ok(!/device/i.test(sentence ?? "device"), "it never says a device-kind delay is dropped");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const ctl = between(surface, "function MemberGroupRelease(", "\n}\n");
  assert.ok(/^\s*<span className="feature-hint">\{t\("multiroom\.releaseMemberGroupDropsDelay"\)\}<\/span>$/m.test(ctl), "its own line, a bare child of the control, shown before any release");
  assert.equal((ctl.match(/multiroom\.releaseMemberGroupDropsDelay/g) ?? []).length, 1, "once");
  const note = ctl.indexOf('t("multiroom.releaseMemberGroupDropsDelay")');
  const err = ctl.indexOf("{error !== null ?");
  assert.ok(note > 0 && err > note, "before the error line, not inside it");
  assert.ok(/\{error !== null \? <span className="multiroom-create-group-error">\{error\}<\/span> : null\}/.test(ctl), "the error line is as it was");
  assert.ok(!/setError\([^)]*releaseMemberGroupDropsDelay/.test(ctl), "it is not set as an error");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(!/releaseMemberGroupDropsDelay/.test(hook), "the hook does not return it as a refusal");
  assert.equal(en("multiroom.releaseMemberGroup"), "Release", "the button word stays");
  assert.ok(/<button type="button" disabled=\{busy\} onClick=\{\(\) => void release\(\)\}>\s*\{t\("multiroom\.releaseMemberGroup"\)\}\s*<\/button>/.test(ctl), "the button is as it was");
  const rel = between(hook, "const releaseMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("remove_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(rel), "the send is unchanged");
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/<MemberGroupRelease\s+groupId=\{group\.groupId\}\s+memberGroupId=\{id\}\s+releaseMemberGroup=\{releaseMemberGroup\}\s*\/>/.test(view), "the Release mount is unchanged");
  const move = between(surface, "function MemberGroupMove(", "\n}\n");
  assert.ok(/\{storedDelayMs !== null \? <span className="feature-hint">\{t\("multiroom\.memberGroupStoredDelay", \{ ms: storedDelayMs \}\)\}<\/span> : null\}/.test(move), "the stored-delay line stays");
  assert.equal(en("multiroom.moveMemberGroupDropsDelay"), "Moving drops the delay stored for this group. The destination reads 0.", "the Move sentence stays");
  assert.equal(en("multiroom.parentGroup"), "This group is in {name}.", "the parent line stays");
  assert.equal(en("multiroom.parentDelay"), "Delayed {ms} ms.", "the parent delay line stays");
});
