// BackupPanel - the Backup stage: export the configuration as one backup,
// and import one back.
//
// Export sends once and the answered backup is what the box holds. The box
// is the operator's to copy and to paste into; a paste replaces what it
// holds and sends nothing. Import asks first and sends once, with the
// backup in the box; a box that does not hold a backup sends nothing, and
// cancel sends nothing. The answer lists every item an owner refused; an
// empty list says every item went back. A refused verb leaves the box as it
// was; a household lock on either verb paints the one household line and
// opens the one household door, and any other refusal paints its message.
// While a verb is in flight the stage is locked and neither button sends.
//
// A time zone the import could not put back (the device refuses the
// backup's own timezone.set, which needs the operator's grant) stays in
// the refused list, and the stage offers to apply that zone - the one in
// the backup that was sent - with the operator's own timezone.set. The
// offer reads the device's zone list once; it can be pressed only for a
// zone the device lists, sends once, and shows the zone the device
// answers. A household lock opens the one household door.

import { useEffect, useState } from "preact/hooks";
import { Download, Upload } from "lucide-preact";
import { useSystemBackup } from "./useSystemBackup";
import { useSystemTimezone } from "./useSystemTimezone";
import { backupText, parseBackupText, type BackupRefusal } from "./backup";
import { backupZone, timezoneOffer } from "./backup-timezone";
import { timezoneSetPayload } from "./timezone";
import { ConfirmDialog } from "../../components/dialogs";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { t } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";

export function BackupPanel() {
  useLocale();
  const { exportBackup, importBackup } = useSystemBackup();
  const { listTimezones, setTimezone } = useSystemTimezone();
  const household = useHouseholdModal();
  const [text, setText] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [refused, setRefused] = useState<BackupRefusal[] | null>(null);
  const [importAsk, setImportAsk] = useState<boolean>(false);
  const [importedZone, setImportedZone] = useState<string | null>(null);
  const [zones, setZones] = useState<string[] | null>(null);
  const [zonesUnread, setZonesUnread] = useState<boolean>(false);
  const [zoneBusy, setZoneBusy] = useState<boolean>(false);
  const [zoneApplied, setZoneApplied] = useState<string | null>(null);
  const [zoneNote, setZoneNote] = useState<string | null>(null);

  const locked = busy;
  const parses = parseBackupText(text) !== null;
  const offer = timezoneOffer(refused, importedZone);

  // An offer reads the zones the device would apply, once.
  useEffect(() => {
    if (offer === null) return;
    let cancelled = false;
    setZones(null);
    setZonesUnread(false);
    setZoneApplied(null);
    setZoneNote(null);
    void (async () => {
      const l = await listTimezones();
      if (cancelled) return;
      if (l.ok) {
        setZones(l.value);
      } else {
        setZonesUnread(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer]);

  const onExport = async (): Promise<void> => {
    if (locked) return;
    setBusy(true);
    setError(null);
    const r = await exportBackup();
    setBusy(false);
    if (r.ok) {
      setText(backupText(r.value));
      setRefused(null);
      setImportedZone(null);
    } else if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
    } else {
      setError(r.message);
    }
  };

  const onAskImport = (): void => {
    if (locked) return;
    if (parseBackupText(text) === null) return;
    setImportAsk(true);
  };

  const onConfirmImport = async (): Promise<void> => {
    setImportAsk(false);
    if (locked) return;
    const backup = parseBackupText(text);
    if (backup === null) return;
    setImportedZone(backupZone(backup));
    setBusy(true);
    setError(null);
    const r = await importBackup(backup);
    setBusy(false);
    if (r.ok) {
      setRefused(r.value);
    } else if (isHouseholdLocked(r)) {
      setError(t("household.locked.body"));
      if (household !== null) household.open();
    } else {
      setError(r.message);
    }
  };

  const onApplyZone = async (): Promise<void> => {
    if (offer === null || zoneBusy) return;
    if (timezoneSetPayload(offer, zones) === null) return;
    setZoneBusy(true);
    setZoneNote(null);
    const r = await setTimezone(offer, zones);
    setZoneBusy(false);
    if (r.ok) {
      setZoneApplied(r.value);
      return;
    }
    if (isHouseholdLocked(r)) {
      setZoneNote(t("household.locked.body"));
      if (household !== null) household.open();
      return;
    }
    setZoneNote(r.message);
  };

  return (
    <div className="system-backup">
      <div className="audio-eq-preset-line">
        <button
          type="button"
          className="audio-eq-preset-btn"
          disabled={locked}
          onClick={() => void onExport()}
        >
          <Download size={14} /> {t("settings.backup.export")}
        </button>
        <button
          type="button"
          className="audio-eq-preset-btn"
          disabled={locked || !parses}
          onClick={onAskImport}
        >
          <Upload size={14} /> {t("settings.backup.import")}
        </button>
      </div>
      <label className="settings-label system-backup-text" htmlFor="system-backup-text">
        <span>{t("settings.backup.textLabel")}</span>
        <textarea
          id="system-backup-text"
          rows={12}
          spellcheck={false}
          value={text}
          disabled={locked}
          onInput={(ev) => setText((ev.currentTarget as HTMLTextAreaElement).value)}
        />
      </label>
      <p className="audio-stage-note">{t("settings.backup.textHint")}</p>
      {text.trim().length > 0 && !parses ? (
        <p className="audio-stage-note" role="status">{t("settings.backup.notParsed")}</p>
      ) : null}

      {error !== null ? (
        <div className="audio-options-setter-error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {refused !== null ? (
        refused.length === 0 ? (
          <p className="audio-stage-note" role="status">{t("settings.backup.allBack")}</p>
        ) : (
          <div role="status">
            <p className="audio-dsp-title">{t("settings.backup.refusedTitle")}</p>
            <ul className="system-backup-refused">
              {refused.map((r, i) => (
                <li key={`${i}:${r.domain}:${r.item}`}>
                  {t("settings.backup.refusedRow", { domain: r.domain, item: r.item, reason: r.reason })}
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}

      {offer !== null ? (
        <div className="system-backup-zone" role="status">
          <p className="audio-stage-note">{t("settings.backup.zoneOffer", { zone: offer })}</p>
          {zoneApplied !== null ? (
            <p className="audio-stage-note">{t("settings.backup.zoneApplied", { zone: zoneApplied })}</p>
          ) : zones === null ? (
            zonesUnread ? <p className="audio-stage-note">{t("settings.backup.zoneListUnread")}</p> : null
          ) : timezoneSetPayload(offer, zones) === null ? (
            <p className="audio-stage-note">{t("settings.backup.zoneNotHeld", { zone: offer })}</p>
          ) : (
            <button
              type="button"
              className="audio-eq-preset-btn"
              disabled={zoneBusy || timezoneSetPayload(offer, zones) === null}
              onClick={() => void onApplyZone()}
            >
              {zoneBusy ? t("settings.backup.zoneSetting") : t("settings.backup.zoneApply", { zone: offer })}
            </button>
          )}
          {zoneNote !== null ? (
            <p className="audio-stage-note" role="alert">{zoneNote}</p>
          ) : null}
        </div>
      ) : null}

      {importAsk ? (
        <ConfirmDialog
          title={t("settings.backup.importTitle")}
          message={t("settings.backup.importAsk")}
          confirmLabel={t("settings.backup.import")}
          onConfirm={() => void onConfirmImport()}
          onCancel={() => setImportAsk(false)}
        />
      ) : null}
    </div>
  );
}
