// Contract: Add member can admit one existing group.
//
// The Add member dialog lists the solo devices, as before, and the other
// groups. A device choice still sends add_group_member { group_id,
// device_id }. A group choice sends add_member_group { group_id,
// member_group_id } through the same group dispatch, from one hook only.
// This group is never offered as a member of itself; no other group is
// hidden, so a group the steward refuses for parent or depth is offered
// and the refusal is shown. The dialog never sends remove_member_group (that
// is Release, in the group view), and the delay control and the leader
// control are as accepted.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-add-member-group.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("the offered groups: every other group; never this group itself", () => {
  const pick = (dec as Record<string, unknown>)["memberGroupCandidates"] as
    | ((groups: ReadonlyArray<{ groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> }>, thisGroupId: string) => Array<{ groupId: string; displayName: string }>)
    | undefined;
  assert.ok(typeof pick === "function", "memberGroupCandidates is exported");
  const groups = [
    { groupId: "g-main", displayName: "Main", memberGroupIds: ["g-kitchen"] },
    { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: [] },
    { groupId: "g-parent", displayName: "Has a child", memberGroupIds: ["g-x"] },
    { groupId: "g-x", displayName: "Already a child", memberGroupIds: [] }
  ];
  const offered = pick(groups, "g-main").map((g) => g.groupId);
  assert.ok(!offered.includes("g-main"), "this group is not its own member");
  assert.deepEqual(offered, ["g-kitchen", "g-parent", "g-x"], "a group the steward may refuse is still offered");
  assert.deepEqual(pick([], "g-main"), []);
  assert.deepEqual(pick([groups[0]], "g-main"), []);
});

