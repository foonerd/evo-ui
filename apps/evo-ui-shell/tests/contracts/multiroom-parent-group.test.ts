// Contract: the group view names the one group that holds this group.
//
// When exactly one loaded group, other than this group, lists this group's
// id among its member groups, the group view shows "This group is in
// {name}." above the member-group list. {name} is that group's display
// name; an empty name uses its id. No such group shows nothing; two or more
// show nothing; this group never counts as its own parent. The line is
// read from the groups the page already holds: no fetch and no send. The
// device badge "Member of {group}" is a different string and stays.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-parent-group.test.ts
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

const en = (key: string): string | null => {
  const m = read("locales/en.ts").match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  return m === null ? null : m[1];
};

type G = { groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> };

test("the name: one loaded parent names it; an empty name uses the id; none or two name nothing; this group never counts itself", () => {
  const parent = (dec as Record<string, unknown>)["parentGroupName"] as
    | ((groups: ReadonlyArray<G>, thisGroupId: string) => string | null)
    | undefined;
  assert.ok(typeof parent === "function", "parentGroupName is exported");
  const me: G = { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: [] };
  const main: G = { groupId: "g-main", displayName: "Main", memberGroupIds: ["g-kitchen"] };
  const blank: G = { groupId: "g-blank", displayName: "", memberGroupIds: ["g-kitchen"] };
  const other: G = { groupId: "g-other", displayName: "Other", memberGroupIds: ["g-x"] };
  const self: G = { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: ["g-kitchen"] };
  assert.equal(parent([me, main, other], "g-kitchen"), "Main", "a sole parent is named");
  assert.equal(parent([me, blank], "g-kitchen"), "g-blank", "an empty name uses the id");
  assert.equal(parent([me, other], "g-kitchen"), null, "no parent names nothing");
  assert.equal(parent([me, main, blank], "g-kitchen"), null, "two parents name nothing");
  assert.equal(parent([self], "g-kitchen"), null, "this group is not its own parent");
  assert.equal(parent([self, main], "g-kitchen"), "Main", "this group listing itself does not make a second parent");
  assert.equal(parent([], "g-kitchen"), null);
  assert.equal(parent([main], "g-main"), null, "a group that holds others but is held by none names nothing");
});

test("the line: on the group view, above the member-group list, only when there is a name; no fetch and no send", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/const parentName = parentGroupName\(allGroups, group\.groupId\);/.test(view), "from the groups already on the page");
  assert.ok(
    /\{parentName !== null \? \(\s*<p className="feature-description">\{t\("multiroom\.parentGroup", \{ name: parentName \}\)\}<\/p>\s*\) : null\}/.test(view),
    "the line, only when there is a name"
  );
  const line = view.indexOf('t("multiroom.parentGroup"');
  assert.ok(line > 0 && line < view.indexOf('t("multiroom.memberGroups")'), "above the member-group list");
  assert.equal((view.match(/multiroom\.parentGroup/g) ?? []).length, 1, "one line");
  assert.ok(!/multiroom\.badge\.memberOf/.test(view), "the device badge string is not reused");
  assert.ok(!/dispatch\(|runGroupOp|refreshAll|fetch\(|transport/.test(view), "no fetch and no send");
  const decoders = code(read("features/multiroom/decoders.ts"));
  const fn = between(decoders, "export function parentGroupName(", "\n}\n");
  assert.ok(!/dispatch|fetch|transport|await/.test(fn), "the name is computed, not read");
  assert.equal(en("multiroom.parentGroup"), "This group is in {name}.");
  assert.equal(en("multiroom.badge.memberOf"), "Member of {group}", "the device badge stays");
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  assert.ok(/t\("multiroom\.badge\.memberOf", \{ group: group\?\.displayName \?\? t\("multiroom\.badge\.groupFallback"\) \}\)/.test(hook), "the device badge use stays");
});
