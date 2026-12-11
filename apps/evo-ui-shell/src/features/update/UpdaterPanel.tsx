// UpdaterPanel - the device's in-app updater on the Software update view.
//
// Painted from what the device reports (updater.status and
// updater.history): the channel it has recorded, where the last run
// stands, and what the last check offered. Check asks for a check. Apply
// first raises the one guarded confirm (the player restarts; the previous
// version comes back if the new one does not start); only its confirm
// asks for that one offered item, at the version the check offered, and
// Cancel sends nothing. The channel is chosen from the three the device
// names; a different one sends one updater.channel.set and the status is
// read until it settles. A send is one request, and nothing can be pressed
// while a send or a run is in flight. A household lock paints the one
// household line and opens the one household door.

import { useState } from "preact/hooks";
import type { JSX } from "preact";
import { DownloadCloud, RotateCcw } from "lucide-preact";
import { StepUpConfirm } from "../../components/StepUpConfirm";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { useSystemUpdater, type UpdaterSendResult } from "./useSystemUpdater";
import {
  HOST_FILES_COMPONENT,
  UPDATER_CHANNELS,
  isUpdaterRunning,
  type HistoryEntry,
  type OfferedItem,
  type UpdaterStatus
} from "./updater";

function componentName(component: string | null): string {
  if (component === null) return t("update.updater.unnamed");
  return component === HOST_FILES_COMPONENT ? t("update.updater.hostFiles") : component;
}

function reasonLine(reason: string): string {
  switch (reason) {
    case "newer":
      return t("update.updater.reason.newer");
    case "rebuild":
      return t("update.updater.reason.rebuild");
    case "unknown_bytes":
      return t("update.updater.reason.unknownBytes");
    case "no_record":
      return t("update.updater.reason.noRecord");
    case "release_newer":
      return t("update.updater.reason.releaseNewer");
    case "drift":
      return t("update.updater.reason.drift");
    default:
      return reason;
  }
}

function stateLine(s: UpdaterStatus): string {
  const name = componentName(s.component);
  const version = s.version ?? "";
  switch (s.state) {
    case "idle":
      return t("update.updater.state.idle");
    case "starting":
      return s.op === "apply"
        ? t("update.updater.state.startingApply", { name, version })
        : t("update.updater.state.startingCheck");
    case "checked":
      return t("update.updater.state.checked");
    case "applying":
      return t("update.updater.state.applying", { name, version });
    case "applied":
      return t("update.updater.state.applied", { name, version });
    case "refused":
      // An apply the device refused because the new bundle needs a program
      // the host lacks: its own line, in the device's words (the program and
      // its package). The device changed nothing.
      if (s.error !== null && s.error.code === "host_package_missing") {
        return t("update.updater.state.hostPackageMissing", { detail: s.error.detail ?? s.error.code });
      }
      return s.error !== null
        ? t("update.updater.state.refused", { code: s.error.code, detail: s.error.detail ?? s.error.code })
        : t("update.updater.state.refusedBare");
    case "rolled_back":
      return t("update.updater.state.rolledBack", { name, version });
    case "channel_set":
      return t("update.updater.state.channelSet", { channel: s.channel });
    default:
      return t("update.updater.state.other", { state: s.state });
  }
}

function itemLine(item: OfferedItem): string {
  return t("update.updater.item", {
    name: item.kind === "host-files" ? t("update.updater.hostFiles") : item.component,
    from: item.installedVersion ?? t("update.updater.noVersion"),
    to: item.availableVersion,
    reason: reasonLine(item.reason)
  });
}

function historyLine(e: HistoryEntry): string {
  const what = e.op === "apply"
    ? t("update.updater.history.apply", { name: componentName(e.component), version: e.version ?? "" })
    : e.op === "check"
      ? t("update.updater.history.check")
      : t("update.updater.history.other", { op: e.op });
  const outcome = e.error !== null
    ? t("update.updater.history.failed", { state: e.state, code: e.error.code })
    : e.state;
  return t("update.updater.history.line", { when: e.at ?? "-", what, outcome });
}

