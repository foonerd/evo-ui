// backup-timezone - the time zone an import could not put back. Pure: no
// preact, no socket.
//
// import_backup puts the zone back with timezone.set, a write at
// system_admin that the call the backup dispatches does not carry, so the
// device answers it among the refused items as { domain: "settings", item:
// "timezone", reason }. The zone is the backup's own
// settings.locale.timezone: the glass takes it from the backup it sent and
// keeps no store of its own. The operator may then apply it with their own
// timezone.set.

import type { Backup, BackupRefusal } from "./backup";

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The zone the backup carries, or null when it carries none. */
export function backupZone(backup: Backup): string | null {
  const settings = backup["settings"];
  if (!isObject(settings)) return null;
  const locale = settings["locale"];
  if (!isObject(locale)) return null;
  const zone = locale["timezone"];
  return typeof zone === "string" && zone.length > 0 ? zone : null;
}

/** Whether the refused items name the time zone. */
export function refusesTimezone(refused: ReadonlyArray<BackupRefusal>): boolean {
  return refused.some((r) => r.domain === "settings" && r.item === "timezone");
}

/** The zone to offer: the backup's, when the import refused the time zone;
 *  otherwise null. */
export function timezoneOffer(
  refused: ReadonlyArray<BackupRefusal> | null,
  importedZone: string | null
): string | null {
  if (refused === null || importedZone === null) return null;
  return refusesTimezone(refused) ? importedZone : null;
}
