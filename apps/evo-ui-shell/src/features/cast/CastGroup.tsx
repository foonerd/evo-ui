// CastGroup - Settings > Cast. Three live items, each off until the
// operator turns it on: the DLNA / UPnP renderer, the AirPlay receiver
// (./AirplayReceiverRow.tsx) and the Bluetooth sink
// (./BluetoothReceiverRow.tsx). The other ecosystems stay listed as not
// yet available.
//
// The switch shows the operator switch the device reported and cannot be
// pressed until that read lands. A press sends one verb (enable or
// disable); while it is in flight nothing else is sent. A household lock
// paints the one household line and opens the one household door.

import { useState } from "preact/hooks";
import type { JSX } from "preact";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { useReceiverDlna } from "./useReceiverDlna";
import { AirplayReceiverRow } from "./AirplayReceiverRow";
import { BluetoothReceiverRow } from "./BluetoothReceiverRow";
import type { ReceiverDlnaState } from "./receiver-dlna";

function statusLine(state: ReceiverDlnaState | null): string {
  if (state === null) return t("cast.dlna.status.unread");
  switch (state.phase) {
    case "disabled":
      return t("cast.dlna.status.disabled");
    case "starting":
      return t("cast.dlna.status.starting");
    case "advertising":
      return state.friendlyName !== null
        ? t("cast.dlna.status.advertising", { name: state.friendlyName })
        : t("cast.dlna.status.advertisingNoName");
    case "degraded":
      return t("cast.dlna.status.degraded");
  }
}

export function CastGroup(): JSX.Element {
  useLocale();
  const { state, setEnabled } = useReceiverDlna();
  const household = useHouseholdModal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onToggle = async (): Promise<void> => {
    if (busy || state === null) return;
    setBusy(true);
    setError(null);
    const r = await setEnabled(!state.enabled);
    setBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setError(r.message);
  };

  return (
    <>
      <p className="feature-description settings-placeholder-lede">{t("settings.cast.summary")}</p>
      <div className="settings-row cast-dlna">
        <label className="settings-label" htmlFor="cast-dlna-renderer">
          <span>{t("cast.dlna.title")}</span>
          <input
            id="cast-dlna-renderer"
            type="checkbox"
            className="audio-toggle"
            checked={state?.enabled === true}
            disabled={busy || state === null}
            onChange={() => void onToggle()}
          />
        </label>
        <p className="feature-description settings-help" role="status">
          {busy ? t("cast.dlna.working") : statusLine(state)}
        </p>
        <p className="feature-description settings-help">{t("cast.dlna.help")}</p>
        {error !== null ? (
          <p className="feature-description settings-help" role="alert">{error}</p>
        ) : null}
      </div>
      <AirplayReceiverRow />
      <BluetoothReceiverRow />
      <p className="feature-hint settings-placeholder-hint">
        {t("settings.placeholder.reserved")}
      </p>
      <ul className="settings-placeholder-listing">
        <li>{t("settings.cast.item.roon")}</li>
        <li>{t("settings.cast.item.spotify")}</li>
        <li>{t("settings.cast.item.musiccast")}</li>
        <li>{t("settings.cast.item.chromecast")}</li>
      </ul>
    </>
  );
}
