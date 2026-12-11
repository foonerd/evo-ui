// updater - the device's in-app updater on shelf system.updater. Pure: no
// preact, no socket.
//
// Each verb takes { v: 1 }. updater.check and updater.apply { component,
// version } start work (writes at system_admin) and answer at once
// { v, accepted: true, op } or { v, accepted: false, error: { code,
// detail } }. updater.status, updater.history { limit? } and
// updater.channel.get are reads. The status is { v, channel, state, op?,
// component?, version?, started_at_utc?, finished_at_utc?, error?,
// summary?, inventory }: starting and applying are a run in flight; the
// inventory is the last check, { v, channel, checked_at_utc, items: [{
// component, kind, installed_version, available_version, reason }],
// host_files: { state, code? } }, or null before any check. The updater
// publishes no subject, so the glass reads the status until a run settles.
// updater.channel.set { v: 1, channel } records one of the three channels
// the device names (production, test, alpha) and settles as channel_set;
// the next check looks for updates on it.

export const UPDATER_SHELF = "system.updater";

export const UPDATER_VERBS = {
  check: "updater.check",
  status: "updater.status",
  apply: "updater.apply",
  history: "updater.history",
  channelGet: "updater.channel.get",
  channelSet: "updater.channel.set"
} as const;

/** The channels the device names, in the order the glass offers them. */
export const UPDATER_CHANNELS = ["production", "test", "alpha"] as const;

export const UPDATER_PAYLOAD = { v: 1 } as const;

/** The component name the device gives the host files (its wrappers and
 *  sudoers drop-ins), beside the plugins it offers. */
export const HOST_FILES_COMPONENT = "evo-host-files";

/** How many past runs the view shows. */
export const HISTORY_LIMIT = 5;

/** How often a run in flight is read again, and how many reads before
 *  the view stops reading and says so. */
export const POLL_MS = 2000;
export const POLL_LIMIT = 300;

export function applyPayload(component: string, version: string): { v: 1; component: string; version: string } {
  return { v: 1, component, version };
}

/** The channel.set payload, or null when the channel is not one the device
 *  names or is already the one in force - nothing is sent. */
export function channelSetPayload(channel: string, current: string | null): { v: 1; channel: string } | null {
  if (!(UPDATER_CHANNELS as ReadonlyArray<string>).includes(channel)) return null;
  if (channel === current) return null;
  return { v: 1, channel };
}

export function historyPayload(): { v: 1; limit: number } {
  return { v: 1, limit: HISTORY_LIMIT };
}

export interface UpdaterError {
  code: string;
  detail: string | null;
}

export interface OfferedItem {
  component: string;
  kind: string;
  installedVersion: string | null;
  availableVersion: string;
  reason: string;
}

export interface UpdaterInventory {
  checkedAt: string | null;
  items: OfferedItem[];
  hostFiles: { state: string; code: string | null } | null;
}

export interface UpdaterStatus {
  channel: string;
  state: string;
  op: string | null;
  component: string | null;
  version: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: UpdaterError | null;
  inventory: UpdaterInventory | null;
}

export type StartAnswer = { accepted: true } | { accepted: false; error: UpdaterError };

export interface HistoryEntry {
  at: string | null;
  op: string;
  state: string;
  component: string | null;
  version: string | null;
  error: UpdaterError | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function decodeError(raw: unknown): UpdaterError | null {
  if (!isObject(raw)) return null;
  const code = text(raw["code"]);
  return code === null ? null : { code, detail: text(raw["detail"]) };
}

/** The last check, or null when there has been none. An item the glass
 *  could not apply (no component, no offered version) is not painted. */
export function decodeInventory(raw: unknown): UpdaterInventory | null {
  if (!isObject(raw) || !Array.isArray(raw["items"])) return null;
  const items: OfferedItem[] = [];
  for (const e of raw["items"]) {
    if (!isObject(e)) continue;
    const component = text(e["component"]);
    const availableVersion = text(e["available_version"]);
    if (component === null || availableVersion === null) continue;
    items.push({
      component,
      kind: text(e["kind"]) ?? "plugin",
      installedVersion: text(e["installed_version"]),
      availableVersion,
      reason: text(e["reason"]) ?? ""
    });
  }
  const host = raw["host_files"];
  const hostState = isObject(host) ? text(host["state"]) : null;
  return {
    checkedAt: text(raw["checked_at_utc"]),
    items,
    hostFiles: isObject(host) && hostState !== null ? { state: hostState, code: text(host["code"]) } : null
  };
}

/** The status answer, or null when it is not one. */
export function decodeUpdaterStatus(raw: unknown): UpdaterStatus | null {
  if (!isObject(raw)) return null;
  const channel = text(raw["channel"]);
  const state = text(raw["state"]);
  if (channel === null || state === null) return null;
  return {
    channel,
    state,
    op: text(raw["op"]),
    component: text(raw["component"]),
    version: text(raw["version"]),
    startedAt: text(raw["started_at_utc"]),
    finishedAt: text(raw["finished_at_utc"]),
    error: decodeError(raw["error"]),
    inventory: decodeInventory(raw["inventory"])
  };
}

/** What a check or an apply answered at once, or null when it is not an
 *  answer. A refusal always carries its code. */
export function decodeStartAnswer(raw: unknown): StartAnswer | null {
  if (!isObject(raw)) return null;
  if (raw["accepted"] === true) return { accepted: true };
  if (raw["accepted"] !== false) return null;
  const error = decodeError(raw["error"]);
  return error === null ? null : { accepted: false, error };
}

/** The past runs, newest first as the device answers them, or null when
 *  the answer is not a list - a failed read is not an empty history. */
export function decodeHistory(raw: unknown): HistoryEntry[] | null {
  if (!isObject(raw) || !Array.isArray(raw["entries"])) return null;
  const out: HistoryEntry[] = [];
  for (const e of raw["entries"]) {
    if (!isObject(e)) continue;
    const op = text(e["op"]);
    const state = text(e["state"]);
    if (op === null || state === null) continue;
    out.push({
      at: text(e["at_utc"]) ?? text(e["finished_at_utc"]),
      op,
      state,
      component: text(e["component"]),
      version: text(e["version"]),
      error: decodeError(e["error"])
    });
  }
  return out;
}

/** A run is in flight while the device says starting or applying. */
export function isUpdaterRunning(state: string): boolean {
  return state === "starting" || state === "applying";
}
