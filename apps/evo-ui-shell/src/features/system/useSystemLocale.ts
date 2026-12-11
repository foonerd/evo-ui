// useSystemLocale - the operator's language on shelf system.locale.
//
// language.get and language.list are reads with no grant: they ride this
// hook's anonymous seed socket. language.set rides the same rule as the
// backup verbs (./power-write-socket.ts): with a stored bearer it goes out
// on a private socket that presents it (read at every handshake, rotated
// by the bearer bus, closed on unmount); with no bearer it stays on the
// seed socket. The seed socket is never given a bearer. Nothing here is
// the audio write path or the shared page socket. It never writes
// ui.locale.

import { useCallback, useEffect, useRef } from "preact/hooks";
import { WsTransport } from "../../runtime/ws-transport";
import { frameworkWsUrl } from "../../runtime/framework-transport";
import { pluginRequest } from "../../runtime/plugin-request-codec";
import { verbErrorMessage } from "../../runtime/verb-error";
import { storedBearer, onBearerChange } from "../../runtime/bearer";
import { powerWriteSocket } from "./power-write-socket";
import {
  LANGUAGE_VERBS,
  LOCALE_SHELF,
  decodeLanguageAnswer,
  decodeLanguageList,
  languagePayload,
  languageReadPayload
} from "./language";

export type LanguageResult<T> = { ok: true; value: T } | { ok: false; message: string };

export interface SystemLocaleState {
  /** language.get: the language in force. */
  getLanguage: () => Promise<LanguageResult<string>>;
  /** language.list: the tags a set would apply, in the device's order. */
  listLanguages: () => Promise<LanguageResult<string[]>>;
  /** language.set for a tag the list named; the value is the language the
   *  answer names. */
  setLanguage: (tag: string, list: ReadonlyArray<string> | null) => Promise<LanguageResult<string>>;
}

export function useSystemLocale(): SystemLocaleState {
  const seedRef = useRef<WsTransport | null>(null);
  const writeRef = useRef<WsTransport | null>(null);

  useEffect(() => {
    const off = onBearerChange(() => {
      const tx = writeRef.current;
      if (tx !== null) tx.rotateBearer();
    });
    return () => {
      off();
      const tx = writeRef.current;
      writeRef.current = null;
      if (tx !== null) void tx.close();
      const seed = seedRef.current;
      seedRef.current = null;
      if (seed !== null) void seed.close();
    };
  }, []);

  const seedTransport = useCallback((): WsTransport | null => {
    if (typeof WebSocket === "undefined") return null;
    let seed = seedRef.current;
    if (seed === null) {
      seed = new WsTransport({ url: frameworkWsUrl() });
      seedRef.current = seed;
    }
    return seed;
  }, []);

  const writeTransport = useCallback((): WsTransport | null => {
    if (powerWriteSocket(storedBearer() !== undefined) === "seed") {
      return seedTransport();
    }
    let tx = writeRef.current;
    if (tx === null) {
      // With a bearer stored, the verb never falls back to the anonymous
      // socket: no WebSocket means no socket at all.
      if (typeof WebSocket === "undefined") return null;
      tx = new WsTransport({ url: frameworkWsUrl(), bearerSource: storedBearer });
      writeRef.current = tx;
    }
    return tx;
  }, [seedTransport]);

  const getLanguage = useCallback(async (): Promise<LanguageResult<string>> => {
    const transport = seedTransport();
    if (transport === null) return { ok: false, message: "Not connected to the device." };
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, LOCALE_SHELF, LANGUAGE_VERBS.get, languageReadPayload());
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (r.error !== undefined) {
      return { ok: false, message: verbErrorMessage(r.error, "The language could not be read.") };
    }
    const language = decodeLanguageAnswer(r.value);
    if (language === null) return { ok: false, message: "The device named no language." };
    return { ok: true, value: language };
  }, [seedTransport]);

  const listLanguages = useCallback(async (): Promise<LanguageResult<string[]>> => {
    const transport = seedTransport();
    if (transport === null) return { ok: false, message: "Not connected to the device." };
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, LOCALE_SHELF, LANGUAGE_VERBS.list, languageReadPayload());
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (r.error !== undefined) {
      return { ok: false, message: verbErrorMessage(r.error, "The language list could not be read.") };
    }
    const languages = decodeLanguageList(r.value);
    if (languages === null) return { ok: false, message: "The device gave no language list." };
    return { ok: true, value: languages };
  }, [seedTransport]);

  const setLanguage = useCallback(async (
    tag: string,
    list: ReadonlyArray<string> | null
  ): Promise<LanguageResult<string>> => {
    const payload = languagePayload(tag, list);
    if (payload === null) {
      return { ok: false, message: "That language is not one the device offers." };
    }
    const transport = writeTransport();
    if (transport === null) return { ok: false, message: "Not connected to the device." };
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, LOCALE_SHELF, LANGUAGE_VERBS.set, payload);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
    if (r.error !== undefined) {
      return { ok: false, message: verbErrorMessage(r.error, "The device refused the language.") };
    }
    const language = decodeLanguageAnswer(r.value);
    if (language === null) return { ok: false, message: "The device answered with no language." };
    return { ok: true, value: language };
  }, [writeTransport]);

  return { getLanguage, listLanguages, setLanguage };
}
