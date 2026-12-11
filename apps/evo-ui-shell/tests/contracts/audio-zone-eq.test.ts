// Contract (zone EQ): the operator can store an EQ on a zone, with as many
// bands as the device holds. The controls sit on the zone being edited
// inside ZoneList; EqPanel stays the global EQ on the Processing stage.
//
// A zone's EQ holds 1 through 31 bands; a new zone has 10 flat ones (1000
// Hz, 0 dB, Q 1). decodeZone keeps eq and paints the bands by the count
// the answer carries; a zone answer without eq, with no bands, with more
// than 31, or with a band that is not one, is left out.
// zone.set_eq_engaged sends { id, engaged }. zone.set_eq_band sends
// { id, index, freq_hz, gain_db, q }: an index the zone has changes that
// band, the index just past the last one adds a band at the end (a flat
// one), until the zone has 31. zone.remove_eq_band sends { id, index } and
// takes that band out; the last band stays. All three ride the existing
// zoneVerb on audio.zones (the hook adds v) and the answer - with the
// values the device kept - replaces that zone by id. An unchanged flag or
// band sends nothing; an index that is neither a band nor the next one,
// freq_hz that is not whole or outside 20..20000, gain_db outside -15..15,
// q outside 0.1..30 sends nothing. The fields step 1 Hz, 0.1 dB and 0.01,
// as the device keeps them. A band writes on release. Turning a zone's EQ
// on does not select eq_only and does not call the global EQ verbs. The
// note says when the player uses the stored EQ, and no other line says it
// is playing.
// Run:
//   node --experimental-strip-types --test tests/contracts/audio-zone-eq.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as zv from "../../src/features/audio/zone-verbs.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const hook = readFileSync(join(root, "features", "audio", "useAudioOptions.ts"), "utf8");
const list = readFileSync(join(root, "features", "audio", "ZoneList.tsx"), "utf8");
const panel = readFileSync(join(root, "features", "audio", "AudioOptionsPanel.tsx"), "utf8");
const eqPanel = readFileSync(join(root, "features", "audio", "EqPanel.tsx"), "utf8");
const helper = readFileSync(join(root, "features", "audio", "zone-verbs.ts"), "utf8");
const socketPin = readFileSync(join(here, "audio-write-socket.test.ts"), "utf8");
const en = readFileSync(join(root, "locales", "en.ts"), "utf8");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

// The helper's surface for this contract; a name it does not export is undefined.
const h = zv as unknown as Record<string, unknown> & typeof zv;
const fn = <T,>(name: string): T => {
  assert.equal(typeof h[name], "function", "zone-verbs exports " + name);
  return h[name] as T;
};

const flat = { freqHz: 1000, gainDb: 0, q: 1 };
const wireFlat = { freq_hz: 1000, gain_db: 0, q: 1 };
const withBands = (n: number) => ({ id: "zone:1", name: "Hall", logicalOutputIds: ["logical:1"], eq: { engaged: false, bands: Array.from({ length: n }, () => ({ ...flat })) } });
const hall = withBands(10);

