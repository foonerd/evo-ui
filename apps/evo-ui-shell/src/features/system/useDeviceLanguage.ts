// useDeviceLanguage - the shell follows the device's language from the
// start, before Settings opens.
//
// Mounted once by the shell. Once per shell load it reads language.get
// { v: 1 } on system.locale on its own anonymous socket and closes it; it
// writes nothing - no language.set and no ui.locale. When the device answers
// a language the glass has a catalogue for, that language is the shell's
// (the ref this returns) and the screen switches to it through the
// existing locale switch. The shell's settings apply lets ui.locale switch
// the screen only while this is unknown: no answer yet, a failed read, or
// a language the glass cannot show. The Settings language row keeps its
// own reads.

import { useEffect, useRef } from "preact/hooks";
import { WsTransport } from "../../runtime/ws-transport";
import { frameworkWsUrl } from "../../runtime/framework-transport";
import { pluginRequest } from "../../runtime/plugin-request-codec";
import { isLocaleId, setLocale, type LocaleId } from "../../runtime/i18n";
import { LANGUAGE_VERBS, LOCALE_SHELF, decodeLanguageAnswer, languageReadPayload } from "./language";

export function useDeviceLanguage(): { readonly current: LocaleId | null } {
  const known = useRef<LocaleId | null>(null);

  useEffect(() => {
    if (typeof WebSocket === "undefined") return undefined;
    let cancelled = false;
    let closed = false;
    const seed = new WsTransport({ url: frameworkWsUrl() });
    const close = (): void => {
      if (closed) return;
      closed = true;
      void seed.close();
    };
    void (async () => {
      try {
        const r = await pluginRequest(seed, LOCALE_SHELF, LANGUAGE_VERBS.get, languageReadPayload());
        if (cancelled || r.error !== undefined) return;
        const tag = decodeLanguageAnswer(r.value);
        if (tag !== null && isLocaleId(tag)) {
          known.current = tag;
          setLocale(tag);
        }
      } catch {
        // Unknown: ui.locale keeps applying.
      } finally {
        close();
      }
    })();
    return () => {
      cancelled = true;
      close();
    };
  }, []);

  return known;
}
