// Contract: the Settings group badges tell the truth. Network is available
// (the runtime stamps network.settings supported when the network plugin
// is present, and the glass maps supported to available). Multi-room is
// partial: it is not finished. Metadata is available: it is finished.
// Library, Cast, Sources and Smart home stay coming; File sharing,
// Security and Activity stay available; Audio and System stay partial.
// Run:
//   node --experimental-strip-types --test tests/contracts/settings-badges.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const shellSrc = join(here, "..", "..", "src");
const surface = readFileSync(join(shellSrc, "features", "system", "SystemSurface.tsx"), "utf8");
const catalogue = readFileSync(
  join(here, "..", "..", "..", "evo-ui-runtime", "src", "catalogue.rs"),
  "utf8"
);

// The availability map is one object literal; read each badge from it.
function badge(group: string): string | null {
  const m = surface.match(new RegExp('^\\s*"?' + group + '"?:\\s*("[a-z-]+"|[^,\\n]+),?$', "m"));
  return m === null ? null : m[1].trim();
}

test("the runtime stamps network settings as supported when the network plugin is present", () => {
  assert.ok(
    /\("networking\.link",\s*"network\.settings",\s*"supported"\)/.test(catalogue),
    "network.settings must be stamped supported, not partial"
  );
  assert.ok(
    !/\("networking\.link",\s*"network\.settings",\s*"partial"\)/.test(catalogue),
    "no partial stamp for network.settings remains"
  );
  assert.ok(
    /assert!\(caps\.contains\(&\("network\.settings",\s*"supported"\)\)\)/.test(catalogue),
    "the runtime test expects supported"
  );
});

test("Network is available when the runtime says supported, and never hard-coded partial", () => {
  const network = badge("network");
  assert.ok(network !== null, "the network badge is in the availability map");
  assert.ok(/networkStatus === "supported" \? "available"/.test(network), "supported maps to available");
  assert.notEqual(network, '"partial"', "Network is not a hard-coded partial");
});

test("Multi-room is partial: it is not finished", () => {
  assert.equal(badge("multi-room"), '"partial"');
});

test("Metadata is available: it is finished, and no old comment keeps it down", () => {
  assert.equal(badge("metadata"), '"available"');
  assert.ok(!/scrobbling \+ anonymisation controls/.test(surface), "the old scrobbling comment is gone");
});

test("the promises stay coming, the finished groups stay available, the half-built stay partial", () => {
  for (const g of ["library", "sources", "smart-home"]) {
    assert.equal(badge(g), '"coming"', g + " stays coming");
  }
  // Cast lift (named, with the DLNA / UPnP renderer row): one live item
  // (the renderer switch), the other ecosystems still coming - partial.
  assert.equal(badge("cast"), '"partial"', "cast is partial");
  for (const g of ["file-sharing", "security", "activity", "about"]) {
    assert.equal(badge(g), '"available"', g + " stays available");
  }
  assert.equal(badge("system"), '"partial"');
  assert.ok(/audio: canUseSettings \? "partial" : "coming"/.test(surface), "audio stays partial when settings are served");
});

// ---- the card sentences name only what the page contains ------------------
// The badges above do not move. Each card and summary says what the page
// holds, and a part that is not built says so. No card names replay gain,
// scrobbling, MusicCast, Roon, a file server or a factory reset.

const en = readFileSync(join(shellSrc, "locales", "en.ts"), "utf8");
function str(key: string): string | null {
  const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
  return m === null ? null : m[1];
}

test("the eleven card and summary sentences", () => {
  const want: Array<[string, string]> = [
    ["settings.group.library.description", "Scan settings, CUE handling, tag editing, and room routing. Not built."],
    ["settings.library.summary", "These library settings are not built."],
    ["settings.group.audio.description", "Output device, mixer, volume, and resampling. Crossfade and DSP are not built."],
    ["settings.group.cast.description", "DLNA receive, AirPlay, and Bluetooth. Each stays off until you turn it on."],
    ["settings.cast.summary", "DLNA receive, AirPlay, and Bluetooth."],
    ["settings.group.sources.description", "Internet radio and podcasts. Not built."],
    ["settings.sources.summary", "Internet radio and podcasts. Not built."],
    ["settings.group.network.description", "Wi-Fi and Ethernet."],
    ["settings.group.metadata.description", "Artwork sources, online providers, and anonymisation."],
    ["settings.metadata.summary", "Artwork sources and online providers."],
    ["settings.group.system.description", "Updates, diagnostics, backup, and power."]
  ];
  for (const [key, sentence] of want) assert.equal(str(key), sentence, key);
});

test("no card description names what the page does not contain", () => {
  const cards = [...en.matchAll(/"settings\.group\.[a-z-]+\.description":\s*"([^"]*)"/g)].map((m) => m[1]);
  assert.ok(cards.length >= 12, "every card description is read");
  for (const c of cards) {
    for (const word of ["replay gain", "scrobbling", "MusicCast", "Roon", "file server", "factory reset"]) {
      assert.ok(!c.toLowerCase().includes(word.toLowerCase()), JSON.stringify(c) + " names " + word);
    }
  }
});

test("the cards this row does not touch stay as they are", () => {
  assert.equal(str("settings.group.multi-room.description"), "Domain devices, groups, pairing, per-member delay tuning");
  assert.equal(str("settings.group.smart-home.description"), "MQTT, Home Assistant discovery, automation integrations");
  assert.equal(str("settings.group.security.description"), "Authorise this browser with the player's system password");
  assert.equal(str("settings.group.activity.description"), "Audit ledger, recent operations, scheduled-task history");
  assert.equal(str("settings.group.about.description"), "Device identity, version, IP posture, framework primitives");
  assert.equal(str("settings.group.file-sharing.description"), "Share this player's music over the network. Every share needs an SMB user - add one here.");
});

test("the placeholder lists: no playlist management under Library, no Bluetooth under Sources", () => {
  const lib = surface.slice(surface.indexOf('props.group === "library"'), surface.indexOf("/>", surface.indexOf('props.group === "library"')));
  assert.deepEqual([...lib.matchAll(/t\("settings\.library\.item\.([a-z]+)"\)/g)].map((m) => m[1]), ["scan", "cue", "tags", "routing"]);
  const src = surface.slice(surface.indexOf('props.group === "sources"'), surface.indexOf("/>", surface.indexOf('props.group === "sources"')));
  assert.deepEqual([...src.matchAll(/t\("settings\.sources\.item\.([a-z]+)"\)/g)].map((m) => m[1]), ["radio", "podcasts"]);
  assert.ok(/<CastGroup/.test(surface) || /CastGroup/.test(surface), "Bluetooth stays on Cast");
});
