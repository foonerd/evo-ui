// Contract: under the parent line, the view shows the delay that parent
// stores for this group.
//
// When the parent line is shown, a second line "Delayed {ms} ms." sits
// under it. {ms} is the one group-kind entry on that parent's member delays
// whose id is this group. A missing entry is 0, and 0 is shown. A
// device-kind entry with the same id is not this number. Two such
// group-kind entries show no delay line: they are not summed and the first
// is not taken; the parent line still shows. With no parent line there is
// no delay line. The number is read from the groups the page already
// holds: no fetch and no send. parentGroupName is unchanged.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-parent-delay.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as dec from "../../src/features/multiroom/decoders.ts";
import { t } from "../../src/runtime/i18n.ts";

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

type D = { kind: string; memberId: string; delayMs: number };
type G = { groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string>; memberDelays: ReadonlyArray<D> };
const me: G = { groupId: "g-kitchen", displayName: "Kitchen", memberGroupIds: [], memberDelays: [] };
const parentWith = (delays: D[]): G => ({ groupId: "g-main", displayName: "Main", memberGroupIds: ["g-kitchen"], memberDelays: delays });

test("the number: the one group-kind entry for this group on that parent; missing is 0; a device entry is not it; two give none", () => {
  const delay = (dec as Record<string, unknown>)["parentGroupDelayMs"] as
    | ((groups: ReadonlyArray<G>, thisGroupId: string) => number | null)
    | undefined;
  const name = (dec as Record<string, unknown>)["parentGroupName"] as (groups: ReadonlyArray<G>, thisGroupId: string) => string | null;
  assert.ok(typeof delay === "function", "parentGroupDelayMs is exported");
  const cases: Array<[string, G[], number | null]> = [
    ["the stored group-kind delay", [me, parentWith([{ kind: "group", memberId: "g-kitchen", delayMs: 120 }])], 120],
    ["a missing entry is 0", [me, parentWith([])], 0],
    ["a stored 0 is 0", [me, parentWith([{ kind: "group", memberId: "g-kitchen", delayMs: 0 }])], 0],
    ["a device-kind entry with the same id is not this number", [me, parentWith([{ kind: "device", memberId: "g-kitchen", delayMs: 300 }])], 0],
    ["the group-kind entry beside a device-kind one", [me, parentWith([{ kind: "device", memberId: "g-kitchen", delayMs: 300 }, { kind: "group", memberId: "g-kitchen", delayMs: 40 }])], 40],
    ["another member's entry is not this number", [me, parentWith([{ kind: "group", memberId: "g-other", delayMs: 70 }])], 0],
    ["two group-kind entries: no number, not summed, not the first", [me, parentWith([{ kind: "group", memberId: "g-kitchen", delayMs: 10 }, { kind: "group", memberId: "g-kitchen", delayMs: 20 }])], null],
    ["no parent: no number", [me, { ...parentWith([{ kind: "group", memberId: "g-kitchen", delayMs: 5 }]), memberGroupIds: [] }], null],
    ["two parents: no number", [me, parentWith([]), { ...parentWith([]), groupId: "g-two" }], null],
    ["this group listing itself is not a parent", [{ ...me, memberGroupIds: ["g-kitchen"], memberDelays: [{ kind: "group", memberId: "g-kitchen", delayMs: 9 }] }], null]
  ];
  for (const [why, groups, want] of cases) {
    const got = delay(groups, "g-kitchen");
    assert.equal(got, want, why);
    if (got !== null) assert.notEqual(name(groups, "g-kitchen"), null, why + ": a number only where the parent line is shown");
  }
  assert.equal(name([me, parentWith([{ kind: "group", memberId: "g-kitchen", delayMs: 10 }, { kind: "group", memberId: "g-kitchen", delayMs: 20 }])], "g-kitchen"), "Main", "two entries still show the parent line");
});

test("the line: 'Delayed {ms} ms.' under the parent line, only with it; 0 is shown; no fetch and no send; parentGroupName unchanged", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const view = between(surface, "function GroupStructure(", "\n}\n");
  assert.ok(/const parentDelayMs = parentGroupDelayMs\(allGroups, group\.groupId\);/.test(view), "from the groups already on the page");
  assert.ok(
    /\{parentName !== null && parentDelayMs !== null \? \(\s*<p className="feature-description">\{t\("multiroom\.parentDelay", \{ ms: parentDelayMs \}\)\}<\/p>\s*\) : null\}/.test(view),
    "only with the parent line, and a 0 is not hidden"
  );
  const parentLine = view.indexOf('t("multiroom.parentGroup"');
  const delayLine = view.indexOf('t("multiroom.parentDelay"');
  assert.ok(parentLine > 0 && delayLine > parentLine && delayLine < view.indexOf('t("multiroom.memberGroups")'), "under the parent line, above the member-group list");
  assert.equal((view.match(/multiroom\.parentDelay/g) ?? []).length, 1, "one delay line");
  assert.ok(!/dispatch\(|runGroupOp|refreshAll|fetch\(|transport/.test(view), "no fetch and no send");
  const decoders = code(read("features/multiroom/decoders.ts"));
  const fn = between(decoders, "export function parentGroupDelayMs(", "\n}\n");
  assert.ok(!/dispatch|fetch|transport|await/.test(fn), "the number is computed, not read");
  assert.equal(en("multiroom.parentDelay"), "Delayed {ms} ms.");
  assert.equal(t("multiroom.parentDelay" as never, { ms: 0 }), "Delayed 0 ms.", "0 is shown");
  assert.equal(en("multiroom.parentGroup"), "This group is in {name}.", "the parent line stays");
  assert.equal(
    between(decoders, "export function parentGroupName(", "\n}\n"),
    [
      "export function parentGroupName(",
      "  groups: ReadonlyArray<{ groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> }>,",
      "  thisGroupId: string",
      "): string | null {",
      "  const parents = groups.filter((g) => g.groupId !== thisGroupId && g.memberGroupIds.includes(thisGroupId));",
      "  const p = parents[0];",
      "  if (parents.length !== 1 || p === undefined) return null;",
      "  return p.displayName.length > 0 ? p.displayName : p.groupId;"
    ].join("\n"),
    "parentGroupName is unchanged"
  );
});
