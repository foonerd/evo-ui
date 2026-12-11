// AirplayReceiverRow - Settings > Cast, the AirPlay receiver: off until the
// operator turns it on.
//
// The switch shows the operator switch the device reported and cannot be
// pressed until that read lands. Turning it on asks first for an optional
// pairing password: empty leaves the receiver open to any device on the
// network. The password goes only into the one enable send; it is cleared
// as soon as that send is answered, or on Cancel, and is shown nowhere but
// its own field. Turning it off is one send. While a send is in flight
// nothing else is sent. A degraded state reads as a sentence. A household
// lock paints the one household line and opens the one household door.

import { useState } from "preact/hooks";
import type { JSX } from "preact";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { useReceiverAirplay } from "./useReceiverAirplay";
import {
  AIRPLAY_PASSWORD_MAX,
  airplayEnablePayload,
  airplayReasonKey,
  type AirplayState
} from "./receiver-airplay";

function statusLine(state: AirplayState | null): string {
  if (state === null) return t("cast.airplay.status.unread");
  switch (state.phase) {
    case "disabled":
      return t("cast.airplay.status.disabled");
    case "starting":
      return t("cast.airplay.status.starting");
    case "advertising":
      return state.friendlyName !== null
        ? t("cast.airplay.status.advertising", { name: state.friendlyName })
        : t("cast.airplay.status.advertisingNoName");
    case "session":
      return state.session !== null
        ? t("cast.airplay.status.session", { peer: state.session.peer })
        : t("cast.airplay.status.sessionNoPeer");
    case "degraded": {
      const key = state.reason !== null ? airplayReasonKey(state.reason) : null;
      if (key !== null) return t(key as never);
      return t("cast.airplay.status.degradedOther", { reason: state.reason ?? t("settings.unknown") });
    }
  }
}

export function AirplayReceiverRow(): JSX.Element {
  useLocale();
  const { state, setEnabled } = useReceiverAirplay();
  const household = useHouseholdModal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");

  const send = async (next: boolean): Promise<void> => {
    if (busy || state === null) return;
    const typed = next ? password : "";
    if (next && airplayEnablePayload(typed) === null) return;
    setBusy(true);
    setError(null);
    const r = await setEnabled(next, typed);
    setBusy(false);
    setPassword("");
    if (r.ok) {
      setAsking(false);
      return;
    }
    if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setError(r.message);
  };

  const onToggle = (): void => {
    if (busy || state === null) return;
    if (state.enabled) {
      void send(false);
      return;
    }
    setError(null);
    setAsking(true);
  };

  const onCancel = (): void => {
    setAsking(false);
    setPassword("");
  };

  return (
    <div className="settings-row cast-airplay">
      <label className="settings-label" htmlFor="cast-airplay-receiver">
        <span>{t("cast.airplay.title")}</span>
        <input
          id="cast-airplay-receiver"
          type="checkbox"
          className="audio-toggle"
          checked={state?.enabled === true}
          disabled={busy || state === null}
          onChange={onToggle}
        />
      </label>
      <p className="feature-description settings-help" role="status">
        {busy ? t("cast.airplay.working") : statusLine(state)}
      </p>
      {state !== null && state.enabled ? (
        <p className="feature-description settings-help">
          {state.open ? t("cast.airplay.open") : t("cast.airplay.passwordSet")}
        </p>
      ) : null}
      {asking && state !== null && !state.enabled ? (
        <div className="audio-eq-preset-line">
          <label className="audio-eq-preset-field" htmlFor="cast-airplay-password">
            <span>{t("cast.airplay.passwordLabel")}</span>
            <input
              id="cast-airplay-password"
              type="password"
              autoComplete="new-password"
              maxLength={AIRPLAY_PASSWORD_MAX}
              value={password}
              disabled={busy}
              onInput={(ev) => setPassword((ev.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <button
            type="button"
            className="audio-eq-preset-btn"
            disabled={busy || airplayEnablePayload(password) === null}
            onClick={() => void send(true)}
          >
            {t("cast.airplay.turnOn")}
          </button>
          <button type="button" className="audio-eq-preset-btn" disabled={busy} onClick={onCancel}>
            {t("dialog.cancel")}
          </button>
        </div>
      ) : null}
      {asking && state !== null && !state.enabled ? (
        <p className="feature-description settings-help">{t("cast.airplay.passwordHelp")}</p>
      ) : null}
      <p className="feature-description settings-help">{t("cast.airplay.help")}</p>
      {error !== null ? (
        <p className="feature-description settings-help" role="alert">{error}</p>
      ) : null}
    </div>
  );
}
