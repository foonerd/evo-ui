// Contract: Settings -> Network -> Advanced chooses the access-point radio
// beside the station radio.
//
// The intent already carries fallback.hotspot_ifname (empty: the player
// chooses). A select beside "Preferred Wi-Fi radio" saves it through the
// existing save-and-apply and writes that field only - never wifi.ifname,
// even when the station radio on the intent is the virtual access point.
// Its choices are "the player chooses" first, then each radio that lists
// the ap mode (the virtual access-point interface is not a radio), then
// the saved name when the list lacks it. With no radio to choose it is
// disabled. The station select still writes wifi.ifname only.
// Run:
//   node --experimental-strip-types --test tests/contracts/network-ap-radio.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { emptyIntent, decodeWifiDevices } from "../../src/features/network/network-nm-decoders.ts";
import * as modes from "../../src/features/network/network-radio-modes.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src");
const landing = readFileSync(join(root, "features", "network", "NetworkLanding.tsx"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function radio(ifname: string, modesList: string[], both = false): Record<string, unknown> {
  return { ifname, phy: "phy0", capability: { supports_managed_plus_ap: both, interface_modes: modesList } };
}
const devices = (rows: Record<string, unknown>[]) => decodeWifiDevices({ v: 1, devices: rows });

/** Every leaf path whose value differs between two objects. */
function changed(a: unknown, b: unknown, path = ""): string[] {
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null || Array.isArray(a) || Array.isArray(b)) {
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [path];
  }
  const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
  return [...keys].flatMap((k) => changed((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? path + "." + k : k));
}

function intentWith(wifiIfname: string, hotspotIfname: string) {
  const base = emptyIntent();
  return { ...base, wifi: { ...base.wifi, ifname: wifiIfname }, fallback: { ...base.fallback, hotspot_ifname: hotspotIfname } };
}

test("the station select writes wifi.ifname only, as before", () => {
  assert.ok(typeof modes.withStationRadio === "function");
  for (const [sta, ap] of [["wlan0", ""], ["ap0", "wlan1"], ["wlan1", "wlan0"]] as const) {
    const intent = intentWith(sta, ap);
    const out = modes.withStationRadio(intent, "wlan1");
    assert.deepEqual(changed(intent, out).filter((p) => p !== "wifi.ifname"), [], "only wifi.ifname moves");
    assert.equal(out.wifi.ifname, "wlan1");
    assert.equal(out.fallback.hotspot_ifname, ap, "the access-point radio is untouched");
  }
});

test("the access-point select writes fallback.hotspot_ifname only, even when the station radio is the virtual access point", () => {
  assert.ok(typeof modes.withApRadio === "function");
  for (const [sta, ap, pick] of [["wlan0", "", "wlan1"], ["ap0", "", "wlan0"], ["wlan1", "wlan0", ""]] as const) {
    const intent = intentWith(sta, ap);
    const out = modes.withApRadio(intent, pick);
    assert.deepEqual(changed(intent, out), pick === ap ? [] : ["fallback.hotspot_ifname"], "only fallback.hotspot_ifname moves");
    assert.equal(out.fallback.hotspot_ifname, pick);
    assert.equal(out.wifi.ifname, sta, "wifi.ifname is never rewritten by this select");
  }
});

test("the choices: the player chooses, then each radio that lists ap; one radio; no radios", () => {
  assert.ok(typeof modes.apRadioChoices === "function");
  const two = devices([radio("wlan0", ["managed", "AP"], true), radio("wlan1", ["managed"]), radio("ap0", ["AP"])]);
  assert.deepEqual(modes.apRadioChoices(two, ""), ["", "wlan0"], "a station-only radio and the virtual interface are not choices");
  assert.deepEqual(modes.apRadioChoices(devices([radio("wlan0", ["managed", "AP"])]), ""), ["", "wlan0"], "one radio that can carry it");
  assert.deepEqual(modes.apRadioChoices(devices([radio("wlan0", ["managed"])]), ""), [""], "one station-only radio: nothing to choose");
  assert.deepEqual(modes.apRadioChoices([], ""), [""], "no radios: nothing to choose");
  assert.deepEqual(modes.apRadioChoices([], "wlan1"), ["", "wlan1"], "a saved radio stays visible, and can be cleared");
  assert.deepEqual(modes.apRadioChoices(two, "wlan0"), ["", "wlan0"], "a saved radio in the list is not repeated");
});

test("the tile: the station select is as it was; the new select sits beside it and saves through save-and-apply", () => {
  const c = code(landing);
  const tile = c.slice(c.indexOf("function AdvancedTile("), c.indexOf("function PopupHost("));
  assert.ok(/onChange=\{\(v\) => link\.saveAndApply\(withStationRadio\(intent, v\)\)\}/.test(tile), "the station select writes through withStationRadio");
  const pre = tile.indexOf('t("settings.network.preferredRadio")');
  const apAt = tile.indexOf('t("settings.network.apRadio")');
  assert.ok(pre >= 0 && apAt > pre, "the access-point select follows the station select");
  const ap = tile.slice(apAt, tile.indexOf("</div>", apAt));
  assert.ok(/value=\{intent\.fallback\.hotspot_ifname\}/.test(ap), "it shows the saved access-point radio");
  assert.ok(/apChoices\.map\(/.test(ap) && /const apChoices = apRadioChoices\(link\.devices, intent\.fallback\.hotspot_ifname\);/.test(tile));
  assert.ok(/onChange=\{\(v\) => link\.saveAndApply\(withApRadio\(intent, v\)\)\}/.test(ap), "it writes through withApRadio, on the intent - not the station copy");
  assert.ok(/disabled=\{apChoices\.length <= 1\}/.test(ap), "nothing to choose: disabled");
  assert.ok(!/stationIntent/.test(ap), "the station copy never rides this save");
  assert.equal((tile.match(/hotspot_ifname/g) ?? []).length, 2, "read for the value and the choices, and nothing else in the tile");
});

test("the copy is ASCII and carries no row id", () => {
  for (const key of ["settings.network.apRadio", "settings.network.apRadioAuto"]) {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
    assert.ok(m !== null, key);
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]) && !/\b[A-Z][0-9]\b/.test(m[1]), key);
  }
});
