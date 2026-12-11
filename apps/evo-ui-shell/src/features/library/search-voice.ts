// search-voice - the search mic's verb dispatcher.
//
// The mic beside the library search field runs the browser speech
// recognition this shell already has (runtime/input/voice.ts) with its
// default grammar, and dispatches into this: a "search ..." utterance
// runs the one search, once, through the surface's submitSearch; every
// other verb - play, pause, next, previous, stop, volume - is refused
// here, so this mic adds no voice plane anywhere else and sends nothing
// to the steward. No wire of its own.

import type { DispatchResult, Modality, Verb, VerbDispatcher } from "../../runtime/input/dispatcher";

export function searchVoiceDispatcher(onSearch: (query: string) => void): VerbDispatcher {
  return {
    dispatch(verb: Verb, _modality: Modality): Promise<DispatchResult> {
      if (verb.kind !== "search") {
        return Promise.resolve({
          ok: false,
          error: { code: "not_a_search", message: "this mic only searches the library" }
        });
      }
      const query = verb.query.trim();
      if (query.length === 0) {
        return Promise.resolve({
          ok: false,
          error: { code: "empty_search", message: "nothing to search for" }
        });
      }
      onSearch(query);
      return Promise.resolve({ ok: true });
    }
  };
}

/** The line a recognition error paints, never the bare browser code.
 *  not-allowed (and service-not-allowed) on a page that is not a secure
 *  context is the browser keeping the microphone off an insecure page; on
 *  a secure page it is the browser not allowing the microphone. Any other
 *  error names its code inside a sentence. */
export type VoiceErrorLine = {
  key: "library.voiceInsecure" | "library.voiceNotAllowed" | "library.voiceError";
  params?: { code: string };
};

export function voiceErrorLine(code: string, secureContext: boolean): VoiceErrorLine {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return secureContext ? { key: "library.voiceNotAllowed" } : { key: "library.voiceInsecure" };
  }
  return { key: "library.voiceError", params: { code } };
}
