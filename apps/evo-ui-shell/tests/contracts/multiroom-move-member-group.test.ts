// Contract: a listed member group can be moved to another group.
//
// Each member group the group view lists has one Move. Move sends
// move_member_group { from_group_id, to_group_id, member_group_id } through
// the group dispatch the other group ops use, from one hook only, with no
// step-up stub: from_group_id is this group, member_group_id is the listed
// group, to_group_id is the group the operator chose. The choices are the
// other groups except this group and except the member group itself; a
// group the steward will refuse for depth or a parent is still offered, and
// the refusal is shown. Move is enabled only when a destination is chosen
// and the control is not busy. Success is a dispatch with no error, then
// the refresh the dispatch path already does. A refused move reads "That
// group was not moved."; a refused add still reads "That group was not
// admitted.". Release still sends remove_member_group, and Move never sends
// delete_group.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-move-member-group.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as dec from "../../src/features/multiroom/decoders.ts";
import { t } from "../../src/runtime/i18n.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const read = (rel: string): string => readFileSync(join(root, rel), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
const flat = (s: string): string => s.replace(/\n\s*\*\s*/g, " ").replace(/\s+/g, " ");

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

type G = { groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> };
const groups: G[] = [
  { groupId: "g-main", displayName: "Main", memberGroupIds: ["g-kitchen"] },
  { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: [] },
  { groupId: "g-upstairs", displayName: "Upstairs", memberGroupIds: [] },
  { groupId: "g-parent", displayName: "Has a child", memberGroupIds: ["g-x"] },
  { groupId: "g-x", displayName: "Already a child", memberGroupIds: [] }
];

test("the choices: every other group except this group and the member group itself; a group the steward may refuse is still offered", () => {
  const targets = (dec as Record<string, unknown>)["memberGroupMoveTargets"] as
    | ((groups: ReadonlyArray<G>, thisGroupId: string, memberGroupId: string) => G[])
    | undefined;
  assert.ok(typeof targets === "function", "memberGroupMoveTargets is exported");
  const offered = targets(groups, "g-main", "g-kitchen").map((g) => g.groupId);
  assert.ok(!offered.includes("g-main"), "not this group");
  assert.ok(!offered.includes("g-kitchen"), "not the member group itself");
  assert.deepEqual(offered, ["g-upstairs", "g-parent", "g-x"], "a group with a parent or a child is still offered, in list order");
  assert.deepEqual(targets([groups[0], groups[1]], "g-main", "g-kitchen"), [], "no other group, no choice");
  assert.deepEqual(targets([], "g-main", "g-kitchen"), []);
});

test("Move has a destination only when one is chosen from the choices and the control is not busy", () => {
  const to = (dec as Record<string, unknown>)["memberGroupMoveTo"] as
    | ((targets: ReadonlyArray<{ groupId: string }>, choice: string, busy: boolean) => string | null)
    | undefined;
  assert.ok(typeof to === "function", "memberGroupMoveTo is exported");
  const t2 = [{ groupId: "g-upstairs" }, { groupId: "g-parent" }];
  assert.equal(to([], "", false), null, "no destination");
  assert.equal(to([], "g-upstairs", false), null, "no destination, a stale choice");
  assert.equal(to(t2, "", false), null, "none chosen");
  assert.equal(to(t2, "g-gone", false), null, "a choice that is no longer offered");
  assert.equal(to(t2, "g-kitchen", false), null, "the member group itself is never a destination");
  assert.equal(to(t2, "g-parent", true), null, "busy");
  assert.equal(to(t2, "g-parent", false), "g-parent", "a chosen destination, not busy");
});