test("the three EQ verbs on the zones shelf; the engage payload is { id, engaged } and sends nothing when the flag does not change", () => {
  assert.equal(zv.ZONE_VERBS.setEqEngaged, "zone.set_eq_engaged");
  assert.equal(zv.ZONE_VERBS.setEqBand, "zone.set_eq_band");
  assert.equal((zv.ZONE_VERBS as Record<string, string>)["removeEqBand"], "zone.remove_eq_band");
  assert.deepEqual(zv.zoneEqEngagedPayload(hall, true), { id: "zone:1", engaged: true });
  assert.deepEqual(Object.keys(zv.zoneEqEngagedPayload(hall, true) ?? {}), ["id", "engaged"]);
  assert.equal(zv.zoneEqEngagedPayload(hall, false), null, "the flag already off: nothing sent");
  assert.equal(zv.zoneEqEngagedPayload({ ...hall, eq: { ...hall.eq, engaged: true } }, true), null);
  assert.ok(!/options\.|set_eq_engaged"|set_eq_band"|remove_eq_band"|select_mode|eq_only|DELIVERY|audio\.delivery/.test(code(helper).replace(/"zone\.(set_eq_engaged|set_eq_band|remove_eq_band)"/g, "")), "the helper names no global EQ verb, no composition mode, no delivery shelf");
});

test("the counts and the steps are the device's: 1 to 31 bands, 10 on a new zone, 1 Hz, 0.1 dB, 0.01", () => {
  assert.equal(h["ZONE_EQ_BAND_MIN"], 1);
  assert.equal(h["ZONE_EQ_BAND_MAX"], 31);
  assert.equal(h["ZONE_EQ_BAND_DEFAULT"], 10);
  assert.equal(h["ZONE_EQ_FREQ_STEP_HZ"], 1);
  assert.equal(h["ZONE_EQ_GAIN_STEP_DB"], 0.1);
  assert.equal(h["ZONE_EQ_Q_STEP"], 0.01);
  assert.equal(h["ZONE_EQ_BAND_COUNT"], undefined, "no fixed band count remains");
  assert.deepEqual(zv.flatZoneEq(), { engaged: false, bands: Array.from({ length: 10 }, () => ({ ...flat })) });
});

test("the band payload: a band the zone has, or the next one; whole Hz; in range; unchanged sends nothing", () => {
  const p = zv.zoneEqBandPayload(hall, 3, { freqHz: 250, gainDb: -2.5, q: 1.4 });
  assert.deepEqual(p, { id: "zone:1", index: 3, freq_hz: 250, gain_db: -2.5, q: 1.4 });
  assert.deepEqual(Object.keys(p ?? {}), ["id", "index", "freq_hz", "gain_db", "q"]);
  assert.equal(zv.zoneEqBandPayload(hall, 3, flat), null, "the band as it is: nothing sent");
  assert.equal(zv.zoneEqBandPayload(hall, -1, { freqHz: 250, gainDb: 0, q: 1 }), null, "index below 0");
  assert.deepEqual(zv.zoneEqBandPayload(hall, 10, { freqHz: 250, gainDb: 0, q: 1 }), { id: "zone:1", index: 10, freq_hz: 250, gain_db: 0, q: 1 }, "the next index adds a band");
  assert.equal(zv.zoneEqBandPayload(hall, 11, { freqHz: 250, gainDb: 0, q: 1 }), null, "past the next index");
  assert.equal(zv.zoneEqBandPayload(withBands(31), 31, { freqHz: 250, gainDb: 0, q: 1 }), null, "a zone at 31 takes no more");
  assert.deepEqual(zv.zoneEqBandPayload(withBands(31), 30, { freqHz: 250, gainDb: 0, q: 1 })?.index, 30, "the thirty-first band changes");
  assert.equal(zv.zoneEqBandPayload(withBands(1), 0, flat), null);
  assert.deepEqual(zv.zoneEqBandPayload(withBands(1), 0, { freqHz: 60, gainDb: 3.3, q: 0.71 }), { id: "zone:1", index: 0, freq_hz: 60, gain_db: 3.3, q: 0.71 }, "a one-band zone");
  assert.equal(zv.zoneEqBandPayload(hall, 2.5, { freqHz: 250, gainDb: 0, q: 1 }), null, "a whole index only");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 250.5, gainDb: 0, q: 1 }), null, "whole Hz only");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 19, gainDb: 0, q: 1 }), null, "freq_hz below 20");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 20001, gainDb: 0, q: 1 }), null, "freq_hz above 20000");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 250, gainDb: -15.5, q: 1 }), null, "gain_db below -15");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 250, gainDb: 15.5, q: 1 }), null, "gain_db above 15");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 250, gainDb: 0, q: 0.05 }), null, "q below 0.1");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: 250, gainDb: 0, q: 30.5 }), null, "q above 30");
  assert.equal(zv.zoneEqBandPayload(hall, 0, { freqHz: Number.NaN, gainDb: 0, q: 1 }), null);
  assert.deepEqual(zv.zoneEqBandPayload(hall, 9, { freqHz: 20, gainDb: -15, q: 0.1 }), { id: "zone:1", index: 9, freq_hz: 20, gain_db: -15, q: 0.1 }, "the edges are inside");
  assert.deepEqual(zv.zoneEqBandPayload(hall, 0, { freqHz: 20000, gainDb: 15, q: 30 }), { id: "zone:1", index: 0, freq_hz: 20000, gain_db: 15, q: 30 });
});

