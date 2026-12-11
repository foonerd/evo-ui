// BluetoothReceiverRow - Settings > Cast, the Bluetooth sink: off until the
// operator turns it on.
//
// The switch shows the operator switch the device reported and cannot be
// pressed until that read lands; it sends enable or disable, and enabling
// never makes the device visible - it serves phones that are already
// paired. A new phone pairs only inside a window opened by its own press,
// while the sink is running; the window is the Device's own length and
// closes on its own, on the first pairing, on Stop and on disable. A
// paired device can be forgotten after a confirm; cancel sends nothing. A
// press is one send, and nothing else is sent while it is in flight. A
// degraded state and a source that is not being taken read as sentences.
// A household lock paints the one household line and opens the one
// household door. While a connected phone says something of its own
// controls, the row paints the phone, what its player is doing, the track
// it names and the volume it set - as the Device sends them, with no
// picture - and says when the player's transport goes to the phone.

import { useState } from "preact/hooks";
import type { JSX } from "preact";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { ConfirmDialog } from "../../components/dialogs";
import { useReceiverBluetooth, type ReceiverBluetoothResult } from "./useReceiverBluetooth";
import {
  bluetoothBlockedKey,
  bluetoothReasonKey,
  canPair,
  type BluetoothDevice,
  type BluetoothState
} from "./receiver-bluetooth";
import { remoteStatusKey, type BluetoothRemote, type RemoteTrack } from "./bluetooth-remote";

