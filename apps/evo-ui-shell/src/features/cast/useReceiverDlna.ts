// useReceiverDlna - the DLNA / UPnP renderer switch on shelf audio.receiver.
//
// Sockets:
//  - The read (receiver.dlna.get_state, no capability) and the
//    audio_receiver_dlna subject ride the shared page socket through the
//    one subject factory. That socket is never given a bearer.
//  - enable / disable gate at write:network_admin and ride the same rule
//    as the power and backup writes (../system/power-write-socket.ts):
//    with a stored bearer, a private socket that presents it (read at
//    every handshake, rotated by the bearer bus, closed on unmount); with
//    none, this hook's own anonymous socket. A sitting the owner proves
//    is bound to the identity that proved it, so the write goes out as
//    that identity.
// One press is one send. The answer is what the glass paints; the
// subject carries the later steps (starting, then advertising).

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
  RECEIVER_DLNA_PAYLOAD,
  RECEIVER_DLNA_VERBS,
  RECEIVER_SHELF,
  decodeReceiverDlnaAnswer,
  decodeReceiverDlnaHappening,
  receiverDlnaVerbFor,
  type ReceiverDlnaState
} from "./receiver-dlna";

export type ReceiverDlnaResult =
  | { ok: true }
  | { ok: false; message: string; subclass: string | null };

export interface ReceiverDlna {
  connection: SubjectConnectionState;
  /** What the device reported; null until the read lands. */
  state: ReceiverDlnaState | null;
  /** Turn the renderer on (true) or off (false). One send. */
  setEnabled: (next: boolean) => Promise<ReceiverDlnaResult>;
}

const MESSAGES = {
  wsUnavailable: () => t("collection.wsUnavailable"),
  notConnected: () => t("cast.dlna.notConnected"),
  noResponse: (n: number, detail: string) => t("cast.dlna.noResponse", { n, detail }),
  refused: () => t("cast.dlna.refused")
};

export function useReceiverDlna(): ReceiverDlna {
  const subject = useShelfSubject<ReceiverDlnaState>({
    shelf: RECEIVER_SHELF,
    readRequestType: RECEIVER_DLNA_VERBS.getState,
    decodeRead: decodeReceiverDlnaAnswer,
    decodeHappening: decodeReceiverDlnaHappening,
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

  const setEnabled = useCallback(async (next: boolean): Promise<ReceiverDlnaResult> => {
    const transport = writeTransport();
    if (transport === null) {
      return { ok: false, message: t("cast.dlna.notConnected"), subclass: null };
    }
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, RECEIVER_SHELF, receiverDlnaVerbFor(!next), RECEIVER_DLNA_PAYLOAD);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("cast.dlna.refused")),
        subclass: r.error.subclass ?? null
      };
    }
    const decoded = decodeReceiverDlnaAnswer(r.value);
    if (decoded !== null) setState(decoded);
    return { ok: true };
  }, [writeTransport, setState]);

  return { connection, state, setEnabled };
}