test("add and remove: add is the next index with a flat band, until 31; remove names one band, and the last band stays", () => {
  const add = fn<(z: typeof hall) => unknown>("zoneEqAddBandPayload");
  const remove = fn<(z: typeof hall, i: number) => unknown>("zoneEqRemoveBandPayload");
  assert.deepEqual(add(hall), { id: "zone:1", index: 10, freq_hz: 1000, gain_db: 0, q: 1 });
  assert.deepEqual(add(withBands(1)), { id: "zone:1", index: 1, freq_hz: 1000, gain_db: 0, q: 1 });
  assert.deepEqual((add(withBands(30)) as { index: number }).index, 30);
  assert.equal(add(withBands(31)), null, "a zone at 31 takes no more");
  assert.deepEqual(remove(hall, 4), { id: "zone:1", index: 4 });
  assert.deepEqual(Object.keys(remove(hall, 4) ?? {}), ["id", "index"]);
  assert.deepEqual(remove(withBands(2), 1), { id: "zone:1", index: 1 });
  assert.equal(remove(withBands(1), 0), null, "the last band stays");
  assert.equal(remove(hall, 10), null, "a band the zone does not have");
  assert.equal(remove(hall, -1), null);
  assert.equal(remove(hall, 1.5), null);
});

test("decodeZone paints the bands by count, 1 to 31; none, more than 31, or a band that is not one leaves the zone out", () => {
  const zone = (bands: unknown[]) => zv.decodeZone({ id: "zone:1", name: "Hall", logical_output_ids: ["logical:1"], eq: { engaged: true, bands } });
  for (const n of [1, 9, 10, 11, 12, 31]) {
    const z = zone(Array.from({ length: n }, () => ({ ...wireFlat })));
    assert.ok(z !== null, n + " bands decode");
    assert.equal(z.eq.bands.length, n);
    assert.equal(z.eq.engaged, true);
    assert.deepEqual(z.eq.bands[0], flat);
  }
  const twelve = zone(Array.from({ length: 12 }, (_, i) => ({ freq_hz: 100 + i, gain_db: 0.1 * i, q: 0.71 })));
  assert.deepEqual(twelve?.eq.bands[11], { freqHz: 111, gainDb: 0.1 * 11, q: 0.71 }, "the values as answered");
  assert.equal(zone([]), null, "no bands, no zone");
  assert.equal(zone(Array.from({ length: 32 }, () => ({ ...wireFlat }))), null, "thirty-two bands, no zone");
  assert.equal(zv.decodeZone({ id: "zone:1", name: "Hall", logical_output_ids: ["logical:1"] }), null, "no eq, no zone");
  assert.equal(zone([{ ...wireFlat }, { freq_hz: "x", gain_db: 0, q: 1 }]), null, "a band that is not a band, no zone");
});

