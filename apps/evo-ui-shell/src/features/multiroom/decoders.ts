// Pure decoders for multi-room wire-op responses.
//
// Extracted from useMultiroomState.ts so each decoder can be unit-tested
// independently of the Preact runtime + WsTransport. Each decoder takes
// the raw `result.value` shape that the WS transport produces and
// returns a discriminated UI-side type. Decoders are responsible for:
//
//   - rejecting malformed envelopes with a structured failure result,
//     rather than silently classifying them as a degenerate happy-path,
//   - tolerating forward-compatible field additions (extra keys are
//     ignored, never refused),
//   - extracting only fields with the expected types (numbers must be
//     finite, strings must be strings, booleans must be booleans).
//
// Helpers `isObject` / `stringField` / `numberField` / `boolField` are
// duplicated locally so this module has no dependency on the hook file
// itself. This keeps the test surface narrow and the module graph flat.
// The i18n runtime is preact-free by design, so t() is safe here.

import { t } from "../../runtime/i18n.ts";

/** Operator-declared per-device multi-room role from the RoleStore. Mirrors
 *  the type declared in `useMultiroomState.ts`; re-declared here so the
 *  decoder module has no dependency on the hook file. */
export type DeviceRole = "source" | "receiver" | "auto";

/** Outcome of a reconnect-storm dispatch. `winningCarrier` is null on
 *  exhaustion, set to the named carrier on success. `elapsedMs`
 *  measures the wall-clock spent storming. Mirrors the type in
 *  useMultiroomState.ts. */
export interface ReconnectOutcome {
  reconnected: boolean;
  winningCarrier: string | null;
  elapsedMs: number;
}

/** Outcome wrapper for the long-running `reconnect_peer` dispatch.
 *  `ok: true` carries the storm outcome; `ok: false` is a
 *  dispatch-level or decode-level error. */
export type ReconnectResult =
  | { ok: true; outcome: ReconnectOutcome }
  | { ok: false; message: string };

/** Decode the framework's `reconnect_peer` response envelope into a
 *  `ReconnectResult` discriminated union.
 *
 *  The wire shape carries the storm outcome under
 *  `value.reconnect_outcome`. The `reconnected` discriminant is taken
 *  from an explicit `reconnected: boolean` field if the framework
 *  provides one; otherwise it falls back to `winning_carrier !== null`
 *  for backwards compatibility with the original wire shape.
 *
 *  Shapes handled:
 *
 *    Happy path - explicit success:
 *      { reconnect_outcome: { reconnected: true, winning_carrier: "wifi", elapsed_ms: 1234 } }
 *        -> { ok: true, outcome: { reconnected: true, ... } }
 *
 *    Happy path - no explicit flag, success inferred from carrier:
 *      { reconnect_outcome: { winning_carrier: "wifi", elapsed_ms: 1234 } }
 *        -> { ok: true, outcome: { reconnected: true, ... } }
 *
 *    Exhaustion (every carrier tried, none won):
 *      { reconnect_outcome: { reconnected: false, winning_carrier: null, elapsed_ms: 30000 } }
 *      { reconnect_outcome: { winning_carrier: null, elapsed_ms: 30000 } }
 *        -> { ok: true, outcome: { reconnected: false, winningCarrier: null, ... } }
 *
 *    Malformed envelope - response is not an object, or missing the
 *    `reconnect_outcome` field entirely:
 *        -> { ok: false, message: "..." }
 *
 *  Previously, a missing envelope was silently treated as
 *  "exhausted" via the `winning_carrier !== null` heuristic. The
 *  decoder now distinguishes "framework said no carrier won" from
 *  "framework's response was unparsable" so the operator banner
 *  ("Could not reach X" vs "Reconnect to X failed") tells the
 *  truth. */
export function decodeReconnectOutcome(rawValue: unknown): ReconnectResult {
  if (!isObject(rawValue)) {
    return {
      ok: false,
      message: t("multiroom.err.reconnectNotObject")
    };
  }
  const oc = rawValue["reconnect_outcome"];
  if (!isObject(oc)) {
    return {
      ok: false,
      message: t("multiroom.err.reconnectMissingOutcome")
    };
  }
  const winningCarrier = stringField(oc, "winning_carrier");
  const elapsedMs = numberField(oc, "elapsed_ms") ?? 0;
  const explicitFlag = boolField(oc, "reconnected");
  const reconnected = explicitFlag !== null ? explicitFlag : winningCarrier !== null;
  return { ok: true, outcome: { reconnected, winningCarrier, elapsedMs } };
}

