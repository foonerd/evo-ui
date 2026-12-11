// useSystemUpdater - the device's in-app updater on shelf system.updater.
//
// Sockets:
//  - updater.status and updater.history are reads. They ride this hook's
//    own anonymous socket, which is never given a bearer.
//  - updater.check, updater.apply and updater.channel.set are writes at
//    system_admin and ride
//    the same rule as the power and backup writes
//    (../system/power-write-socket.ts): with a stored bearer, a private
//    socket that presents it (read at every handshake, rotated by the
//    bearer bus); with none, the anonymous socket.
// Both sockets open on first use and close on unmount.
//
// One press is one send, and nothing is sent while a send is in flight.
// A start the device accepts is followed by reading the status every
// POLL_MS until the run settles (the updater publishes no subject), at
// most POLL_LIMIT reads; a settled run reads the history again. A start
// the device refuses is shown and nothing is read again. An apply
// restarts the player, so a read that fails while it runs is read again.

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { WsTransport } from "../../runtime/ws-transport";
import { frameworkWsUrl } from "../../runtime/framework-transport";
import { pluginRequest } from "../../runtime/plugin-request-codec";
import { verbErrorMessage } from "../../runtime/verb-error";
import { storedBearer, onBearerChange } from "../../runtime/bearer";
import { t } from "../../runtime/i18n";
import { powerWriteSocket } from "../system/power-write-socket";
import {
  POLL_LIMIT,
  POLL_MS,
  UPDATER_PAYLOAD,
  UPDATER_SHELF,
  UPDATER_VERBS,
  applyPayload,
  channelSetPayload,
  decodeHistory,
  decodeStartAnswer,
  decodeUpdaterStatus,
  historyPayload,
  isUpdaterRunning,
  type HistoryEntry,
  type OfferedItem,
  type UpdaterError,
  type UpdaterStatus
} from "./updater";

export type UpdaterSendResult =
  | { ok: true }
  | { ok: false; message: string; subclass: string | null };

export interface SystemUpdater {
  /** What the device last reported; null until the first read lands. */
  status: UpdaterStatus | null;
  /** The last runs, newest first; null until read. */
  history: HistoryEntry[] | null;
  /** Why the last status read failed, or null. */
  readError: string | null;
  /** A send is in flight. */
  busy: boolean;
  /** A run the glass started is being read until it settles. */
  polling: boolean;
  /** The reads stopped before the run settled. */
  stalled: boolean;
  check: () => Promise<UpdaterSendResult>;
  apply: (item: OfferedItem) => Promise<UpdaterSendResult>;
  /** Record a channel the device names (not the one in force). */
  setChannel: (channel: string, current: string | null) => Promise<UpdaterSendResult>;
}

function refusalLine(e: UpdaterError): string {
  return e.detail !== null
    ? t("update.updater.refused", { detail: e.detail, code: e.code })
    : t("update.updater.refusedCode", { code: e.code });
}

