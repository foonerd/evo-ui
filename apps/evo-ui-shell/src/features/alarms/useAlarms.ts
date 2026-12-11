// useAlarms - the wake-up alarm (shelf audio.alarm) and the sleep timer
// (options.*_sleep_timer on shelf audio.options) for the Alarms surface,
// their one home.
//
// Sockets:
//  - alarm.get and options.get_sleep_timer are reads. They ride this
//    hook's own anonymous socket, which is never given a bearer.
//  - alarm.set, alarm.clear and options.set_sleep_timer are writes. They
//    ride the same rule as the backup, timezone and updater writes
//    (../system/power-write-socket.ts): with a stored bearer, a private
//    socket that presents it (read at every handshake, rotated by the
//    bearer bus); with none, the anonymous socket. They are not the audio
//    write path.
// Both sockets open on first use and close on unmount.
//
// On open each is read once. The alarm on screen is what alarm.get
// answered, then what a set answered, or none after a clear answered ok.
// The timer is painted from options.get_sleep_timer only, never from the
// settings: a waiting timer counts down here a second at a time from the
// device's seconds_remaining and is read once more when the count reaches
// 0; after an arm or a cancel answered ok it is read once. Nothing else
// polls.

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { WsTransport } from "../../runtime/ws-transport";
import { frameworkWsUrl } from "../../runtime/framework-transport";
import { pluginRequest } from "../../runtime/plugin-request-codec";
import { verbErrorMessage } from "../../runtime/verb-error";
import { storedBearer, onBearerChange } from "../../runtime/bearer";
import { t } from "../../runtime/i18n";
import { powerWriteSocket } from "../system/power-write-socket";
import {
  ALARM_READ_PAYLOAD,
  ALARM_SHELF,
  ALARM_VERBS,
  decodeAlarmAnswer,
  decodeAlarmCleared,
  decodeAlarmRead,
  type Alarm,
  type AlarmSetPayload
} from "./alarm";
import {
  SLEEP_TIMER_READ_PAYLOAD,
  SLEEP_TIMER_SHELF,
  SLEEP_TIMER_VERBS,
  decodeSleepTimer,
  sleepTimerPayload,
  type SleepTimerState
} from "./sleep-timer";

export type AlarmsResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; subclass: string | null };

export interface AlarmsState {
  /** The alarm on screen; meaningful once alarmRead is true. */
  alarm: Alarm | null;
  /** alarm.get has answered. */
  alarmRead: boolean;
  /** Why the alarm could not be read, or null. */
  alarmReadError: string | null;
  /** The timer as last read; null until the first read lands. */
  sleep: SleepTimerState | null;
  /** Why the timer could not be read, or null. */
  sleepReadError: string | null;
  /** The local countdown to the fade while the timer waits, else null. */
  remaining: number | null;
  setAlarm: (payload: AlarmSetPayload) => Promise<AlarmsResult<Alarm>>;
  clearAlarm: () => Promise<AlarmsResult<true>>;
  setSleepTimer: (seconds: number, fadeMs: number) => Promise<AlarmsResult<true>>;
}