/** The five-state LAN presence projection carried per
 *  `list_discovered_peers` entry (joined at read time from the
 *  chain-scope presence correlator's snapshot). snake_case wire
 *  strings, matching what `peer_presence_changed` emits. */
export type PresenceState =
  | "live"
  | "quiet"
  | "stalled"
  | "absent"
  | "discarded";

const PRESENCE_STATES: ReadonlySet<string> = new Set<string>([
  "live",
  "quiet",
  "stalled",
  "absent",
  "discarded"
]);

/** Decoded presence facts for one discovered peer. `presenceState`
 *  is null when the framework has not classified the peer yet (the
 *  UI renders that as "unknown"). */
export interface PeerPresence {
  presenceState: PresenceState | null;
  lastTransitionAtMs: number | null;
  network: string | null;
}

/** Validate a raw `presence_state` value against the five-state
 *  domain. Returns null for null / missing / any unrecognised
 *  value - the UI renders null as "unknown". */
export function decodePresenceState(raw: unknown): PresenceState | null {
  return typeof raw === "string" && PRESENCE_STATES.has(raw)
    ? (raw as PresenceState)
    : null;
}

/** Decode the three presence fields the framework attaches to each
 *  `list_discovered_peers` entry: `presence_state`,
 *  `last_transition_at_ms`, `network`. All three are Option fields
 *  - absent / null is tolerated and yields nulls. */
export function decodePeerPresence(entry: unknown): PeerPresence {
  if (!isObject(entry)) {
    return { presenceState: null, lastTransitionAtMs: null, network: null };
  }
  return {
    presenceState: decodePresenceState(entry["presence_state"]),
    lastTransitionAtMs: numberField(entry, "last_transition_at_ms"),
    network: stringField(entry, "network")
  };
}

/** Generic dispatch-result shape produced by `WsTransport.dispatch`.
 *  Mirrored here as a structural type so the classifier below has no
 *  dependency on the transport implementation. */
interface DispatchResult {
  value?: unknown;
  error?: unknown;
}

/** Outcome of classifying a `roster_snap` dispatch result. `ok: true`
 *  carries the parsed snap value; `ok: false` carries an operator-
 *  facing message ready to surface in the SnapStatusBar. */
export type SnapDispatchOutcome<TSnap> =
  | { ok: true; snap: TSnap }
  | { ok: false; message: string };

/** Classify a `roster_snap` dispatch result into either a parsed snap
 *  or an operator-facing error message.
 *
 *  The classifier is parametric over the snap-decoder function so this
 *  module stays free of the per-snap decoding helpers + the wider hook
 *  surface; tests can inject any compatible decode function. The hook
 *  in `useMultiroomState.ts` wires the real `decodeRosterSnap`.
 *
 *  Failure categories are distinguished here so that all snap
 *  failures surface a structured operator message rather than a
 *  silent `null`:
 *
 *  - Dispatch-level error (`result.error` present): the framework
 *    refused, the transport timed out, or capability gating fired.
 *    `humaniseSnapError` extracts the operator-readable message.
 *  - Decode-level failure (`decodeFn(value)` returns null): the
 *    framework accepted the dispatch but the response shape did not
 *    match the documented envelope. Surface a structured message so
 *    the operator knows the snap was attempted but is unusable. */
export function classifyRosterSnapResult<TSnap>(
  result: DispatchResult,
  decodeFn: (value: unknown) => TSnap | null
): SnapDispatchOutcome<TSnap> {
  if (result.error !== undefined) {
    return { ok: false, message: humaniseSnapError(result.error) };
  }
  const snap = decodeFn(result.value);
  if (snap === null) {
    return {
      ok: false,
      message:
        t("multiroom.err.snapUnparsable")
    };
  }
  return { ok: true, snap };
}