export function useSystemUpdater(): SystemUpdater {
  const [status, setStatus] = useState<UpdaterStatus | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [polling, setPolling] = useState(false);
  const [stalled, setStalled] = useState(false);
  const busyRef = useRef(false);
  const alive = useRef(true);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seedRef = useRef<WsTransport | null>(null);
  const writeRef = useRef<WsTransport | null>(null);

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

  const readStatus = useCallback(async (): Promise<UpdaterStatus | null> => {
    const seed = seedTransport();
    if (seed === null) {
      setReadError(t("update.updater.notConnected"));
      return null;
    }
    try {
      const r = await pluginRequest(seed, UPDATER_SHELF, UPDATER_VERBS.status, UPDATER_PAYLOAD);
      if (!alive.current) return null;
      if (r.error !== undefined) {
        setReadError(verbErrorMessage(r.error, t("update.updater.readFailed")));
        return null;
      }
      const s = decodeUpdaterStatus(r.value);
      if (s === null) {
        setReadError(t("update.updater.readFailed"));
        return null;
      }
      setReadError(null);
      setStatus(s);
      return s;
    } catch (err) {
      if (alive.current) setReadError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [seedTransport]);

  const readHistory = useCallback(async (): Promise<void> => {
    const seed = seedTransport();
    if (seed === null) return;
    try {
      const r = await pluginRequest(seed, UPDATER_SHELF, UPDATER_VERBS.history, historyPayload());
      if (!alive.current || r.error !== undefined) return;
      const h = decodeHistory(r.value);
      if (h !== null) setHistory(h);
    } catch {
      // The history keeps what it last showed.
    }
  }, [seedTransport]);

  const startPolling = useCallback((): void => {
    if (pollTimer.current !== null) clearTimeout(pollTimer.current);
    let reads = 0;
    setPolling(true);
    setStalled(false);
    const tick = async (): Promise<void> => {
      pollTimer.current = null;
      if (!alive.current) return;
      reads += 1;
      const s = await readStatus();
      if (!alive.current) return;
      if (s !== null && !isUpdaterRunning(s.state)) {
        setPolling(false);
        void readHistory();
        return;
      }
      if (reads >= POLL_LIMIT) {
        setPolling(false);
        setStalled(true);
        return;
      }
      pollTimer.current = setTimeout(() => void tick(), POLL_MS);
    };
    pollTimer.current = setTimeout(() => void tick(), POLL_MS);
  }, [readStatus, readHistory]);

  const send = useCallback(async (verb: string, payload: Record<string, unknown>): Promise<UpdaterSendResult> => {
    if (busyRef.current) return { ok: false, message: t("update.updater.inFlight"), subclass: null };
    const transport = writeTransport();
    if (transport === null) {
      return { ok: false, message: t("update.updater.notConnected"), subclass: null };
    }
    busyRef.current = true;
    setBusy(true);
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, UPDATER_SHELF, verb, payload);
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("update.updater.refusedPlain")),
        subclass: r.error.subclass ?? null
      };
    }
    const answer = decodeStartAnswer(r.value);
    if (answer === null) {
      return { ok: false, message: t("update.updater.notUnderstood"), subclass: null };
    }
    if (!answer.accepted) {
      return { ok: false, message: refusalLine(answer.error), subclass: null };
    }
    startPolling();
    return { ok: true };
  }, [writeTransport, startPolling]);

  const check = useCallback(async (): Promise<UpdaterSendResult> => {
    return await send(UPDATER_VERBS.check, UPDATER_PAYLOAD);
  }, [send]);

  const apply = useCallback(async (item: OfferedItem): Promise<UpdaterSendResult> => {
    return await send(UPDATER_VERBS.apply, applyPayload(item.component, item.availableVersion));
  }, [send]);

  const setChannel = useCallback(async (channel: string, current: string | null): Promise<UpdaterSendResult> => {
    const payload = channelSetPayload(channel, current);
    if (payload === null) {
      return { ok: false, message: t("update.updater.channelSame"), subclass: null };
    }
    return await send(UPDATER_VERBS.channelSet, payload);
  }, [send]);

  useEffect(() => {
    alive.current = true;
    const off = onBearerChange(() => {
      const tx = writeRef.current;
      if (tx !== null) tx.rotateBearer();
    });
    void readStatus().then((s) => {
      // A run already in flight when the view opens is read until it
      // settles too.
      if (s !== null && isUpdaterRunning(s.state)) startPolling();
    });
    void readHistory();
    return () => {
      alive.current = false;
      off();
      if (pollTimer.current !== null) clearTimeout(pollTimer.current);
      pollTimer.current = null;
      const tx = writeRef.current;
      writeRef.current = null;
      if (tx !== null) void tx.close();
      const seed = seedRef.current;
      seedRef.current = null;
      if (seed !== null) void seed.close();
    };
  }, []);

  return { status, history, readError, busy, polling, stalled, check, apply, setChannel };
}