test("the hook: Move sends move_member_group once, with from_group_id, to_group_id and member_group_id, on the group dispatch", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "const moveMemberGroup = useCallback(", "\n  );");
  assert.ok(
    /async \(groupId: string, toGroupId: string, memberGroupId: string\): Promise<GroupActionResult> =>/.test(fn),
    "this group, the chosen group, the listed group"
  );
  assert.ok(
    /await runGroupOp\("move_member_group", \{\s*from_group_id: groupId,\s*to_group_id: toGroupId,\s*member_group_id: memberGroupId\s*\}\);/.test(fn),
    "the op and its three fields, on the group dispatch"
  );
  assert.ok(!/step_up_token|open-tier-stub/.test(fn), "no step-up stub");
  assert.ok(!/delete_group|remove_member_group|add_member_group|group_id: |dispatch\(/.test(fn.replace(/from_group_id: |to_group_id: |member_group_id: /g, "")), "no other write and no other field");
  assert.ok(/if \(result\.ok\) return \{ ok: true \};/.test(fn), "success is a dispatch with no error");
  assert.ok(!/group: true|moved_groups|result\.value/.test(fn), "success does not require a group: true");
  assert.ok(/moveMemberGroup: \(groupId: string, toGroupId: string, memberGroupId: string\) => Promise<GroupActionResult>;/.test(hook), "the hook exposes it");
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
    const sends = (code(readFileSync(f, "utf8")).match(/["'`]move_member_group["'`]/g) ?? []).length;
    if (f.endsWith(join("multiroom", "useMultiroomState.ts"))) assert.equal(sends, 1, "move_member_group is quoted once, in the send");
    else assert.equal(sends, 0, f.slice(root.length + 1) + " does not quote move_member_group");
  }
  const label = between(hook, "function labelForOp(", "\n}\n");
  assert.ok(!/\bmove_member/.test(label), "no labelForOp case for this op");
});

test("a refused move reads 'That group was not moved.'; a refused add still reads 'That group was not admitted.'", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "const moveMemberGroup = useCallback(", "\n  );");
  assert.ok(
    /if \(result\.subclass === "group_member_refused"\) return \{ ok: false, message: t\("multiroom\.err\.groupNotMoved"\) \};/.test(fn),
    "group_member_refused on this op has its own sentence"
  );
  assert.ok(fn.indexOf("group_member_refused") < fn.indexOf("message: result.message"), "before the shared sentence");
  assert.ok(!/groupNotAdmitted/.test(fn), "this op never says the group was not admitted");
  const run = between(hook, "const runGroupOp = async (", "\n  };");
  assert.ok(
    /return \{ ok: false, message: humaniseGroupError\(op, result\.error\), subclass: \(result\.error\.subclass \?\? ""\)\.toLowerCase\(\) \};/.test(run),
    "the dispatch path hands back the wire subclass beside the sentence"
  );
  const human = between(hook, "function humaniseGroupError(", "\nfunction labelForOp(");
  assert.ok(/if \(subclass === "group_member_refused"\) \{\s*return t\("multiroom\.err\.groupNotAdmitted"\);\s*\}/.test(human), "the add block stays");
  assert.equal(en("multiroom.err.groupNotAdmitted"), "That group was not admitted.", "the add sentence stays");
  assert.equal(en("multiroom.err.groupNotMoved"), "That group was not moved.");
  assert.ok(!/\bmove_member_group|member_group_id|to_group_id|from_group_id/.test(en("multiroom.err.groupNotMoved") ?? "move_member_group"), "no op token in the sentence");
});