/** Convert an arbitrary error envelope from the WS transport into a
 *  single-line operator message. Handles strings (passed through),
 *  structured `{ message }` envelopes, and `{ subclass }` envelopes
 *  that fall out of the framework's typed-error contract. Anything
 *  else falls back to a generic message; the diagnosis path is the
 *  console log on the transport side rather than the operator banner. */
export function humaniseSnapError(err: unknown): string {
  if (typeof err === "string" && err.length > 0) return err;
  if (isObject(err)) {
    const message = stringField(err, "message");
    if (message !== null && message.length > 0) return message;
    const subclass = stringField(err, "subclass");
    if (subclass !== null && subclass.length > 0) {
      return t("multiroom.err.snapRefused", { subclass });
    }
  }
  return t("multiroom.err.snapUnknown");
}

// Structural duplicate of the MoveMemberResult tagged union from
// useMultiroomState.ts. Duplicated here so the move-self transition
// function below is testable without importing the hook file. Keep
// the two definitions in sync; the duplication is intentional and
// narrow (three variants, two with one field).
export type MoveMemberResultShape =
  | { kind: "moved" }
  | {
      kind: "successor_required";
      departingDeviceId: string;
      eligibleDeviceIds: ReadonlyArray<string>;
    }
  | { kind: "failed"; message: string };

/** UI state transition for the move-self path after a `move_member`
 *  dispatch. Three outcomes:
 *
 *  - `completed`: the framework moved the device; close the picker.
 *  - `successorRequired`: the framework refused to auto-elect a new
 *    leader for the source group; the operator must pick one before
 *    the move can land. Operator sees an inline SuccessorPicker
 *    pre-bound to the destination group; selection re-dispatches with
 *    `successor_device_id` set. This is the audit-flagged path that
 *    previously fell into a no-progress state.
 *  - `showError`: dispatch-level failure; surface the message.
 *
 *  The transition function is parametric over the source-group id +
 *  destination context so the caller can preserve the move target
 *  across the successor-picker round-trip. Pure / no I/O - testable
 *  in `tests/contracts/`. */
export type MoveSelfTransition =
  | { kind: "completed" }
  | {
      kind: "successorRequired";
      departingDeviceId: string;
      eligibleDeviceIds: ReadonlyArray<string>;
      toGroupId: string;
      toGroupName: string;
    }
  | { kind: "showError"; message: string };

export function moveSelfTransition(
  result: MoveMemberResultShape,
  toGroupId: string,
  toGroupName: string
): MoveSelfTransition {
  if (result.kind === "moved") {
    return { kind: "completed" };
  }
  if (result.kind === "failed") {
    return { kind: "showError", message: result.message };
  }
  // successor_required - carry the destination context forward so
  // the second dispatch (with successor_device_id) can target it.
  return {
    kind: "successorRequired",
    departingDeviceId: result.departingDeviceId,
    eligibleDeviceIds: result.eligibleDeviceIds,
    toGroupId,
    toGroupName
  };
}

/** How clock sync is shaped for a group, as the framework derives it on
 *  read. Missing or unknown reads as flat_fanout. */
export type ClockTopology = "flat_fanout" | "two_hop";

/** One stored member delay: the member's kind (device or group), its id,
 *  and its milliseconds. Recorded and read back. On playback, this device
 *  applies its own stored device delay; a group-kind delay is the parent
 *  delay for the devices in that member group, and is not added as this
 *  device's own delay. */
export interface MemberDelayEntry {
  kind: string;
  memberId: string;
  delayMs: number;
}

export interface GroupStructure {
  /** Group ids of the member groups - never device ids. */
  memberGroupIds: string[];
  clockTopology: ClockTopology;
  /** Every delay entry, in record order; a stored 0 stays 0. */
  memberDelays: MemberDelayEntry[];
}

/** Read member_groups, clock_topology and member_delays from one group
 *  record. A missing member_groups or member_delays is an empty list; a
 *  missing or unknown clock_topology is flat_fanout. The device-id list
 *  (members) is not read here. */
