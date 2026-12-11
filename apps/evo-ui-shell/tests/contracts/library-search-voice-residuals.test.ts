// Contract (search mic residuals): the search mic leaves nothing listening after a
// refuse or a note, and a refused microphone reads as a sentence.
//
//  1. When the glass refuses the gesture or shows a note - no speech
//     recognition, an utterance that is not a search, a verb this mic does
//     not run (play, pause, next), or a recognition error - the session
//     ends: the recogniser is stopped, the session handle is let go only
//     after that stop, and the mic button is idle. An idle mic is a stopped
//     session; no hot mic is left running. A status from a session the
//     operator already stopped paints nothing.
//  2. not-allowed (and service-not-allowed) paints an operator-facing line,
//     never the bare browser code: on a page that is not a secure context
//     the line says the page is not secure (https), so the browser keeps
//     the microphone off; on a secure page it says the browser did not
//     allow the microphone. Any other error names its code inside a
//     sentence. Nothing grants the kiosk a microphone here.
// Run:
//   node --experimental-strip-types --test tests/contracts/library-search-voice-residuals.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { startVoiceInput, type VoiceStatus } from "../../src/runtime/input/voice.ts";
import * as sv from "../../src/features/library/search-voice.ts";
import { en } from "../../src/locales/en.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "src");
const surface = readFileSync(join(root, "features", "library", "LibrarySurface.tsx"), "utf8");
const helper = readFileSync(join(root, "features", "library", "search-voice.ts"), "utf8");
const code = (s: string): string => s.replace(/^\s*\/\/[^\n]*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

function between(src: string, start: string, end: string): string {
  const a = src.indexOf(start);
  assert.ok(a >= 0, "missing " + start);
  const b = src.indexOf(end, a);
  assert.ok(b > a, "missing " + end);
  return src.slice(a, b);
}

const errorLine = (): ((code: string, secure: boolean) => { key: string; params?: Record<string, string> }) => {
  const f = (sv as unknown as Record<string, unknown>)["voiceErrorLine"];
  assert.equal(typeof f, "function", "search-voice exports voiceErrorLine");
  return f as (code: string, secure: boolean) => { key: string; params?: Record<string, string> };
};

// A recogniser that records what the glass asks of it.
class FakeRecognizer {
  static last: FakeRecognizer | null = null;
  continuous = false;
  interimResults = false;
  lang = "";
  starts = 0;
  stops = 0;
  onstart: ((ev: Event) => unknown) | null = null;
  onend: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: { error?: string }) => unknown) | null = null;
  onresult: ((ev: unknown) => unknown) | null = null;
  constructor() {
    FakeRecognizer.last = this;
  }
  start(): void {
    this.starts += 1;
  }
  stop(): void {
    this.stops += 1;
  }
}

function withWindow<T>(fn: () => T): T {
  const g = globalThis as unknown as Record<string, unknown>;
  const had = "window" in g;
  const prev = g["window"];
  g["window"] = { navigator: { language: "en" }, SpeechRecognition: FakeRecognizer, isSecureContext: true };
  try {
    return fn();
  } finally {
    if (had) g["window"] = prev;
    else delete g["window"];
  }
}

const noDispatch = { dispatch: () => Promise.resolve({ ok: true as const }) };

test("the recogniser restarts on end unless the session was stopped: a session left running after an error is a hot mic", () => {
  withWindow(() => {
    const seen: VoiceStatus[] = [];
    startVoiceInput(noDispatch, (s) => seen.push(s));
    const rec = FakeRecognizer.last!;
    rec.onerror?.({ error: "not-allowed" });
    rec.onend?.(new Event("end"));
    assert.equal(rec.starts, 2, "without a stop the recogniser starts again");
  });
  withWindow(() => {
    let session: { stop(): void } | null = null;
    const seen: VoiceStatus[] = [];
    session = startVoiceInput(noDispatch, (s) => {
      seen.push(s);
      if (s.kind === "error") session?.stop();
    });
    const rec = FakeRecognizer.last!;
    rec.onerror?.({ error: "not-allowed" });
    rec.onend?.(new Event("end"));
    assert.equal(rec.starts, 1, "stopped on the error: nothing starts again");
    assert.equal(rec.stops, 1);
    assert.equal(seen[seen.length - 1]?.kind, "stopped", "the session ends stopped");
  });
});