export function useAlarms(): AlarmsState {
  const [alarm, setAlarmState] = useState<Alarm | null>(null);
  const [alarmRead, setAlarmRead] = useState<boolean>(false);
  const [alarmReadError, setAlarmReadError] = useState<string | null>(null);
  const [sleep, setSleep] = useState<SleepTimerState | null>(null);
  const [sleepReadError, setSleepReadError] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const alive = useRef(true);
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

  const readAlarm = useCallback(async (): Promise<void> => {
    const seed = seedTransport();
    if (seed === null) {
      setAlarmReadError(t("alarms.notConnected"));
      return;
    }
    try {
      const r = await pluginRequest(seed, ALARM_SHELF, ALARM_VERBS.get, ALARM_READ_PAYLOAD);
      if (!alive.current) return;
      if (r.error !== undefined) {
        setAlarmReadError(verbErrorMessage(r.error, t("alarms.readFailed")));
        return;
      }
      const answered = decodeAlarmRead(r.value);
      if (answered === null) {
        setAlarmReadError(t("alarms.readFailed"));
        return;
      }
      setAlarmState(answered.alarm);
      setAlarmRead(true);
      setAlarmReadError(null);
    } catch (err) {
      if (alive.current) setAlarmReadError(err instanceof Error ? err.message : String(err));
    }
  }, [seedTransport]);

  const readSleepTimer = useCallback(async (): Promise<void> => {
    const seed = seedTransport();
    if (seed === null) {
      setSleepReadError(t("alarms.notConnected"));
      return;
    }
    try {
      const r = await pluginRequest(seed, SLEEP_TIMER_SHELF, SLEEP_TIMER_VERBS.get, SLEEP_TIMER_READ_PAYLOAD);
      if (!alive.current) return;
      if (r.error !== undefined) {
        setSleepReadError(verbErrorMessage(r.error, t("alarms.readFailed")));
        return;
      }
      const state = decodeSleepTimer(r.value);
      if (state === null) {
        setSleepReadError(t("alarms.readFailed"));
        return;
      }
      setSleep(state);
      setSleepReadError(null);
    } catch (err) {
      if (alive.current) setSleepReadError(err instanceof Error ? err.message : String(err));
    }
  }, [seedTransport]);

  // The alarm writes: one site on audio.alarm, the versioned envelope
  // around the helper's payload, the answer decoded by the verb's own
  // decoder.
  const alarmVerb = useCallback(async <T,>(
    requestType: string,
    payload: AlarmSetPayload | Record<string, never>,
    decode: (raw: unknown) => T | null
  ): Promise<AlarmsResult<T>> => {
    const transport = writeTransport();
    if (transport === null) return { ok: false, message: t("alarms.notConnected"), subclass: null };
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, ALARM_SHELF, requestType, {
        v: 1,
        ...payload
      });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("alarms.refused")),
        subclass: r.error.subclass ?? null
      };
    }
    const value = decode(r.value);
    if (value === null) return { ok: false, message: t("alarms.alarm.notUnderstood"), subclass: null };
    return { ok: true, value };
  }, [writeTransport]);

  const setAlarm = useCallback(async (payload: AlarmSetPayload): Promise<AlarmsResult<Alarm>> => {
    const r = await alarmVerb(ALARM_VERBS.set, payload, decodeAlarmAnswer);
    if (r.ok) setAlarmState(r.value);
    return r;
  }, [alarmVerb]);

  const clearAlarm = useCallback(async (): Promise<AlarmsResult<true>> => {
    const r = await alarmVerb(ALARM_VERBS.clear, {}, decodeAlarmCleared);
    if (r.ok) setAlarmState(null);
    return r;
  }, [alarmVerb]);

  // The sleep timer write: one site on audio.options, { v, seconds,
  // fade_ms }. A non-whole or negative number sends nothing.
  const setSleepTimer = useCallback(async (seconds: number, fadeMs: number): Promise<AlarmsResult<true>> => {
    const payload = sleepTimerPayload(seconds, fadeMs);
    if (payload === null) {
      return { ok: false, message: t("alarms.sleep.badNumbers"), subclass: null };
    }
    const transport = writeTransport();
    if (transport === null) return { ok: false, message: t("alarms.notConnected"), subclass: null };
    let r: Awaited<ReturnType<typeof pluginRequest>>;
    try {
      r = await pluginRequest(transport, SLEEP_TIMER_SHELF, SLEEP_TIMER_VERBS.set, {
        v: 1,
        ...payload
      });
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err), subclass: null };
    }
    if (r.error !== undefined) {
      return {
        ok: false,
        message: verbErrorMessage(r.error, t("alarms.refused")),
        subclass: r.error.subclass ?? null
      };
    }
    // The set answers only ok; what the timer now is comes from one read.
    void readSleepTimer();
    return { ok: true, value: true };
  }, [writeTransport, readSleepTimer]);

  useEffect(() => {
    alive.current = true;
    const off = onBearerChange(() => {
      const tx = writeRef.current;
      if (tx !== null) tx.rotateBearer();
    });
    void readAlarm();
    void readSleepTimer();
    return () => {
      alive.current = false;
      off();
      const tx = writeRef.current;
      writeRef.current = null;
      if (tx !== null) void tx.close();
      const seed = seedRef.current;
      seedRef.current = null;
      if (seed !== null) void seed.close();
    };
  }, []);

  // The countdown: a waiting timer counts down here from the device's
  // seconds_remaining, a second at a time, and is read once more at 0.
  useEffect(() => {
    if (sleep === null || !sleep.armed || sleep.phase !== "waiting") {
      setRemaining(null);
      return undefined;
    }
    let left = sleep.secondsRemaining;
    setRemaining(left);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = (): void => {
      timer = null;
      if (!alive.current) return;
      left -= 1;
      if (left > 0) {
        setRemaining(left);
        timer = setTimeout(tick, 1000);
        return;
      }
      setRemaining(0);
      void readSleepTimer();
    };
    timer = setTimeout(tick, 1000);
    return () => {
      if (timer !== null) clearTimeout(timer);
    };
  }, [sleep, readSleepTimer]);

  return { alarm, alarmRead, alarmReadError, sleep, sleepReadError, remaining, setAlarm, clearAlarm, setSleepTimer };
}