export function decodeGroupStructure(entry: unknown): GroupStructure {
  const out: GroupStructure = { memberGroupIds: [], clockTopology: "flat_fanout", memberDelays: [] };
  if (!isObject(entry)) return out;
  const groups = entry["member_groups"];
  if (Array.isArray(groups)) {
    for (const g of groups) if (typeof g === "string" && g.length > 0) out.memberGroupIds.push(g);
  }
  const topology = entry["clock_topology"];
  if (topology === "two_hop") out.clockTopology = "two_hop";
  const delays = entry["member_delays"];
  if (Array.isArray(delays)) {
    for (const d of delays) {
      if (!isObject(d)) continue;
      const kind = stringField(d, "kind");
      const memberId = stringField(d, "member_id");
      const delayMs = d["delay_ms"];
      if (kind === null || memberId === null || typeof delayMs !== "number" || !Number.isInteger(delayMs) || delayMs < 0) continue;
      out.memberDelays.push({ kind, memberId, delayMs });
    }
  }
  return out;
}

/** The largest stored member delay the framework accepts. */
export const MEMBER_DELAY_MAX_MS = 2000;

/** The set_member_delay payload for one listed member, or null - nothing
 *  is sent. The draft must be a whole number from 0 through 2000 as
 *  typed; a blank, a non-integer or an out-of-range value is refused, never
 *  clamped. member_kind is the listed token, device or group. */
export function memberDelayPayload(
  groupId: string,
  kind: string,
  memberId: string,
  draft: string
): { group_id: string; member_kind: "device" | "group"; member_id: string; delay_ms: number } | null {
  if (groupId.length === 0 || memberId.length === 0) return null;
  if (kind !== "device" && kind !== "group") return null;
  const text = draft.trim();
  if (!/^[0-9]+$/.test(text)) return null;
  const ms = Number(text);
  if (!Number.isInteger(ms) || ms < 0 || ms > MEMBER_DELAY_MAX_MS) return null;
  return { group_id: groupId, member_kind: kind, member_id: memberId, delay_ms: ms };
}

/** The groups Add member offers as member groups: every group except this
 *  one. Nothing else is filtered: a group the steward refuses (a second
 *  parent, a third level) is still offered and its refusal is shown. */
export function memberGroupCandidates<G extends { groupId: string }>(
  groups: ReadonlyArray<G>,
  thisGroupId: string
): G[] {
  return groups.filter((g) => g.groupId !== thisGroupId);
}

/** The groups the Add member dialog lists: the candidates that are not
 *  already a member of this group. An add of an existing member appends
 *  nothing and keeps its stored delay, so it is not offered. Nothing else is
 *  dropped: a group the steward refuses for a second parent or a third level
 *  is still offered and its refusal is shown. */
export function addableMemberGroups<G extends { groupId: string }>(
  candidates: ReadonlyArray<G>,
  memberGroupIds: ReadonlyArray<string>
): G[] {
  return candidates.filter((g) => !memberGroupIds.includes(g.groupId));
}

/** The hint for an empty groups list in the Add member dialog. With no
 *  other group at all, there are no other groups; with other groups that
 *  are all already members, every other group is already in this group. */
export function emptyMemberGroupsHint(
  candidateCount: number
): "multiroom.noOtherGroups" | "multiroom.allOtherGroupsAlreadyMembers" {
  return candidateCount === 0 ? "multiroom.noOtherGroups" : "multiroom.allOtherGroupsAlreadyMembers";
}

/** The groups Move offers for one listed member group: every group except
 *  this group and except the member group itself. Nothing else is filtered:
 *  a group the steward refuses for depth or a parent is still offered and
 *  its refusal is shown. */
export function memberGroupMoveTargets<G extends { groupId: string }>(
  groups: ReadonlyArray<G>,
  thisGroupId: string,
  memberGroupId: string
): G[] {
  return groups.filter((g) => g.groupId !== thisGroupId && g.groupId !== memberGroupId);
}

/** The name of the one group that holds this group, from the groups the page
 *  already holds: exactly one group, other than this group, whose member
 *  groups include this group's id. Its display name, or its id when the name
 *  is empty. No such group, or two or more, gives null; this group never
 *  counts as its own parent. */
export function parentGroupName(
  groups: ReadonlyArray<{ groupId: string; displayName: string; memberGroupIds: ReadonlyArray<string> }>,
  thisGroupId: string
): string | null {
  const parents = groups.filter((g) => g.groupId !== thisGroupId && g.memberGroupIds.includes(thisGroupId));
  const p = parents[0];
  if (parents.length !== 1 || p === undefined) return null;
  return p.displayName.length > 0 ? p.displayName : p.groupId;
}

