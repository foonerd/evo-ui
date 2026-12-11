// AlarmsSurface - the Alarms view (nav.alarm), the one place the operator
// sees and edits the wake-up alarm and the sleep timer.
//
// On open the alarm and the timer are each read once (useAlarms). Until a
// read lands the view says it is reading; "no alarm" and "no timer" are
// painted only from an answer of none. The alarm the device answered also
// fills the form once. The operator names weekdays (in the order given), a
// local time and a playlist, or the timer's two numbers; typing sends
// nothing. Set alarm, Clear alarm, Set timer and Cancel timer each send
// once, and nothing is sent while a send is in flight. A refusal paints
// under its control; a household lock paints the one household line and
// opens the one household door.

import { useEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { AlarmClock } from "lucide-preact";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { useAlarms } from "./useAlarms";
import { ALARM_WEEKDAYS, alarmSetPayload, toggleWeekday, type Alarm } from "./alarm";
import {
  SLEEP_TIMER_CANCEL,
  formatRemaining,
  parseWholeNumber,
  type SleepTimerState
} from "./sleep-timer";

function dayLabel(day: string): string {
  return (ALARM_WEEKDAYS as ReadonlyArray<string>).includes(day) ? t(`alarms.alarm.day.${day}` as never) : day;
}

function alarmLine(alarm: Alarm | null, alarmRead: boolean, alarmReadError: string | null): string {
  if (!alarmRead) {
    return alarmReadError !== null
      ? t("alarms.alarm.unread", { message: alarmReadError })
      : t("alarms.alarm.reading");
  }
  if (alarm === null) return t("alarms.alarm.none");
  return t("alarms.alarm.shown", {
    days: alarm.weekdays.map(dayLabel).join(", "),
    time: alarm.time,
    name: alarm.playlistName
  });
}

function sleepLine(sleep: SleepTimerState | null, sleepReadError: string | null, remaining: number | null): string {
  if (sleep === null) {
    return sleepReadError !== null
      ? t("alarms.sleep.unread", { message: sleepReadError })
      : t("alarms.sleep.reading");
  }
  if (!sleep.armed) return t("alarms.sleep.none");
  if (sleep.phase === "fading") return t("alarms.sleep.fading");
  if (remaining === 0) return t("alarms.sleep.checking");
  return t("alarms.sleep.waiting", {
    remaining: formatRemaining(remaining ?? sleep.secondsRemaining),
    fade: String(sleep.fadeMs)
  });
}

export function AlarmsSurface(): JSX.Element {
  useLocale();
  const { alarm, alarmRead, alarmReadError, sleep, sleepReadError, remaining, setAlarm, clearAlarm, setSleepTimer } = useAlarms();
  const household = useHouseholdModal();

  const [alarmDays, setAlarmDays] = useState<string[]>([]);
  const [alarmTimeDraft, setAlarmTimeDraft] = useState<string>("");
  const [alarmPlaylistDraft, setAlarmPlaylistDraft] = useState<string>("");
  const [alarmBusy, setAlarmBusy] = useState<boolean>(false);
  const [alarmError, setAlarmError] = useState<string | null>(null);
  const filled = useRef(false);

  // The read fills the form once, with the alarm the device answered.
  useEffect(() => {
    if (!alarmRead || filled.current) return;
    filled.current = true;
    if (alarm === null) return;
    setAlarmDays([...alarm.weekdays]);
    setAlarmTimeDraft(alarm.time);
    setAlarmPlaylistDraft(alarm.playlistName);
  }, [alarmRead, alarm]);

  const onSetAlarm = async (): Promise<void> => {
    if (alarmBusy) return;
    const payload = alarmSetPayload(alarmDays, alarmTimeDraft, alarmPlaylistDraft);
    if (payload === null) return;
    setAlarmBusy(true);
    setAlarmError(null);
    const r = await setAlarm(payload);
    setAlarmBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setAlarmError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setAlarmError(r.message);
  };

  const onClearAlarm = async (): Promise<void> => {
    if (alarmBusy) return;
    setAlarmBusy(true);
    setAlarmError(null);
    const r = await clearAlarm();
    setAlarmBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setAlarmError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setAlarmError(r.message);
  };

  const [sleepSecondsDraft, setSleepSecondsDraft] = useState<string>("");
  const [sleepFadeDraft, setSleepFadeDraft] = useState<string>("");
  const [sleepBusy, setSleepBusy] = useState<boolean>(false);
  const [sleepError, setSleepError] = useState<string | null>(null);

  const onArmSleepTimer = async (): Promise<void> => {
    if (sleepBusy) return;
    const seconds = parseWholeNumber(sleepSecondsDraft);
    const fadeMs = parseWholeNumber(sleepFadeDraft);
    if (seconds === null || fadeMs === null) return;
    setSleepBusy(true);
    setSleepError(null);
    const r = await setSleepTimer(seconds, fadeMs);
    setSleepBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setSleepError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setSleepError(r.message);
  };

  const onCancelSleepTimer = async (): Promise<void> => {
    if (sleepBusy) return;
    setSleepBusy(true);
    setSleepError(null);
    const r = await setSleepTimer(SLEEP_TIMER_CANCEL.seconds, SLEEP_TIMER_CANCEL.fade_ms);
    setSleepBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setSleepError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setSleepError(r.message);
  };

  return (
    <section className="feature-surface">
      <header className="feature-head">
        <span className="coming-soon-icon" aria-hidden>
          <AlarmClock size={20} />
        </span>
        <div>
          <h3>{t("alarms.title")}</h3>
          <p className="feature-description">{t("alarms.lede")}</p>
        </div>
      </header>

      <div className="audio-alarm">
        <p className="audio-dsp-title">{t("alarms.alarm.title")}</p>
        <p className="audio-stage-note" role={alarmReadError !== null && !alarmRead ? "alert" : "status"}>
          {alarmLine(alarm, alarmRead, alarmReadError)}
        </p>
        <span className="audio-zone-choices" role="group" aria-label={t("alarms.alarm.days")}>
          {ALARM_WEEKDAYS.map((day) => (
            <button
              key={day}
              type="button"
              className={alarmDays.includes(day) ? "library-mode-btn library-mode-active" : "library-mode-btn"}
              aria-pressed={alarmDays.includes(day)}
              disabled={alarmBusy}
              onClick={() => setAlarmDays((cur) => toggleWeekday(cur, day))}
            >
              {dayLabel(day)}
            </button>
          ))}
        </span>
        <div className="audio-eq-preset-line">
          <label className="audio-eq-preset-field" htmlFor="alarms-alarm-time">
            <span>{t("alarms.alarm.time")}</span>
            <input
              id="alarms-alarm-time"
              type="time"
              step={60}
              value={alarmTimeDraft}
              disabled={alarmBusy}
              onInput={(ev) => setAlarmTimeDraft((ev.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label className="audio-eq-preset-field" htmlFor="alarms-alarm-playlist">
            <span>{t("alarms.alarm.playlist")}</span>
            <input
              id="alarms-alarm-playlist"
              type="text"
              value={alarmPlaylistDraft}
              placeholder={t("alarms.alarm.playlistPlaceholder")}
              disabled={alarmBusy}
              onInput={(ev) => setAlarmPlaylistDraft((ev.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <button
            type="button"
            className="audio-eq-preset-btn"
            disabled={alarmBusy || alarmSetPayload(alarmDays, alarmTimeDraft, alarmPlaylistDraft) === null}
            onClick={() => void onSetAlarm()}
          >
            {t("alarms.alarm.set")}
          </button>
          <button
            type="button"
            className="audio-eq-preset-btn"
            disabled={alarmBusy}
            onClick={() => void onClearAlarm()}
          >
            {t("alarms.alarm.clear")}
          </button>
        </div>
        <p className="audio-stage-note">{t("alarms.alarm.note")}</p>
        {alarmError !== null ? (
          <div className="audio-options-setter-error" role="alert">
            <span>{alarmError}</span>
          </div>
        ) : null}
      </div>
      {/* end alarms-alarm */}

      <div className="audio-sleep-timer">
        <p className="audio-dsp-title">{t("alarms.sleep.title")}</p>
        <p className="audio-stage-note" role={sleepReadError !== null && sleep === null ? "alert" : "status"}>
          {sleepLine(sleep, sleepReadError, remaining)}
        </p>
        <div className="audio-eq-preset-line">
          <label className="audio-eq-preset-field" htmlFor="alarms-sleep-seconds">
            <span>{t("alarms.sleep.seconds")}</span>
            <input
              id="alarms-sleep-seconds"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={sleepSecondsDraft}
              disabled={sleepBusy}
              onInput={(ev) => setSleepSecondsDraft((ev.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label className="audio-eq-preset-field" htmlFor="alarms-sleep-fade">
            <span>{t("alarms.sleep.fadeMs")}</span>
            <input
              id="alarms-sleep-fade"
              type="number"
              min={0}
              step={1}
              inputMode="numeric"
              value={sleepFadeDraft}
              disabled={sleepBusy}
              onInput={(ev) => setSleepFadeDraft((ev.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <button
            type="button"
            className="audio-eq-preset-btn"
            disabled={sleepBusy || parseWholeNumber(sleepSecondsDraft) === null || parseWholeNumber(sleepFadeDraft) === null}
            onClick={() => void onArmSleepTimer()}
          >
            {t("alarms.sleep.arm")}
          </button>
          <button
            type="button"
            className="audio-eq-preset-btn"
            disabled={sleepBusy}
            onClick={() => void onCancelSleepTimer()}
          >
            {t("alarms.sleep.cancel")}
          </button>
        </div>
        <p className="audio-stage-note">{t("alarms.sleep.note")}</p>
        {sleepError !== null ? (
          <div className="audio-options-setter-error" role="alert">
            <span>{sleepError}</span>
          </div>
        ) : null}
      </div>
      {/* end alarms-sleep-timer */}
    </section>
  );
}
