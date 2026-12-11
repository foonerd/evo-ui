// useReceiverBluetooth - the Bluetooth sink on shelf audio.receiver.
//
// Sockets:
//  - The read (receiver.bluetooth.get_state, no scope) and the
//    audio_receiver_bluetooth subject ride the shared page socket through
//    the one subject factory. That socket is never given a bearer.
//  - enable, disable, start_pairing, stop_pairing and forget_device gate at
//    write:network_admin and ride the same rule as the power and backup
//    writes (../system/power-write-socket.ts): with a stored bearer, a
//    private socket that presents it (read at every handshake, rotated by
//    the bearer bus, closed on unmount); with none, this hook's own
//    anonymous socket.
// One press is one send, through the one write site. The answer is what
// the glass paints; the subject carries the later steps (a window that
// closes on its own, a phone that connects or starts to play).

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
  BT_PAYLOAD,
  BT_SHELF,
  BT_START_PAIRING_PAYLOAD,
  BT_VERBS,
  decodeBluetoothAnswer,
  decodeBluetoothHappening,
  forgetDevicePayload,
  type BluetoothState
} from "./receiver-bluetooth";

export type ReceiverBluetoothResult =
  | { ok: true }
  | { ok: false; message: string; subclass: string | null };

export interface ReceiverBluetooth {
  connection: SubjectConnectionState;
  /** What the device reported; null until the read lands. */
  state: BluetoothState | null;
  setEnabled: (next: boolean) => Promise<ReceiverBluetoothResult>;
  startPairing: () => Promise<ReceiverBluetoothResult>;
  stopPairing: () => Promise<ReceiverBluetoothResult>;
  forgetDevice: (address: string) => Promise<ReceiverBluetoothResult>;
}

const MESSAGES = {
  wsUnavailable: () => t("collection.wsUnavailable"),
  notConnected: () => t("cast.bluetooth.notConnected"),
  noResponse: (n: number, detail: string) => t("cast.bluetooth.noResponse", { n, detail }),
  refused: () => t("cast.bluetooth.refused")
};

export function useReceiverBluetooth(): ReceiverBluetooth {
  const subject = useShelfSubject<BluetoothState>({
    shelf: BT_SHELF,
    readRequestType: BT_VERBS.getState,
    decodeRead: decodeBluetoothAnswer,
    decodeHappening: decodeBluetoothHappening,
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
      // With a bearer stored, a write never falls back to the anonymous
      // socket: no WebSocket means no socket at all.
      if (typeof WebSocket === "undefined") return null;
      tx = new WsTransport({ url: frameworkWsUrl(), bearerSource: storedBearer });
      writeRef.current = tx;
    }
    return tx;
  }, [seedTransport]);

  // The one write site.
  const send = useCallback(async (verb: string, payload: Record<string, unknown>): Promise<ReceiverBluetoothResult> => {
    const transport = writeTransport();
    if (transport === null) {
      return { ok: false, message: t("cast.bluetooth.notConnected"), subclass: null };
    }
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, BT_SHELF, verb, payload);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("cast.bluetooth.refused")),
        subclass: r.error.subclass ?? null
      };
    }
    const decoded = decodeBluetoothAnswer(r.value);
    if (decoded !== null) setState(decoded);
    return { ok: true };
  }, [writeTransport, setState]);

  const setEnabled = useCallback(async (next: boolean): Promise<ReceiverBluetoothResult> => {
    return await send(next ? BT_VERBS.enable : BT_VERBS.disable, BT_PAYLOAD);
  }, [send]);

  const startPairing = useCallback(async (): Promise<ReceiverBluetoothResult> => {
    return await send(BT_VERBS.startPairing, BT_START_PAIRING_PAYLOAD);
  }, [send]);

  const stopPairing = useCallback(async (): Promise<ReceiverBluetoothResult> => {
    return await send(BT_VERBS.stopPairing, BT_PAYLOAD);
  }, [send]);

  const forgetDevice = useCallback(async (address: string): Promise<ReceiverBluetoothResult> => {
    const payload = forgetDevicePayload(address, state);
    if (payload === null) {
      return { ok: false, message: t("cast.bluetooth.forgetUnknown"), subclass: null };
    }
    return await send(BT_VERBS.forgetDevice, payload);
  }, [send, state]);

  return { connection, state, setEnabled, startPairing, stopPairing, forgetDevice };
}
