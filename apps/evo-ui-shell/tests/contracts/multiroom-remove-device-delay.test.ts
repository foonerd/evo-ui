// Contract: Remove says the delay stored for this device is dropped.
//
// remove_group_member ends the device's membership and drops the
// device-kind delay this group stores for it; a group-kind delay that
// shares the id stays. Both card views (DeviceCardList and DeviceCardTiles)
// show, inside the same condition that shows Remove, a visible line beside
// the button: "Remove drops the delay stored for this device." A card
// without Remove does not show it. It is not only the button title, it
// never says the group is dissolved, and it never says a group-kind delay is
// dropped. The button title, the send (remove_group_member with group_id
// and device_id) and the successor path stay.
// Run:
//   node --experimental-strip-types --test tests/contracts/multiroom-remove-device-delay.test.ts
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

test("the sentence: exact; never says the group is dissolved or a group-kind delay is dropped", () => {
  const sentence = en("multiroom.removeMemberDropsDelay");
  assert.equal(sentence, "Remove drops the delay stored for this device.");
  assert.ok(!/dissolv|disband|delete/i.test(sentence ?? "dissolved"), "it never says the group is dissolved");
  assert.ok(!/group/i.test(sentence ?? "group"), "it never says a group-kind delay is dropped");
  assert.equal(en("multiroom.removeFromGroup"), "Remove from group", "the button title stays");
});

test("both card views show the line beside Remove, inside the condition that shows Remove, and not as the title", () => {
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  const views: Array<[string, string]> = [
    ["DeviceCardList", between(surface, "function DeviceCardList(", "\nfunction DeviceCardTiles(")],
    ["DeviceCardTiles", between(surface, "function DeviceCardTiles(", "\n}\n")]
  ];
  for (const [name, body] of views) {
    const block = between(body, "{onRemoveFromGroup !== undefined ? (", ") : null}");
    assert.ok(/<button[\s\S]*?onClick=\{\(\) => onRemoveFromGroup\(env\.id\)\}[\s\S]*?title=\{t\("multiroom\.removeFromGroup"\)\}[\s\S]*?<\/button>/.test(block), name + ": Remove is as it was");
    assert.ok(
      /<\/button>\s*<span className="feature-hint">\{t\("multiroom\.removeMemberDropsDelay"\)\}<\/span>/.test(block),
      name + ": a visible line beside Remove, inside the same condition"
    );
    assert.equal((body.match(/multiroom\.removeMemberDropsDelay/g) ?? []).length, 1, name + ": once, so a card without Remove does not show it");
    assert.ok(!/(title|aria-label)=\{t\("multiroom\.removeMemberDropsDelay"/.test(body), name + ": not only the button title");
  }
});

test("the send and the successor path stay; the other delay sentences stay", () => {
  const hook = code(read("features/multiroom/useMultiroomState.ts"));
  const fn = between(hook, "const removeGroupMember = useCallback(", "\n  );");
  assert.ok(/await transport\.dispatch\("remove_group_member", \{\s*group_id: groupId,\s*device_id: deviceId\s*\}\);/.test(fn), "the send is unchanged");
  assert.ok(/const successor = decodeSuccessorRequired\(result\.value\);\s*if \(successor !== null\) \{\s*return successor;\s*\}/.test(fn), "the successor path is unchanged");
  assert.ok(!/removeMemberDropsDelay/.test(hook), "the hook does not return it as a refusal");
  const surface = code(read("features/multiroom/MultiroomSurface.tsx"));
  assert.equal((surface.match(/onRemoveFromGroup=\{\(deviceId\) => void runRemoveMember\(deviceId\)\}/g) ?? []).length, 2, "Remove is wired where it was");
  assert.equal(en("multiroom.groupDelayIsStored"), "This is the delay stored for that member group.", "the group-kind delay sentence stays");
  assert.equal(en("multiroom.releaseMemberGroupDropsDelay"), "Release drops the delay stored for this group.", "Release stays");
  assert.equal(en("multiroom.moveMemberGroupDropsDelay"), "Moving drops the delay stored for this group. The destination reads 0.", "Move stays");
  assert.equal(en("multiroom.addMemberGroupReadsZero"), "Adding a group reads 0.", "Add stays");
});