/** The delay the one group that holds this group stores for it, from the
 *  groups the page already holds. The parent is found as parentGroupName
 *  finds it; with no sole parent there is no number. The number is the one
 *  group-kind entry on that parent whose id is this group: none is 0; a
 *  device-kind entry with the same id is not it; two or more give null,
 *  neither summed nor the first taken. */
export function parentGroupDelayMs(
  groups: ReadonlyArray<{
    groupId: string;
    memberGroupIds: ReadonlyArray<string>;
    memberDelays: ReadonlyArray<{ kind: string; memberId: string; delayMs: number }>;
  }>,
  thisGroupId: string
): number | null {
  const parents = groups.filter((g) => g.groupId !== thisGroupId && g.memberGroupIds.includes(thisGroupId));
  const p = parents[0];
  if (parents.length !== 1 || p === undefined) return null;
  const entries = p.memberDelays.filter((d) => d.kind === "group" && d.memberId === thisGroupId);
  const only = entries[0];
  if (entries.length === 0) return 0;
  if (entries.length !== 1 || only === undefined) return null;
  return only.delayMs;
}

/** The delay this group stores for one listed member group, from this
 *  group's member delays already on the page: the one group-kind entry
 *  whose id is that member group. None is 0; a device-kind entry with the
 *  same id is left out; two or more give null, neither summed nor the
 *  first taken. */
export function memberGroupStoredDelayMs(
  delays: ReadonlyArray<{ kind: string; memberId: string; delayMs: number }>,
  memberGroupId: string
): number | null {
  const entries = delays.filter((d) => d.kind === "group" && d.memberId === memberGroupId);
  const only = entries[0];
  if (entries.length === 0) return 0;
  if (entries.length !== 1 || only === undefined) return null;
  return only.delayMs;
}

/** The group Move would send to: the chosen group, only when it is one of
 *  the offered groups and the control is not busy; otherwise null, and Move
 *  is off. */
export function memberGroupMoveTo(
  targets: ReadonlyArray<{ groupId: string }>,
  choice: string,
  busy: boolean
): string | null {
  if (busy || choice.length === 0) return null;
  return targets.some((g) => g.groupId === choice) ? choice : null;
}

/** The names to show for a group's member groups, from the groups the page
 *  already holds: id to displayName, for each listed id that is loaded. An
 *  id with no loaded group is left out, so the row shows the id. */
export function memberGroupNames(
  ids: ReadonlyArray<string>,
  groups: ReadonlyArray<{ groupId: string; displayName: string }>
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const g = groups.find((x) => x.groupId === id);
    if (g !== undefined && g.displayName.length > 0) out.set(id, g.displayName);
  }
  return out;
}

/** The key for one delay entry: its kind and its id, so a device and a group
 *  with the same id stay apart. */
export function memberDelayKey(kind: string, memberId: string): string {
  return kind + ":" + memberId;
}

/** The names to show for a group's delay entries, from what the page already
 *  holds: a device entry from the domain members, a group entry from the
 *  groups. Keyed by memberDelayKey. An entry with no loaded member, or an
 *  empty name, is left out, so the row shows the id. */
export function memberDelayNames(
  delays: ReadonlyArray<{ kind: string; memberId: string }>,
  devices: ReadonlyArray<{ deviceId: string; displayName: string }>,
  groups: ReadonlyArray<{ groupId: string; displayName: string }>
): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const d of delays) {
    let name: string | undefined;
    if (d.kind === "device") name = devices.find((x) => x.deviceId === d.memberId)?.displayName;
    else if (d.kind === "group") name = groups.find((x) => x.groupId === d.memberId)?.displayName;
    if (name !== undefined && name.length > 0) out.set(memberDelayKey(d.kind, d.memberId), name);
  }
  return out;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stringField(obj: Record<string, unknown>, key: string): string | null {
  const v = obj[key];
  return typeof v === "string" ? v : null;
}

function numberField(obj: Record<string, unknown>, key: string): number | null {
  const v = obj[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function boolField(obj: Record<string, unknown>, key: string): boolean | null {
  const v = obj[key];
  return typeof v === "boolean" ? v : null;
}