function clock(ms: number): string {
  const d = new Date(ms);
  const two = (n: number): string => (n < 10 ? "0" + String(n) : String(n));
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

function statusLine(state: BluetoothState | null): string {
  if (state === null) return t("cast.bluetooth.status.unread");
  const name = state.friendlyName ?? t("settings.unknown");
  switch (state.phase) {
    case "disabled":
      return t("cast.bluetooth.status.disabled");
    case "starting":
      return t("cast.bluetooth.status.starting");
    case "ready":
      return t("cast.bluetooth.status.ready", { name });
    case "pairing":
      return state.pairingUntilMs !== null
        ? t("cast.bluetooth.status.pairing", { name, until: clock(state.pairingUntilMs) })
        : t("cast.bluetooth.status.pairingNoEnd", { name });
    case "connected": {
      const names = state.devices.filter((d) => d.connected).map((d) => d.name).join(", ");
      return names.length > 0 ? t("cast.bluetooth.status.connected", { names }) : t("cast.bluetooth.status.ready", { name });
    }
    case "streaming":
      return state.streaming !== null
        ? t("cast.bluetooth.status.streaming", { device: state.streaming.name })
        : t("cast.bluetooth.status.streamingNoName");
    case "degraded": {
      const key = state.reason !== null ? bluetoothReasonKey(state.reason) : null;
      if (key !== null) return t(key as never);
      return t("cast.bluetooth.status.degradedOther", { reason: state.reason ?? t("settings.unknown") });
    }
  }
}

function remotePlayerLine(remote: BluetoothRemote): string {
  if (remote.player === null) return t("cast.bluetooth.remote.noPlayer", { name: remote.device.name });
  const key = remoteStatusKey(remote.player.status);
  const status = key !== null ? t(key as never) : t("cast.bluetooth.remote.status.other", { status: remote.player.status });
  return t("cast.bluetooth.remote.player", { name: remote.device.name, status });
}

function length(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The track as the phone names it: title, artist and album, then its
 *  place on the album and its length, each only when the phone sent it. */
function remoteTrackLine(track: RemoteTrack | null): string | null {
  if (track === null) return null;
  const parts = [track.title, track.artist, track.album].filter((p): p is string => p !== null);
  if (track.trackNumber !== null) {
    parts.push(
      track.trackCount !== null
        ? t("cast.bluetooth.remote.trackNumber", { number: track.trackNumber, count: track.trackCount })
        : t("cast.bluetooth.remote.trackNumberOnly", { number: track.trackNumber })
    );
  }
  if (track.durationMs !== null) parts.push(t("cast.bluetooth.remote.length", { length: length(track.durationMs) }));
  return parts.length > 0 ? parts.join(" - ") : null;
}

function blockedLine(code: string): string {
  const key = bluetoothBlockedKey(code);
  return key !== null ? t(key as never) : t("cast.bluetooth.blocked.other", { code });
}

export function BluetoothReceiverRow(): JSX.Element {
  useLocale();
  const { state, setEnabled, startPairing, stopPairing, forgetDevice } = useReceiverBluetooth();
  const household = useHouseholdModal();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgetAsk, setForgetAsk] = useState<BluetoothDevice | null>(null);

  const run = async (send: () => Promise<ReceiverBluetoothResult>): Promise<void> => {
    if (busy || state === null) return;
    setBusy(true);
    setError(null);
    const r = await send();
    setBusy(false);
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setError(r.message);
  };

  const onToggle = (): void => {
    if (busy || state === null) return;
    void run(() => setEnabled(!state.enabled));
  };

  const onForgetConfirm = async (): Promise<void> => {
    const d = forgetAsk;
    setForgetAsk(null);
    if (d === null) return;
    await run(() => forgetDevice(d.address));
  };

  const paired = state !== null ? state.devices.filter((d) => d.paired) : [];

  return (
    <div className="settings-row cast-bluetooth">
      <label className="settings-label" htmlFor="cast-bluetooth-sink">
        <span>{t("cast.bluetooth.title")}</span>
        <input
          id="cast-bluetooth-sink"
          type="checkbox"
          className="audio-toggle"
          checked={state?.enabled === true}
          disabled={busy || state === null}
          onChange={onToggle}
        />
      </label>
      <p className="feature-description settings-help" role="status">
        {busy ? t("cast.bluetooth.working") : statusLine(state)}
      </p>
      {state !== null && state.blocked !== null ? (
        <p className="feature-description settings-help" role="status">{blockedLine(state.blocked)}</p>
      ) : null}
      {state !== null && state.remote !== undefined ? (
        <div className="cast-bluetooth-remote" role="status">
          <p className="feature-description settings-help">{remotePlayerLine(state.remote)}</p>
          {state.remote.player !== null && remoteTrackLine(state.remote.player.track) !== null
            ? <p className="feature-description settings-help">{remoteTrackLine(state.remote.player.track)}</p>
            : null}
          {state.remote.volumePercent !== null
            ? <p className="feature-description settings-help">{t("cast.bluetooth.remote.volume", { name: state.remote.device.name, percent: state.remote.volumePercent })}</p>
            : null}
          {state.remote.player !== null
            ? <p className="feature-description settings-help">{t("cast.bluetooth.remote.controls", { name: state.remote.device.name })}</p>
            : null}
        </div>
      ) : null}
      {state !== null && state.phase === "pairing" ? (
        <div className="audio-eq-preset-line">
          <button type="button" className="audio-eq-preset-btn" disabled={busy} onClick={() => void run(stopPairing)}>
            {t("cast.bluetooth.stopPairing")}
          </button>
        </div>
      ) : canPair(state) ? (
        <div className="audio-eq-preset-line">
          <button type="button" className="audio-eq-preset-btn" disabled={busy} onClick={() => void run(startPairing)}>
            {t("cast.bluetooth.startPairing")}
          </button>
        </div>
      ) : null}
      {state !== null && paired.length > 0 ? (
        <ul className="audio-named-output-rows">
          {state.devices.filter((d) => d.paired).map((d) => (
            <li key={d.address} className="audio-named-output-row">
              <span className="audio-named-output-name">{d.name}</span>
              <span className="audio-named-output-target">
                {d.connected ? t("cast.bluetooth.deviceConnected") : t("cast.bluetooth.devicePaired")}
              </span>
              <span className="audio-named-output-actions">
                <button type="button" className="audio-eq-preset-btn" disabled={busy} onClick={() => setForgetAsk(d)}>
                  {t("cast.bluetooth.forget")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="feature-description settings-help">{t("cast.bluetooth.help")}</p>
      {error !== null ? (
        <p className="feature-description settings-help" role="alert">{error}</p>
      ) : null}
      {forgetAsk !== null ? (
        <ConfirmDialog
          title={t("cast.bluetooth.forgetTitle")}
          message={t("cast.bluetooth.forgetAsk", { name: forgetAsk.name })}
          confirmLabel={t("cast.bluetooth.forget")}
          destructive
          onConfirm={() => void onForgetConfirm()}
          onCancel={() => setForgetAsk(null)}
        />
      ) : null}
    </div>
  );
}