export function UpdaterPanel(): JSX.Element {
  useLocale();
  const { status, history, readError, busy, polling, stalled, check, apply, setChannel } = useSystemUpdater();
  const household = useHouseholdModal();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<OfferedItem | null>(null);
  const blocked = busy || polling || (status !== null && isUpdaterRunning(status.state));

  const onPress = async (send: () => Promise<UpdaterSendResult>): Promise<void> => {
    if (blocked) return;
    setError(null);
    const r = await send();
    if (r.ok) return;
    if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setError(r.message);
  };

  const onConfirmApply = (): void => {
    const item = pending;
    setPending(null);
    if (item !== null) void onPress(() => apply(item));
  };

  return (
    <div className="settings-row software-updater">
      <p className="audio-dsp-title">{t("update.updater.title")}</p>
      {status === null ? (
        <p className="feature-description settings-help" role={readError !== null ? "alert" : "status"}>
          {readError !== null ? t("update.updater.unread", { message: readError }) : t("update.updater.reading")}
        </p>
      ) : (
        <>
          <p className="feature-description settings-help">
            {t("update.updater.channel", { channel: status.channel })}
          </p>
          <p className="feature-description settings-help">{t("update.channelNote")}</p>
          <div className="stb-seg" role="radiogroup" aria-label={t("update.updater.channelPick")}>
            {UPDATER_CHANNELS.map((channel) => (
              <button
                key={channel}
                type="button"
                role="radio"
                className={status.channel === channel ? "on" : undefined}
                aria-checked={status.channel === channel}
                disabled={blocked}
                onClick={() => void onPress(() => setChannel(channel, status.channel))}
              >
                {t(`update.updater.channelName.${channel}` as never)}
              </button>
            ))}
          </div>
          <p
            className="feature-description settings-help"
            role={status.state === "refused" || status.state === "rolled_back" ? "alert" : "status"}
          >
            {busy ? t("update.updater.sending") : stateLine(status)}
          </p>
          {stalled ? (
            <p className="feature-description settings-help" role="status">{t("update.updater.stalled")}</p>
          ) : null}
          <div className="audio-eq-preset-line">
            <button
              type="button"
              className="audio-eq-preset-btn"
              disabled={blocked}
              onClick={() => void onPress(check)}
            >
              {t("update.updater.check")}
            </button>
          </div>
          {status.inventory === null ? (
            <p className="feature-description settings-help">{t("update.updater.neverChecked")}</p>
          ) : (
            <>
              <p className="feature-description settings-help">
                {status.inventory.checkedAt !== null
                  ? t("update.updater.checkedAt", { when: status.inventory.checkedAt })
                  : t("update.updater.checkedUnknown")}
              </p>
              {status.inventory.hostFiles !== null && status.inventory.hostFiles.state !== "ok" ? (
                <p className="feature-description settings-help" role="status">
                  {t("update.updater.hostFilesUnavailable", {
                    code: status.inventory.hostFiles.code ?? status.inventory.hostFiles.state
                  })}
                </p>
              ) : null}
              {status.inventory.items.length === 0 ? (
                <p className="feature-description settings-help">{t("update.updater.upToDate")}</p>
              ) : (
                <ul className="software-updater-items">
                  {status.inventory.items.map((item) => (
                    <li key={item.component}>
                      <span className="feature-description">{itemLine(item)}</span>
                      <button
                        type="button"
                        className="audio-eq-preset-btn"
                        disabled={blocked}
                        onClick={() => setPending(item)}
                      >
                        {t("update.updater.apply")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}
      {error !== null ? (
        <p className="feature-description settings-help" role="alert">{error}</p>
      ) : null}
      {history !== null && history.length > 0 ? (
        <>
          <p className="audio-dsp-title">{t("update.updater.historyTitle")}</p>
          <ul className="software-updater-history">
            {history.map((e, i) => (
              <li key={`${e.at ?? "-"}-${i}`} className="feature-description">{historyLine(e)}</li>
            ))}
          </ul>
        </>
      ) : null}
      {pending !== null ? (
        <StepUpConfirm
          icon={<DownloadCloud size={22} />}
          title={t("update.updater.confirm.title", {
            name: pending.kind === "host-files" ? t("update.updater.hostFiles") : pending.component,
            version: pending.availableVersion
          })}
          body={t("update.updater.applyHelp")}
          confirmLabel={t("update.updater.confirm.go")}
          confirmIcon={<RotateCcw size={14} />}
          ariaLabel={t("update.updater.confirm.aria")}
          onCancel={() => setPending(null)}
          onConfirm={onConfirmApply}
        />
      ) : null}
    </div>
  );
}
