// useReceiverAirplay - the AirPlay receiver switch on shelf audio.receiver.
//
// Sockets:
//  - The read (receiver.airplay.get_state, no scope) and the
//    audio_receiver_airplay subject ride the shared page socket through the
//    one subject factory. That socket is never given a bearer.
//  - enable / disable gate at write:network_admin and ride the same rule
//    as the power and backup writes (../system/power-write-socket.ts):
//    with a stored bearer, a private socket that presents it (read at
//    every handshake, rotated by the bearer bus, closed on unmount); with
//    none, this hook's own anonymous socket.
// One press is one send. The password, when there is one, goes only into
// that send's payload: this hook keeps no copy and logs nothing. The
// answer is what the glass paints; the subject carries the later steps.

import { useCallback, useEffect, useRef } from "preact/hooks";
import { WsTransport } from "../../runtime/ws-transport";
import { frameworkWsUrl } from "../../runtime/framework-transport";
import { pluginRequest } from "../../runtime/plugin-request-codec";
import { verbErrorMessage } from "../../runtime/verb-error";
import { storedBearer, onBearerChange } from "../../runtime/bearer";
import { useShelfSubject, type SubjectConnectionState } from "../../runtime/use-shelf-subject";
import { t } from "../../runtime/i18n";
import { powerWriteSocket } from "../system/power-write-socket";
import {
  AIRPLAY_DISABLE_PAYLOAD,
  AIRPLAY_SHELF,
  AIRPLAY_VERBS,
  airplayEnablePayload,
  decodeAirplayAnswer,
  decodeAirplayHappening,
  type AirplayState
} from "./receiver-airplay";

export type ReceiverAirplayResult =
  | { ok: true }
  | { ok: false; message: string; subclass: string | null };

export interface ReceiverAirplay {
  connection: SubjectConnectionState;
  /** What the device reported; null until the read lands. */
  state: AirplayState | null;
  /** Turn the receiver on (with the password typed, empty for open) or
   *  off. One send. */
  setEnabled: (next: boolean, password: string) => Promise<ReceiverAirplayResult>;
}

const MESSAGES = {
  wsUnavailable: () => t("collection.wsUnavailable"),
  notConnected: () => t("cast.airplay.notConnected"),
  noResponse: (n: number, detail: string) => t("cast.airplay.noResponse", { n, detail }),
  refused: () => t("cast.airplay.refused")
};

export function useReceiverAirplay(): ReceiverAirplay {
  const subject = useShelfSubject<AirplayState>({
    shelf: AIRPLAY_SHELF,
    readRequestType: AIRPLAY_VERBS.getState,
    decodeRead: decodeAirplayAnswer,
    decodeHappening: decodeAirplayHappening,
    messages: MESSAGES
  });
  const { connection, state, setState } = subject;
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
      // With a bearer stored, the write never falls back to the anonymous
      // socket: no WebSocket means no socket at all.
      if (typeof WebSocket === "undefined") return null;
      tx = new WsTransport({ url: frameworkWsUrl(), bearerSource: storedBearer });
      writeRef.current = tx;
    }
    return tx;
  }, [seedTransport]);

  const setEnabled = useCallback(async (next: boolean, password: string): Promise<ReceiverAirplayResult> => {
    const payload = next ? airplayEnablePayload(password) : AIRPLAY_DISABLE_PAYLOAD;
    if (payload === null) {
      return { ok: false, message: t("cast.airplay.passwordRule"), subclass: null };
    }
    const transport = writeTransport();
    if (transport === null) {
      return { ok: false, message: t("cast.airplay.notConnected"), subclass: null };
    }
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, AIRPLAY_SHELF, next ? AIRPLAY_VERBS.enable : AIRPLAY_VERBS.disable, payload);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("cast.airplay.refused")),
        subclass: r.error.subclass ?? null
      };
    }
    const decoded = decodeAirplayAnswer(r.value);
    if (decoded !== null) setState(decoded);
    return { ok: true };
  }, [writeTransport, setState]);

  return { connection, state, setEnabled };
}
