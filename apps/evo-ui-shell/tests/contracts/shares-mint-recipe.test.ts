// Contract: the operator mint recipe on the Sources hook carries the
// dispatch key.
//
// The framework gates the plugin `request` op on write:request (the
// dispatch key); plugins covers the plugin reads and any verb that
// declares no capability. A bearer minted with plugins but without
// request dispatches no plugin verb at all, so a recipe that omits
// request strands an operator who follows it. The recipe the hook
// teaches is: request, plugins, network_admin, subjects.
//
// Goes RED if the recipe drops request (or any of the four), if the
// comment again says plugins covers the plugin-request wire op, or if a
// Sources-facing pointer carries a recipe of its own. Comment only: the
// Sources surface keeps no PasswordField import, and the shell keeps one
// PromptSurface.
// Run:
//   node --experimental-strip-types --test tests/contracts/shares-mint-recipe.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = (rel: string): string => readFileSync(join(here, "..", "..", "src", rel), "utf8");
const hook = src("features/sources/useNetworkShares.ts");
const surface = src("features/sources/SourcesSurface.tsx");

test("the recipe mints request, plugins, network_admin and subjects", () => {
  assert.match(hook, /evo-plugin-tool admin auth mint-bearer-token \\/);
  assert.match(
    hook,
    /--scope request --scope plugins --scope network_admin --scope subjects/,
    "the four scopes, request first"
  );
  const scopeLines = hook.split("\n").filter((l) => /--scope /.test(l));
  assert.equal(scopeLines.length, 1, "one recipe, no second stale copy");
});

test("plugins is no longer described as covering the plugin-request op", () => {
  assert.ok(!/plugins covers the plugin-request wire op/.test(hook), "the stale explanation is gone");
  assert.ok(!/plugins\s+\/\/\s+scope \(the plugin-request wire op\)|plugins scope \(the plugin-request wire op\)/.test(hook), "nor its other wording");
  assert.match(hook, /request covers the plugin-request wire op/, "the dispatch key is named");
});

test("Sources points at the hook and carries no recipe of its own", () => {
  assert.match(surface, /\(see useNetworkShares\)/);
  assert.ok(!/--scope /.test(surface), "no second recipe on the surface");
});

test("comment only: no PasswordField on Sources, one PromptSurface in the shell", () => {
  assert.ok(!/from ["'].*PasswordField["']/.test(surface), "Sources imports no PasswordField");
  const app = src("app/App.tsx");
  assert.equal((app.match(/<PromptSurface \/>/g) ?? []).length, 1, "one PromptSurface");
});