test("the view: one Move per listed member group; Move is off with no destination; it moves that group from this group; a refusal is shown", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  const row = between(view, "group.memberGroupIds.map((id) => (", "</li>");
  assert.equal((view.match(/<MemberGroupMove\b/g) ?? []).length, 1, "mounted once, inside the per-group row");
  // Lifted (stored delay): the mount also carries the delay this group stores
  // for that member, between the choices and the move.
  assert.ok(
    /<MemberGroupMove\s+groupId=\{group\.groupId\}\s+memberGroupId=\{id\}\s+targets=\{memberGroupMoveTargets\(allGroups, group\.groupId, id\)\}\s+storedDelayMs=\{memberGroupStoredDelayMs\(group\.memberDelays, id\)\}\s+moveMemberGroup=\{moveMemberGroup\}\s*\/>/.test(row),
    "this group, the listed group, the other groups except both"
  );
  assert.ok(/<MemberGroupRelease[\s\S]*?releaseMemberGroup=\{releaseMemberGroup\}/.test(row), "Release stays in the row");
  const ctl = between(surface, "function MemberGroupMove(", "\n}\n");
  assert.equal((ctl.match(/<button/g) ?? []).length, 1, "one button");
  assert.ok(/\{t\("multiroom\.moveMemberGroup"\)\}/.test(ctl), "it says Move");
  assert.equal(en("multiroom.moveMemberGroup"), "Move");
  assert.ok(/const toGroupId = memberGroupMoveTo\(targets, choice, busy\);/.test(ctl), "the destination is the checked choice");
  assert.ok(/<button type="button" disabled=\{toGroupId === null\} onClick=\{\(\) => void move\(\)\}>/.test(ctl), "Move is off with no destination, none chosen, or busy");
  assert.ok(/if \(toGroupId === null\) return;/.test(ctl), "no send without a destination");
  assert.ok(/await moveMemberGroup\(groupId, toGroupId, memberGroupId\)/.test(ctl), "it moves the listed group from this group to the chosen group");
  assert.ok(/if \(!r\.ok\) setError\(r\.message\);/.test(ctl) && /\{error !== null \?/.test(ctl), "a refusal is shown");
  assert.ok(/<EvoSelect[\s\S]*?options=\{\[\{ value: "", label: t\("multiroom\.moveMemberGroupChoose"\) \}, \.\.\.targets\.map\(/.test(ctl), "the choices are the targets, after an empty choice");
  assert.ok(!/delete_group|deleteGroup|releaseMemberGroup|runGroupOp|dispatch\(/.test(ctl), "no delete, no release and no other write");
  const detail = between(surface, "<GroupStructure", "/>");
  assert.ok(/allGroups=\{allGroups\}/.test(detail) && /moveMemberGroup=\{moveMemberGroup\}/.test(detail), "the group view hands it the loaded groups and the move");
  assert.ok(/moveMemberGroup=\{moveMemberGroup\}/.test(between(surface, "<GroupDetailView", "/>")), "the surface hands the view the move");
  const raw = read("features/multiroom/MultiroomSurface.tsx");
  const at = raw.indexOf("function GroupStructure(");
  const comment = flat(raw.slice(raw.lastIndexOf("/**", at), at));
  assert.ok(/Move on each member group \(MemberGroupMove\) sends move_member_group/.test(comment), "the comment names Move as a write");
});

test("Release still sends remove_member_group and not this op; Move does not send delete_group; the adds are as accepted", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const rel = between(hook, "const releaseMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("remove_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(rel));
  assert.ok(!/\bmove_member_group|to_group_id|from_group_id/.test(rel), "Release does not move");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const relCtl = between(surface, "function MemberGroupRelease(", "\n}\n");
  assert.ok(!/moveMemberGroup/.test(relCtl), "the Release control does not move");
  assert.ok(/await runGroupOp\("add_member_group", \{\s*group_id: groupId,\s*member_group_id: memberGroupId\s*\}\);/.test(hook));
  assert.ok(/await runGroupOp\("add_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(hook));
  assert.ok(/<LeaderMsControl\s+groupId=\{group\.groupId\}\s+groupName=\{group\.displayName\}\s+leaderMs=\{group\.leaderMs\}\s+setGroupLeaderMs=\{setGroupLeaderMs\}\s*\/>/.test(surface));
  assert.ok(/await runGroupOp\("set_member_delay", payload\)/.test(hook));
});

// ---- Move says the stored delay is dropped ---------------------------------
// The steward drops the delay the source stored for the moved group; it is
// not copied, and the destination reads 0. The Move control says so, in its
// own line, visible before a move and not only after a refusal; it is not
// the error line, and it never says the delay moves with the group. The
// send, its three fields, the choices and when Move is enabled stay.

test("Move says the delay stored for this group is dropped and the destination reads 0, before a move and not as an error", () => {
  const sentence = en("multiroom.moveMemberGroupDropsDelay");
  assert.equal(sentence, "Moving drops the delay stored for this group. The destination reads 0.");
  assert.ok(!/moves with|move with|with the group|carried|copied|kept|keeps|travels|follows/i.test(sentence ?? "moves with"), "it never says the delay moves with the group");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const ctl = between(surface, "function MemberGroupMove(", "\n}\n");
  assert.ok(/^\s*<span className="feature-hint">\{t\("multiroom\.moveMemberGroupDropsDelay"\)\}<\/span>$/m.test(ctl), "its own line, a bare child of the control, shown before any move");
  assert.equal((ctl.match(/multiroom\.moveMemberGroupDropsDelay/g) ?? []).length, 1, "once");
  const note = ctl.indexOf('t("multiroom.moveMemberGroupDropsDelay")');
  const err = ctl.indexOf("{error !== null ?");
  assert.ok(note > 0 && err > note, "it is not inside the error line");
  assert.ok(/\{error !== null \? <span className="multiroom-create-group-error">\{error\}<\/span> : null\}/.test(ctl), "the error line is as it was");
  assert.ok(!/setError\([^)]*moveMemberGroupDropsDelay/.test(ctl), "it is not set as an error");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(!/moveMemberGroupDropsDelay/.test(hook), "the hook does not return it as a refusal");
  const fn = between(hook, "const moveMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("move_member_group", \{\s*from_group_id: groupId,\s*to_group_id: toGroupId,\s*member_group_id: memberGroupId\s*\}\);/.test(fn), "the send is unchanged");
  assert.ok(/const toGroupId = memberGroupMoveTo\(targets, choice, busy\);/.test(ctl) && /disabled=\{toGroupId === null\}/.test(ctl), "when Move is enabled is unchanged");
});

// ---- each member group shows the delay this group stores for it -----------
// On MemberGroupMove, before the select and before the Move sentence, the
// line "Stored {ms} ms." shows the one group-kind entry on this group's
// member delays whose id is that member group. A missing entry is 0 and is
// shown. A device-kind entry with the same id is left out. Two or more
// group-kind entries show no number - not summed, not the first - and the
// Move sentence stays. The number comes from the delays already on this
// group: no read and no send.

test("the stored number: the one group-kind entry for that member on this group; missing is 0; a device entry is left out; two give none", () => {
  const stored = (dec as Record<string, unknown>)["memberGroupStoredDelayMs"] as
    | ((delays: ReadonlyArray<{ kind: string; memberId: string; delayMs: number }>, memberGroupId: string) => number | null)
    | undefined;
  assert.ok(typeof stored === "function", "memberGroupStoredDelayMs is exported");
  const g = (memberId: string, delayMs: number) => ({ kind: "group", memberId, delayMs });
  const d = (memberId: string, delayMs: number) => ({ kind: "device", memberId, delayMs });
  assert.equal(stored([], "g-kitchen"), 0, "a missing entry is 0");
  assert.equal(stored([g("g-kitchen", 120)], "g-kitchen"), 120, "the stored group-kind delay");
  assert.equal(stored([g("g-kitchen", 0)], "g-kitchen"), 0, "a stored 0 is 0");
  assert.equal(stored([d("g-kitchen", 300)], "g-kitchen"), 0, "a device-kind entry with the same id is left out");
  assert.equal(stored([d("g-kitchen", 300), g("g-kitchen", 40)], "g-kitchen"), 40, "the group-kind entry beside a device-kind one");
  assert.equal(stored([g("g-other", 70)], "g-kitchen"), 0, "another member's entry is not this number");
  assert.equal(stored([g("g-kitchen", 10), g("g-kitchen", 20)], "g-kitchen"), null, "two entries: no number, not summed, not the first");
  assert.equal(stored([g("g-kitchen", 10), d("g-kitchen", 5), g("g-kitchen", 20)], "g-kitchen"), null, "two group-kind entries around a device one: no number");
});

test("the stored line: 'Stored {ms} ms.' before the select and the Move sentence, only with a number, 0 shown; nothing else moves", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  const row = between(view, "group.memberGroupIds.map((id) => (", "</li>");
  const mount = between(row, "<MemberGroupMove", "/>");
  assert.ok(/storedDelayMs=\{memberGroupStoredDelayMs\(group\.memberDelays, id\)\}/.test(mount), "this group's delays for that member, already on the page");
  const ctl = between(surface, "function MemberGroupMove(", "\n}\n");
  assert.ok(/\bstoredDelayMs: number \| null;/.test(ctl), "the control takes the number");
  assert.ok(
    /\{storedDelayMs !== null \? <span className="feature-hint">\{t\("multiroom\.memberGroupStoredDelay", \{ ms: storedDelayMs \}\)\}<\/span> : null\}/.test(ctl),
    "the line only with a number; 0 is not hidden"
  );
  const line = ctl.indexOf('t("multiroom.memberGroupStoredDelay"');
  assert.ok(line > 0 && line < ctl.indexOf("<EvoSelect") && line < ctl.indexOf('t("multiroom.moveMemberGroupDropsDelay")'), "before the select and before the Move sentence");
  assert.equal((ctl.match(/multiroom\.memberGroupStoredDelay/g) ?? []).length, 1, "one line");
  assert.equal(en("multiroom.memberGroupStoredDelay"), "Stored {ms} ms.");
  assert.equal(t("multiroom.memberGroupStoredDelay" as never, { ms: 0 }), "Stored 0 ms.", "0 is shown");
  assert.ok(!/runGroupOp|dispatch\(|fetch\(|transport/.test(ctl), "no read and no send");
  const decoders = code(read("features/multiroom/decoders.ts"));
  assert.ok(!/dispatch|fetch|transport|await/.test(between(decoders, "export function memberGroupStoredDelayMs(", "\n}\n")), "the number is computed, not read");
  assert.equal(en("multiroom.moveMemberGroupDropsDelay"), "Moving drops the delay stored for this group. The destination reads 0.", "the Move sentence stays");
  assert.ok(/^\s*<span className="feature-hint">\{t\("multiroom\.moveMemberGroupDropsDelay"\)\}<\/span>$/m.test(ctl), "the Move sentence is still its own bare line");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "const moveMemberGroup = useCallback(", "\n  );");
  assert.ok(/await runGroupOp\("move_member_group", \{\s*from_group_id: groupId,\s*to_group_id: toGroupId,\s*member_group_id: memberGroupId\s*\}\);/.test(fn), "the send is unchanged");
  assert.ok(/const toGroupId = memberGroupMoveTo\(targets, choice, busy\);/.test(ctl) && /disabled=\{toGroupId === null\}/.test(ctl), "when Move is enabled is unchanged");
  assert.equal(en("multiroom.parentDelay"), "Delayed {ms} ms.", "the parent delay line stays");
  assert.ok(/\{parentName !== null && parentDelayMs !== null \? \(\s*<p className="feature-description">\{t\("multiroom\.parentDelay", \{ ms: parentDelayMs \}\)\}<\/p>\s*\) : null\}/.test(view), "the parent delay line is as it was");
  assert.equal(en("multiroom.memberDelayRow"), "{kind} {id}: {ms} ms", "the member-delay row template stays");
});