test("a refuse or a note ends the session: the recogniser is stopped before the handle is let go, and the mic is idle", () => {
  const toggle = between(code(surface), "const onToggleVoice = useCallback(", "}, [onVoiceSearch, stopVoice]);");
  const end = between(toggle, "const endWith = (text: string): void => {", "\n    };");
  assert.ok(/ended = true;/.test(end), "the session is marked ended");
  assert.ok(/if \(session !== null\) session\.stop\(\);/.test(end), "the recogniser is stopped");
  assert.ok(end.indexOf("session.stop()") < end.indexOf("voiceSession.current = null"), "stopped before the handle is let go");
  assert.ok(/if \(voiceSession\.current === session\) voiceSession\.current = null;/.test(end), "only this session's handle");
  assert.ok(/setVoiceState\(\{ kind: "note", text \}\);/.test(end), "the note, with the mic idle");
  for (const [what, re] of [
    ["unsupported", /status\.kind === "unsupported"\) \{\s*endWith\(t\("library\.voiceUnsupported"\)\);/],
    ["no match", /status\.kind === "no_match"\) \{\s*endWith\(t\("library\.voiceNoMatch", \{ text: status\.text \}\)\);/],
    ["a verb this mic does not run", /status\.kind === "dispatched" && status\.verb\.kind !== "search"\) \{\s*endWith\(t\("library\.voiceHint"\)\);/],
    ["an error", /status\.kind === "error"\) \{\s*const line = voiceErrorLine\(status\.message, window\.isSecureContext\);\s*endWith\(t\(line\.key, line\.params\)\);/]
  ] as const) {
    assert.ok(re.test(toggle), what + " ends the session through endWith");
  }
  assert.ok(/if \(ended\) \{\s*session\.stop\(\);\s*\} else \{\s*voiceSession\.current = session;\s*\}/.test(toggle), "a session that ended while it started is stopped, never kept");
  assert.ok(/if \(voiceSession\.current !== session && session !== null && !ended\) return;/.test(toggle), "a stopped session's late status paints nothing");
  assert.ok(/if \(!ended\) setVoiceState\(\{ kind: "listening" \}\);/.test(toggle), "an ended session never shows listening");
  const nulls = (code(surface).match(/voiceSession\.current = null/g) ?? []).length;
  assert.equal(nulls, 3, "the handle is let go only by stopVoice, endWith, and the stopped status");
  const stop = between(code(surface), "const stopVoice = useCallback(() => {", "}, []);");
  assert.ok(stop.indexOf("voiceSession.current?.stop()") < stop.indexOf("voiceSession.current = null"), "stopVoice stops before it lets go");
});

test("not-allowed reads as a sentence: insecure page, or a browser that did not allow the microphone; another error names its code in a sentence", () => {
  const line = errorLine();
  assert.deepEqual(line("not-allowed", false), { key: "library.voiceInsecure" });
  assert.deepEqual(line("service-not-allowed", false), { key: "library.voiceInsecure" });
  assert.deepEqual(line("not-allowed", true), { key: "library.voiceNotAllowed" });
  assert.deepEqual(line("service-not-allowed", true), { key: "library.voiceNotAllowed" });
  assert.deepEqual(line("network", true), { key: "library.voiceError", params: { code: "network" } });
  assert.deepEqual(line("audio-capture", false), { key: "library.voiceError", params: { code: "audio-capture" } });
  const insecure = (en as Record<string, string>)["library.voiceInsecure"];
  const notAllowed = (en as Record<string, string>)["library.voiceNotAllowed"];
  const other = (en as Record<string, string>)["library.voiceError"];
  for (const [k, v] of [["library.voiceInsecure", insecure], ["library.voiceNotAllowed", notAllowed], ["library.voiceError", other]] as const) {
    assert.ok(typeof v === "string" && /^[\x20-\x7e]+$/.test(v), k + " is ASCII");
    assert.ok(!/not-allowed|service-not-allowed/.test(v), k + " is not the bare browser code");
    assert.ok(!/\b[A-Z][0-9]\b/.test(v), k + " carries no row id");
  }
  assert.ok(/secure/i.test(insecure) && /https/.test(insecure), "the insecure line says the page is not secure");
  assert.ok(/microphone/i.test(notAllowed) && /allow/i.test(notAllowed), "the not-allowed line says the microphone was not allowed");
  assert.ok(/\{code\}/.test(other), "another error names its code");
  assert.ok(!/setVoiceState\(\{ kind: "note", text: status\.message \}\)/.test(surface), "a browser code is never painted as it is");
});

test("nothing here grants a microphone: no getUserMedia, no kiosk flag, no permission request", () => {
  for (const [name, s] of [["surface", code(surface)], ["helper", code(helper)]] as const) {
    assert.ok(!/getUserMedia|permissions\.query|permissions\.request|kiosk/i.test(s), name + " grants nothing");
  }
});