test("the hook: all three ride the existing zoneVerb on audio.zones; the answer replaces that zone by id; the write-socket count stays 12", () => {
  assert.ok(/const setZoneEqEngaged = useCallback\(\s*\(payload: ZoneEqEngagedPayload\) => zoneVerb\(ZONE_VERBS\.setEqEngaged, payload, withZoneUpdated\)/.test(hook));
  assert.ok(/const setZoneEqBand = useCallback\(\s*\(payload: ZoneEqBandPayload\) => zoneVerb\(ZONE_VERBS\.setEqBand, payload, withZoneUpdated\)/.test(hook));
  assert.ok(/const removeZoneEqBand = useCallback\(\s*\(payload: ZoneEqRemoveBandPayload\) => zoneVerb\(ZONE_VERBS\.removeEqBand, payload, withZoneUpdated\)/.test(hook), "remove rides zoneVerb; the answer is the zone with the values kept");
  const block = between(hook, "const zoneVerb = useCallback(", "\n  );");
  assert.equal((block.match(/await writeRequest\(/g) ?? []).length, 1);
  assert.ok(/await writeRequest\(ZONES_SHELF, requestType, \{/.test(block), "audio.zones");
  assert.ok(!/DELIVERY_SHELF|OPTIONS_SHELF|readZones|refreshSettings/.test(block), "never audio.delivery, never audio.options, no second list, no options re-read");
  // Alarms surface home (named, lifted with that row): the count is twelve,
  // sceneVerb the last. The zone EQ verbs add no site.
  assert.equal((code(hook).match(/await writeRequest\(/g) ?? []).length, 12, "no write site for the zone EQ verbs: the twelfth is sceneVerb");
  assert.equal((code(hook).match(/"zone\.(set_eq_engaged|set_eq_band|remove_eq_band)"/g) ?? []).length, 0, "the verbs are named once, in the helper");
  assert.ok(/zoneVerb \(the three zone verbs and the three zone EQ verbs, audio\.zones\)/.test(socketPin), "the write-socket assertion names the EQ verbs on the zoneVerb site");
  assert.ok(/length, 12,/.test(socketPin), "the count is the write-socket pin's: 12, sceneVerb the last");
  assert.ok(/onRemoveEqBand=\{removeZoneEqBand\}/.test(panel), "the panel hands remove to the list");
});

test("the controls sit on the zone being edited; bands by count; add and remove; steps as kept; a band writes on release; nothing reaches the global EQ", () => {
  const l = code(list);
  // The markers are JSX comments, so the structural slices read the raw file.
  const eq = between(list, 'className="audio-zone-eq"', "{/* end audio-zone-eq */}");
  assert.ok(/onEqEngaged\(zone, /.test(eq) && /onEqBand\(zone, index, /.test(eq), "the controls hand the zone as listed to the handlers");
  assert.ok(/const payload = zoneEqEngagedPayload\(zone, engaged\);/.test(l) && /const payload = zoneEqBandPayload\(zone, index, band\);/.test(l), "payloads come from the helper, against the zone as listed");
  assert.ok(/props\.onSetEqEngaged\(/.test(l) && /props\.onSetEqBand\(/.test(l) && /props\.onRemoveEqBand\(/.test(l));
  assert.ok(/if \(payload === null\) return;/.test(between(l, "const onEqEngaged = async", "\n  };")), "an unchanged flag sends nothing");
  assert.ok(/if \(payload === null\) return;/.test(between(l, "const onEqBand = async", "\n  };")), "an unchanged or out-of-range band sends nothing");
  const add = between(l, "const onEqAddBand = async", "\n  };");
  assert.ok(/const payload = zoneEqAddBandPayload\(zone\);\s*if \(payload === null\) return;/.test(add) && /props\.onSetEqBand\(payload\)/.test(add), "add is set_eq_band at the next index, nothing at 31");
  const rem = between(l, "const onEqRemoveBand = async", "\n  };");
  assert.ok(/const payload = zoneEqRemoveBandPayload\(zone, index\);\s*if \(payload === null\) return;/.test(rem) && /props\.onRemoveEqBand\(payload\)/.test(rem), "remove names one band, never the last");
  assert.ok(/onClick=\{\(\) => void onEqAddBand\(zone\)\}/.test(eq) && /disabled=\{locked \|\| zoneEqAddBandPayload\(zone\) === null\}/.test(eq), "Add band, off at 31");
  assert.ok(/onClick=\{\(\) => void onEqRemoveBand\(zone, index\)\}/.test(eq) && /disabled=\{locked \|\| zoneEqRemoveBandPayload\(zone, index\) === null\}/.test(eq), "Remove on each band, off on the last one");
  assert.ok(/type="number"/.test(eq), "the band fields are typed numbers");
  assert.ok(/field\("freqHz", [^\n]*ZONE_EQ_FREQ_STEP_HZ\)/.test(eq) && /field\("gainDb", [^\n]*ZONE_EQ_GAIN_STEP_DB\)/.test(eq) && /field\("q", [^\n]*ZONE_EQ_Q_STEP\)/.test(eq), "1 Hz, 0.1 dB and 0.01, as the device keeps them");
  assert.ok(/zone\.eq\.bands\.map\(\(band, index\)/.test(eq), "the bands the answer carries, by count");
  assert.ok(!/ZONE_EQ_BAND_COUNT|\b10\b/.test(code(eq)), "no fixed ten");
  assert.ok(!/onInput=/.test(eq), "a band writes on release, not on each pixel");
  assert.ok(/onChange=/.test(eq));
  assert.ok(/editingId === zone\.id \?/.test(list), "the EQ sits inside the edit branch");
  assert.ok(list.indexOf('className="audio-zone-eq"') > list.indexOf("editingId === zone.id ?") && list.indexOf('className="audio-zone-eq"') < list.indexOf(") : (\n              <li key={zone.id}"), "inside the zone being edited");
  assert.ok(!/options\.|set_eq_engaged"|set_eq_band"|remove_eq_band"|selectEqMode|select_mode|eq_only|EqPanel|setEqBand\(|setEqEngaged\(/.test(l), "no global EQ verb, no composition mode, no EqPanel");
  assert.ok(!/zone|Zone/.test(code(eqPanel)), "EqPanel gains no zone verb");
});

test("the strings exist and are ASCII; the note says when the player uses the stored EQ; nothing else says it is playing", () => {
  const value = (key: string): string => {
    const m = en.match(new RegExp('"' + key.replace(/\./g, "\\.") + '":\\s*"([^"]*)"'));
    assert.ok(m !== null, key + " is in the catalogue");
    assert.ok(/^[\x20-\x7e]+$/.test(m[1]), key + " is 7-bit ASCII");
    assert.ok(!/\b[A-Z][0-9]\b/.test(m[1]), key + " carries no row id");
    return m[1];
  };
  for (const key of ["audioopt.zoneEq", "audioopt.zoneEqOn", "audioopt.zoneEqBand", "audioopt.zoneEqFreq", "audioopt.zoneEqGain", "audioopt.zoneEqQ", "audioopt.zoneEqAddBand", "audioopt.zoneEqRemoveBand"]) {
    assert.ok(!/playing|applied|live|hear/i.test(value(key)), key + " does not say the zone EQ is playing");
  }
  const note = value("audioopt.zoneEqStoredNote");
  assert.ok(!/separate|unchanged by this/i.test(note), "the note no longer says the zone EQ is apart from what is heard");
  assert.ok(/in place of the Processing stage EQ/.test(note) && /Parametric EQ/.test(note) && /only/.test(note) && /playing/.test(note), "it names when: the Parametric EQ switch on, this stored EQ on, the only such zone on the output that is playing");
});

// ---- the plugin side, when its checkout is beside this one --------------

test("the plugin's EQ requests read v + id + engaged, v + id + index + freq_hz + gain_db + q, and v + id + index; 1 to 31 bands; the zone carries eq; the three verbs are on the zones stocking", (t) => {
  const rs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.delivery.alsa", "src", "lib.rs");
  const zs = join(here, "..", "..", "..", "..", "..", "evo-device-audio", "plugins", "org.evoframework.delivery.alsa", "src", "zones.rs");
  if (!existsSync(rs) || !existsSync(zs)) {
    t.skip("plugin checkout not beside this tree");
    return;
  }
  const s = readFileSync(rs, "utf8");
  const z = readFileSync(zs, "utf8");
  const eng = between(s, "struct ZoneSetEqEngagedRequest {", "\n}");
  assert.ok(/\bid: String/.test(eng) && /engaged: bool/.test(eng));
  const band = between(s, "struct ZoneSetEqBandRequest {", "\n}");
  for (const f of ["id: String", "index: u32", "freq_hz: u32", "gain_db: f32", "q: f32"]) assert.ok(band.includes(f), f);
  const rem = between(s, "struct ZoneRemoveEqBandRequest {", "\n}");
  assert.ok(/\bid: String/.test(rem) && /index: u32/.test(rem) && !/freq_hz|gain_db|\bq:/.test(rem), "remove reads the id and the index");
  assert.ok(/pub\(crate\) const EQ_BAND_DEFAULT_COUNT: usize = 10;/.test(z), "a new zone has 10");
  assert.ok(/pub\(crate\) const EQ_BAND_MAX_COUNT: usize = 31;/.test(z) && /pub\(crate\) const EQ_BAND_MIN_COUNT: usize = 1;/.test(z), "1 to 31");
  assert.ok(/pub\(crate\) const EQ_GAIN_STEP_DB: f32 = 0\.1;/.test(z) && /pub\(crate\) const EQ_Q_STEP: f32 = 0\.01;/.test(z), "0.1 dB and 0.01");
  assert.ok(/EQ_BAND_FREQ_MIN: u32 = 20;/.test(z) && /EQ_BAND_FREQ_MAX: u32 = 20_000;/.test(z) && /EQ_BAND_GAIN_MIN_DB: f32 = -15\.0;/.test(z) && /EQ_BAND_GAIN_MAX_DB: f32 = 15\.0;/.test(z) && /EQ_BAND_Q_MIN: f32 = 0\.1;/.test(z) && /EQ_BAND_Q_MAX: f32 = 30\.0;/.test(z), "the same ranges");
  assert.ok(/pub\(crate\) eq: ZoneEq,/.test(z), "the zone carries eq");
  assert.ok(s.includes('"zone.set_eq_engaged"') && s.includes('"zone.set_eq_band"') && s.includes('"zone.remove_eq_band"'));
});