test("the hook: a group choice sends add_member_group with group_id and member_group_id; the device add is unchanged", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const grp = between(hook, "const addMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(grp), "the group verb and its two fields, on the group dispatch");
  assert.ok(!/add_group_member|device_id/.test(grp), "a group choice never sends add_group_member");
  const dev = between(hook, "const addGroupMember = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(dev), "the device add is unchanged");
  assert.ok(!/add_member_group|member_group_id/.test(dev));
  assert.ok(/addMemberGroup: \(groupId: string, memberGroupId: string\) => Promise<GroupActionResult>;/.test(hook));
});

test("the dialog: devices as before, the other groups below; each choice to its own verb; a refusal is shown", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const form = between(surface, "function AddMemberForm(", "\ninterface SuccessorPickerProps");
  assert.ok(/soloDevices\.map\(/.test(form) && /onClick=\{\(\) => void add\(env\.id\)\}/.test(form), "devices as before");
  assert.ok(/otherGroups\.map\(/.test(form) && /onClick=\{\(\) => void addGroup\(g\.groupId\)\}/.test(form), "each other group is offered");
  const addGroup = between(form, "const addGroup = async", "\n  };");
  assert.ok(/await onAddGroup\(memberGroupId\)/.test(addGroup) && !/onAdd\(/.test(addGroup), "a group choice goes to the group verb only");
  assert.ok(/if \(!r\.ok\) \{\s*setError\(r\.message\);/.test(addGroup), "the refusal is shown");
  const mount = between(surface, "<AddMemberForm", "/>");
  assert.ok(/onAdd=\{async \(deviceId\) => addGroupMember\(group\.groupId, deviceId\)\}/.test(mount), "the device choice wiring is unchanged");
  // Lifted (already a member): the dialog list also drops an already-member,
  // after memberGroupCandidates.
  // Lifted (already members): one candidate list, then the filter on it; the
  // form is also handed the candidate count.
  assert.ok(/otherGroups=\{addableGroups\}/.test(mount) && /const groupCandidates = memberGroupCandidates\(allGroups, group\.groupId\);\s*const addableGroups = addableMemberGroups\(groupCandidates, group\.memberGroupIds\);/.test(surface), "the other groups, this one excluded");
  assert.ok(/onAddGroup=\{async \(memberGroupId\) => addMemberGroup\(group\.groupId, memberGroupId\)\}/.test(mount), "the group choice wiring");
  assert.ok(!/remove_member_group|removeMemberGroup/.test(surface), "remove_member_group stays unsent");
});

test("the delay control and the leader control are as accepted", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  // Lifted (release member group): the mount also carries the release.
  // Lifted (move member group): the mount also carries the loaded groups and the move.
  assert.ok(/<GroupStructure\s+group=\{group\}\s+setMemberDelay=\{setMemberDelay\}\s+releaseMemberGroup=\{releaseMemberGroup\}\s+allGroups=\{allGroups\}\s+moveMemberGroup=\{moveMemberGroup\}\s*\/>/.test(surface));
  assert.ok(/<LeaderMsControl\s+groupId=\{group\.groupId\}\s+groupName=\{group\.displayName\}\s+leaderMs=\{group\.leaderMs\}\s+setGroupLeaderMs=\{setGroupLeaderMs\}\s*\/>/.test(surface));
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(/await runGroupOp\("set_member_delay", payload\)/.test(hook));
});

// ---- the Add member button opens for a group, and a refused group says so --
// The head button opens the dialog when there is a solo device or another
// group, and is disabled only when both lists are empty. Its label is
// "Add member", not "Add device". A group_member_refused result reads
// "That group was not admitted." - never the generic "Action failed" - and
// that sentence names no verb token.

const en = (key: string): string | null => {
  const m = read("locales/en.ts").match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  return m === null ? null : m[1];
};

test("the Add member button: open with a solo device or another group; disabled only when both are empty; labelled Add member", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupDetailView(", "\ninterface JoinGroupFormProps");
  // Lifted (already a member): the dialog list also drops an already-member,
  // after memberGroupCandidates.
  // Lifted (already members): one candidate list, then the filter on it; the
  // form is also handed the candidate count.
  assert.ok(/const groupCandidates = memberGroupCandidates\(allGroups, group\.groupId\);\s*const addableGroups = addableMemberGroups\(groupCandidates, group\.memberGroupIds\);/.test(view), "the other groups, computed once");
  const btn = between(view, 'className="multiroom-create-group-button"\n            onClick={() => setAddingMember(true)}', "</button>");
  assert.ok(/disabled=\{addingMember \|\| \(soloDevices\.length === 0 && addableGroups\.length === 0\) \|\| opBusy !== null\}/.test(btn), "disabled only when both lists are empty");
  assert.ok(!/disabled=\{addingMember \|\| soloDevices\.length === 0 \|\|/.test(btn), "not disabled just because no solo device is left");
  assert.ok(/<span>\{t\("multiroom\.addMember"\)\}<\/span>/.test(btn), "the visible label");
  assert.ok(!/multiroom\.addDevice/.test(btn), "not the device-only label");
  assert.equal(en("multiroom.addMember"), "Add member");
  assert.ok(!/device/i.test(en("multiroom.addMember") ?? "device"), "the label does not say it only adds a device");
  const mount = between(surface, "<AddMemberForm", "/>");
  assert.ok(/otherGroups=\{addableGroups\}/.test(mount), "the dialog gets the same other groups");
});

test("a refused group reads 'That group was not admitted.', never 'Action failed'", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "function humaniseGroupError(", "\nfunction labelForOp(");
  const at = fn.indexOf('subclass === "group_member_refused"');
  assert.ok(at >= 0, "group_member_refused has its own sentence");
  assert.ok(/if \(subclass === "group_member_refused"\) \{\s*return t\("multiroom\.err\.groupNotAdmitted"\);\s*\}/.test(fn));
  assert.ok(at < fn.indexOf('t("multiroom.err.opFailed"'), "it is answered before the generic fallback");
  assert.ok(at < fn.indexOf("tag.includes("), "and before any message-text guess");
  assert.equal(en("multiroom.err.groupNotAdmitted"), "That group was not admitted.");
  assert.ok(!/add_member_group|member_group_id/.test(en("multiroom.err.groupNotAdmitted") ?? ""), "no verb token in the sentence");
});

// ---- Add says an added group reads 0 ---------------------------------------
// add_member_group writes the membership and no delay; a member with no
// stored delay reads 0. The groups section of the Add member dialog says
// so, in its own line under the groups label and before the group list,
// visible before an add; it is not the error line, it is not on the
// solo-device list, and it never says a delay is copied. Both sends stay.

test("Add says an added group reads 0, in the groups section before any add, not as an error; both sends stay", () => {
  const sentence = en("multiroom.addMemberGroupReadsZero");
  assert.equal(sentence, "Adding a group reads 0.");
  assert.ok(!/cop(y|ied|ies)|carr|kept|keeps|inherit|moves with|brings/i.test(sentence ?? "copied"), "it never says a delay is copied");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const form = between(surface, "function AddMemberForm(", "\ninterface SuccessorPickerProps");
  assert.ok(/^\s*<p className="feature-hint">\{t\("multiroom\.addMemberGroupReadsZero"\)\}<\/p>$/m.test(form), "its own line, a bare child of the dialog, shown before any add");
  assert.equal((form.match(/multiroom\.addMemberGroupReadsZero/g) ?? []).length, 1, "once");
  const line = form.indexOf('t("multiroom.addMemberGroupReadsZero")');
  const label = form.indexOf('t("multiroom.groupsInDomain")');
  const list = form.indexOf("{otherGroups.length === 0 ?");
  const soloEnd = form.indexOf('t("multiroom.groupsInDomain")');
  assert.ok(label > 0 && line > label && list > line, "under the groups label, before the group list");
  assert.ok(line > form.indexOf("soloDevices.map(") && line > soloEnd, "not on the solo-device list");
  assert.ok(!between(form, "soloDevices.map(", "</ul>").includes("addMemberGroupReadsZero"), "not inside the solo-device list");
  const err = form.indexOf("{error !== null ?");
  assert.ok(err > line, "before the error line, not inside it");
  assert.ok(/\{error !== null \? <p className="multiroom-create-group-error">\{error\}<\/p> : null\}/.test(form), "the error line is as it was");
  assert.ok(!/setError\([^)]*addMemberGroupReadsZero/.test(form), "it is not set as an error");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(!/addMemberGroupReadsZero/.test(hook), "the hook does not return it as a refusal");
  const grp = between(hook, "const addMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(grp), "the group add is unchanged");
  const dev = between(hook, "const addGroupMember = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(dev), "the device add is unchanged");
  assert.equal(en("multiroom.releaseMemberGroupDropsDelay"), "Release drops the delay stored for this group.", "the Release sentence stays");
  assert.equal(en("multiroom.moveMemberGroupDropsDelay"), "Moving drops the delay stored for this group. The destination reads 0.", "the Move sentence stays");
  assert.equal(en("multiroom.memberGroupStoredDelay"), "Stored {ms} ms.", "the stored-delay line stays");
  assert.equal(en("multiroom.parentGroup"), "This group is in {name}.", "the parent line stays");
  assert.equal(en("multiroom.parentDelay"), "Delayed {ms} ms.", "the parent delay line stays");
});

// ---- Add does not offer a group that is already a member -------------------
// An add of a group that is already a member takes the already-present
// path: nothing is appended and its stored delay stays, so "Adding a group
// reads 0." would be false for it. The dialog's list drops a group whose id
// is already in this group's member groups. memberGroupCandidates stays
// every group except this one - a second parent and a third level stay in
// its result - and the filter sits after it, on the dialog's list. An
// already-member stays on the member list with its stored delay, Release
// and Move. The sentence and both sends stay.

type AG = { groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> };
const agGroups: AG[] = [
  { groupId: "g-main", displayName: "Main", memberGroupIds: ["g-kitchen"] },
  { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: [] },
  { groupId: "g-upstairs", displayName: "Upstairs", memberGroupIds: [] },
  { groupId: "g-parent", displayName: "Has a child", memberGroupIds: ["g-x"] },
  { groupId: "g-x", displayName: "Already a child", memberGroupIds: [] }
];

test("the dialog's list: every candidate that is not already a member; the candidates themselves stay unfiltered", () => {
  const pick = (dec as Record<string, unknown>)["memberGroupCandidates"] as (groups: ReadonlyArray<AG>, thisGroupId: string) => AG[];
  const addable = (dec as Record<string, unknown>)["addableMemberGroups"] as
    | ((candidates: ReadonlyArray<AG>, memberGroupIds: ReadonlyArray<string>) => AG[])
    | undefined;
  assert.ok(typeof addable === "function", "addableMemberGroups is exported");
  const candidates = pick(agGroups, "g-main");
  assert.deepEqual(candidates.map((g) => g.groupId), ["g-kitchen", "g-upstairs", "g-parent", "g-x"], "the candidates keep the member, the third level and the second parent");
  const offered = addable(candidates, ["g-kitchen"]).map((g) => g.groupId);
  assert.ok(!offered.includes("g-kitchen"), "an already-member is not offered");
  assert.ok(!offered.includes("g-main"), "this group is not offered");
  assert.deepEqual(offered, ["g-upstairs", "g-parent", "g-x"], "a non-member is offered, including a third level and a second parent");
  assert.deepEqual(addable(candidates, []).map((g) => g.groupId), ["g-kitchen", "g-upstairs", "g-parent", "g-x"], "no members: every candidate");
  assert.deepEqual(addable(candidates, ["g-kitchen", "g-upstairs", "g-parent", "g-x"]), [], "all members: none");
  assert.deepEqual(addable([], ["g-kitchen"]), []);
});

test("the dialog renders the filtered list; the helper, the member list, the sentence and both sends stay", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupDetailView(", "\ninterface JoinGroupFormProps");
  // Lifted (already members): one candidate list, then the filter on it; the
  // form is also handed the candidate count.
  assert.ok(
    /const groupCandidates = memberGroupCandidates\(allGroups, group\.groupId\);\s*const addableGroups = addableMemberGroups\(groupCandidates, group\.memberGroupIds\);/.test(view),
    "the filter sits after memberGroupCandidates, on the dialog's list"
  );
  assert.ok(/otherGroups=\{addableGroups\}/.test(between(surface, "<AddMemberForm", "/>")), "the dialog renders that list");
  const decoders = code(read("features/multiroom/decoders.ts"));
  assert.equal(
    between(decoders, "export function memberGroupCandidates<", "\n}\n").replace(/\s+/g, " "),
    "export function memberGroupCandidates<G extends { groupId: string }>( groups: ReadonlyArray<G>, thisGroupId: string ): G[] { return groups.filter((g) => g.groupId !== thisGroupId);",
    "memberGroupCandidates stays every group except this one"
  );
  const fn = between(decoders, "export function addableMemberGroups<", "\n}\n");
  assert.ok(!/dispatch|fetch|transport|await/.test(fn), "the filter is computed, not read");
  const structure = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/group\.memberGroupIds\.map\(\(id\) => \(/.test(structure) && !/memberGroupIds\.filter/.test(structure), "an already-member stays on the member list");
  const row = between(structure, "group.memberGroupIds.map((id) => (", "</li>");
  assert.ok(/<MemberGroupRelease/.test(row) && /<MemberGroupMove/.test(row) && /storedDelayMs=\{memberGroupStoredDelayMs\(group\.memberDelays, id\)\}/.test(row), "with its stored delay, Release and Move");
  assert.equal(en("multiroom.addMemberGroupReadsZero"), "Adding a group reads 0.", "the sentence stays");
  const form = between(surface, "function AddMemberForm(", "\ninterface SuccessorPickerProps");
  assert.ok(/^\s*<p className="feature-hint">\{t\("multiroom\.addMemberGroupReadsZero"\)\}<\/p>$/m.test(form), "the sentence line stays");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(between(hook, "const addMemberGroup = useCallback(", "\n  );")), "the group add stays");
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(between(hook, "const addGroupMember = useCallback(", "\n  );")), "the device add stays");
  assert.ok(/soloDevices\.map\(/.test(form) && /onClick=\{\(\) => void add\(env\.id\)\}/.test(form), "the device list stays");
});

// ---- the empty groups hint tells the two empties apart ---------------------
// With no other group at all, the groups section still says "No other
// groups.". With other groups that are all already members, the offered
// list is empty too, but the section says "Every other group is already in
// this group." The form is handed the candidate count to tell them apart:
// one candidate list, then addableMemberGroups. "Adding a group reads 0."
// stays above either hint. The offered list, the Add member disabled
// expression and both sends stay.

test("the empty hint: no candidates says 'No other groups.'; candidates all already members says the new sentence", () => {
  const hint = (dec as Record<string, unknown>)["emptyMemberGroupsHint"] as ((candidateCount: number) => string) | undefined;
  assert.ok(typeof hint === "function", "emptyMemberGroupsHint is exported");
  assert.equal(hint(0), "multiroom.noOtherGroups", "a true empty");
  assert.equal(hint(1), "multiroom.allOtherGroupsAlreadyMembers", "one other group, already a member");
  assert.equal(hint(3), "multiroom.allOtherGroupsAlreadyMembers", "every other group already a member");
  const pick = (dec as Record<string, unknown>)["memberGroupCandidates"] as (groups: ReadonlyArray<AG>, thisGroupId: string) => AG[];
  const addable = (dec as Record<string, unknown>)["addableMemberGroups"] as (c: ReadonlyArray<AG>, ids: ReadonlyArray<string>) => AG[];
  const all = pick(agGroups, "g-main");
  assert.deepEqual(addable(all, all.map((g) => g.groupId)), [], "every other group already a member: nothing offered");
  assert.equal(hint(all.length), "multiroom.allOtherGroupsAlreadyMembers", "and the hint says so, not 'No other groups.'");
  const alone = pick([agGroups[0]], "g-main");
  assert.equal(hint(alone.length), "multiroom.noOtherGroups", "only this group: 'No other groups.'");
  assert.equal(en("multiroom.noOtherGroups"), "No other groups.");
  assert.equal(en("multiroom.allOtherGroupsAlreadyMembers"), "Every other group is already in this group.");
});

test("the form is handed the candidate count; one candidate list, then the filter; the hint sits under the reads-0 sentence", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupDetailView(", "\ninterface JoinGroupFormProps");
  assert.ok(/const groupCandidates = memberGroupCandidates\(allGroups, group\.groupId\);/.test(view), "one candidate list");
  assert.ok(/const addableGroups = addableMemberGroups\(groupCandidates, group\.memberGroupIds\);/.test(view), "then the filter, on that list");
  assert.equal((view.match(/memberGroupCandidates\(/g) ?? []).length, 1, "the candidates are computed once");
  const mount = between(surface, "<AddMemberForm", "/>");
  assert.ok(/otherGroups=\{addableGroups\}/.test(mount) && /candidateCount=\{groupCandidates\.length\}/.test(mount), "the offered list and the candidate count");
  assert.ok(/\bcandidateCount: number;/.test(between(surface, "interface AddMemberFormProps {", "\n}\n")), "the form takes the count");
  const form = between(surface, "function AddMemberForm(", "\ninterface SuccessorPickerProps");
  assert.ok(
    /\{otherGroups\.length === 0 \? \(\s*<p className="feature-hint">\{t\(emptyMemberGroupsHint\(candidateCount\)\)\}<\/p>\s*\) : \(/.test(form),
    "an empty offered list shows the hint for its kind of empty"
  );
  assert.ok(!/t\("multiroom\.noOtherGroups"\)/.test(form), "'No other groups.' is not shown for every empty");
  const readsZero = form.indexOf('t("multiroom.addMemberGroupReadsZero")');
  assert.ok(readsZero > 0 && readsZero < form.indexOf("t(emptyMemberGroupsHint(candidateCount))"), "the reads-0 sentence stays above either hint");
  assert.equal(en("multiroom.addMemberGroupReadsZero"), "Adding a group reads 0.", "the reads-0 sentence stays");
  assert.ok(/disabled=\{addingMember \|\| \(soloDevices\.length === 0 && addableGroups\.length === 0\) \|\| opBusy !== null\}/.test(view), "the Add member disabled expression stays");
  const decoders = code(read("features/multiroom/decoders.ts"));
  assert.ok(!/dispatch|fetch|transport|await/.test(between(decoders, "export function emptyMemberGroupsHint(", "\n}\n")), "the hint is computed, not read");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(between(hook, "const addMemberGroup = useCallback(", "\n  );")), "the group add stays");
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(between(hook, "const addGroupMember = useCallback(", "\n  );")), "the device add stays");
});

// ---- Add says an added device reads 0 --------------------------------------
// add_group_member writes the membership and no delay; the picker offers
// solo devices, so each add is a new membership and its delay reads 0. The
// solo-device section of the Add member dialog says so, in its own line
// under the solo-device label and before the device list, visible before an
// add; it is not the error line, it is not on the groups section, and it
// never says a delay is copied. Both sends and the group sentence stay.

test("Add says an added device reads 0, in the solo-device section before any add, not as an error; both sends stay", () => {
  const sentence = en("multiroom.addDeviceReadsZero");
  assert.equal(sentence, "Adding a device reads 0.");
  assert.ok(!/cop(y|ied|ies)|carr|kept|keeps|inherit|moves with|brings/i.test(sentence ?? "copied"), "it never says a delay is copied");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const form = between(surface, "function AddMemberForm(", "\ninterface SuccessorPickerProps");
  assert.ok(/^\s*<p className="feature-hint">\{t\("multiroom\.addDeviceReadsZero"\)\}<\/p>$/m.test(form), "its own line, a bare child of the dialog, shown before any add");
  assert.equal((form.match(/multiroom\.addDeviceReadsZero/g) ?? []).length, 1, "once");
  const line = form.indexOf('t("multiroom.addDeviceReadsZero")');
  const label = form.indexOf('t("multiroom.soloInDomain")');
  const list = form.indexOf("{soloDevices.length === 0 ?");
  assert.ok(label > 0 && line > label && list > line, "under the solo-device label, before the device list");
  assert.ok(line < form.indexOf('t("multiroom.groupsInDomain")'), "not on the groups section");
  assert.ok(!between(form, 't("multiroom.groupsInDomain")', "{error !== null ?").includes("addDeviceReadsZero"), "not inside the groups section");
  const err = form.indexOf("{error !== null ?");
  assert.ok(err > line, "before the error line, not inside it");
  assert.ok(/\{error !== null \? <p className="multiroom-create-group-error">\{error\}<\/p> : null\}/.test(form), "the error line is as it was");
  assert.ok(!/setError\([^)]*addDeviceReadsZero/.test(form), "it is not set as an error");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(!/addDeviceReadsZero/.test(hook), "the hook does not return it as a refusal");
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(between(hook, "const addGroupMember = useCallback(", "\n  );")), "the device add stays");
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(between(hook, "const addMemberGroup = useCallback(", "\n  );")), "the group add stays");
  assert.equal(en("multiroom.addMemberGroupReadsZero"), "Adding a group reads 0.", "the group sentence stays");
  const groupLine = form.indexOf('t("multiroom.addMemberGroupReadsZero")');
  assert.ok(groupLine > form.indexOf('t("multiroom.groupsInDomain")') && groupLine < form.indexOf("{otherGroups.length === 0 ?"), "the group sentence stays where it is");
  assert.equal(en("multiroom.removeMemberDropsDelay"), "Remove drops the delay stored for this device.", "Remove stays");
  assert.equal(en("multiroom.releaseMemberGroupDropsDelay"), "Release drops the delay stored for this group.", "Release stays");
  assert.equal(en("multiroom.moveMemberGroupDropsDelay"), "Moving drops the delay stored for this group. The destination reads 0.", "Move stays");
});
