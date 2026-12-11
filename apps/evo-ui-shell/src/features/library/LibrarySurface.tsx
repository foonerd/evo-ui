// LibrarySurface - music library browse view + source management.
//
// Top section: source rows with state badge + per-source actions
// (Wake / Probe / Update / Remove; Remove hidden on local-internal
// per the framework's non-removable-floor-source invariant).
//
// Bottom section: breadcrumb-driven browse of the currently
// selected source. Directory entries navigate; playlist entries
// load/append to the queue. Track-shaped results (file entries)
// render as ruled TrackTiles - toolbox: heart toggle +
// append-to-queue (queue.enqueue) + THE browse kebab (Play now /
// Play next / Add to queue / Clear and play / Add to playlist /
// Save as playlist). Play now appends and plays that file
// (queue kept). Clear and play is the composed replace-and-play
// (audioQueue.playNow). A file tile tap does nothing.
// Directory rows stay navigation rows (containers, not tracks) with
// the same toolbox shape: a Play now button + THE same kebab,
// resolved server-side per folder; DLNA containers use the
// container verb. Playlist rows are two icon actions. When the
// source is Offline, the browse returns stale:true + a stale
// banner is shown.

import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import {
  CalendarDays,
  ChevronRight,
  Disc3,
  EyeOff,
  Folder,
  FolderOpen,
  FolderTree,
  Heart,
  LayoutGrid,
  List,
  ListMusic,
  ListPlus,
  Loader2,
  Mic,
  MicOff,
  Music,
  Play,
  Plus,
  RotateCw,
  Search,
  Tags,
  TrendingUp,
  History,
  User,
  X
} from "lucide-preact";
import {
  ConfirmDialog,
  PlaylistPickerDialog,
  PromptDialog
} from "../../components/dialogs";
import { useUsbDrives } from "../sources/useUsbDrives";
import {
  UsbRemovalHeartbeat,
  UsbSafeToRemoveModal
} from "../sources/UsbRemovalHeartbeat";
import {
  usbRemovalMatches,
  type UsbRemoval,
  type UsbRemovalStage
} from "../sources/usb-drives-decoders";
import { TrackTile } from "../../components/TrackTile";
import { KebabMenu } from "../../components/KebabMenu";
import {
  ListTextModeControl,
  type ListTextModeOverride
} from "../../components/ListTextModeControl";
import type { TextOverflowMode } from "../../components/ScrollingText";
import { useLibrary } from "./useLibrary";
import { withoutAlbum } from "./forget-album";
import { SUGGEST_PAUSE_MS } from "./suggest";
import { searchVoiceDispatcher, voiceErrorLine } from "./search-voice";
import { startVoiceInput, type VoiceSession } from "../../runtime/input/voice";
import {
  formatFinishedAt,
  type PlayCount,
  type PlayRecord
} from "./play-history";
import {
  LibraryRetractHeartbeat,
  LibraryScanHeartbeat
} from "./LibraryScanHeartbeat";
import {
  libraryRetractHeartbeat,
  libraryScanHeartbeat,
  scanProgressLine
} from "./scan-progress-line";
import { removeSourceMessageKey } from "./remove-source-copy";
import { removeNeedsSitting } from "./remove-household";
import { isHouseholdLocked } from "../../runtime/authz-classify";
import { useHouseholdModal } from "../household/HouseholdModalHost";
import { useStepUpSitting } from "../household/useStepUpSitting";
import {
  browseFollow,
  browseRefusalIsMissingStore,
  selectedStoreOrFloor,
  sourceRowSignature,
  walkUpPaths,
  FALLBACK_SOURCE_ID,
  type BrowsedSource
} from "./browse-follow";
import { FacetTile } from "./FacetTile";
import {
  browseQueueKebabItems,
  type BrowseQueueMode
} from "./browse-kebab";
import { artworkSrc } from "./artwork-src";
import { applyArtworkSize, readArtworkSize } from "./artwork-size";
import { useAudioQueue } from "../queue/useAudioQueue";
import type {
  Selection,
  EnqueueSelectionMode
} from "../queue/useAudioQueue";

type QueueMode = BrowseQueueMode;
const toVerbMode = (m: Exclude<QueueMode, "now">): EnqueueSelectionMode =>
  m === "replace" ? "replace" : m;

type BrowsePlaylistTarget =
  | { kind: "uris"; name: string; uris: string[] }
  | { kind: "criteria"; name: string; selection: Selection }
  | { kind: "container"; name: string; uri: string };

/** Stored-playlist name from a browse title. MPD refuses `/`,
 *  control characters, and empty; `__` is reserved for system
 *  lists. */
function storedPlaylistName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\//g, "-");
  const unreserved = cleaned.startsWith("__") ? `_${cleaned.slice(2)}` : cleaned;
  const clipped = unreserved.slice(0, 128);
  return clipped.length > 0 ? clipped : "playlist";
}
import { useFavourites } from "../favourites/useFavourites";
import { usePlaylists } from "../playlist/usePlaylists";
import {
  formatSourceKind,
  formatSourceState,
  isRemovable,
  type BrowseLibraryResponse,
  type FacetBrowseResponse,
  type FacetEntry,
  type FacetKind,
  type SearchLibraryResponse,
  type LibraryEntry,
  type SourceRecord
} from "./library-decoders";
import { t, tn } from "../../runtime/i18n";
import { useLocale } from "../../runtime/use-locale";

type CollectionViewMode = "list" | "tile";

// Browse mode: the classic folder walk, or one of the framework's tag
// dimensions (library.browse_by_<facet>). Folder walks directories;
// the dimension modes list the distinct tag values, and selecting one
// drills to its tracks.
type BrowseMode = "folder" | FacetKind;

// Session cache of facet enumerations, keyed by `${sourceId}:${facet}`.
// Switching Artist/Album/Genre/Year tabs (or leaving and returning)
// reuses the last list instead of re-dispatching browse_by_* and
// re-running the MPD list + enrich roundtrips. Refresh forces a reload;
// a library scan should invalidate (handled by the caller).
const FACET_CACHE = new Map<string, FacetBrowseResponse>();

/** After library.remove_source answered ok for a USB source, how long
 *  the glass waits for the sources republish that drops it before it
 *  paints "the volume is off but the library still holds its tracks".
 *  The republish is issued before the reply, so this only ever fires
 *  on a missed frame. It never advances a stage and never opens the
 *  modal. */
const USB_REMOVE_LIST_GRACE_MS = 4000;

const BROWSE_MODES: { id: BrowseMode; icon: typeof Folder; labelKey: string }[] =
  [
    { id: "folder", icon: FolderTree, labelKey: "library.mode.folder" },
    { id: "artist", icon: User, labelKey: "library.mode.artist" },
    { id: "album", icon: Disc3, labelKey: "library.mode.album" },
    { id: "genre", icon: Tags, labelKey: "library.mode.genre" },
    { id: "year", icon: CalendarDays, labelKey: "library.mode.year" }
  ];

interface LibrarySurfaceProps {
  /** Optional: when set, the surface focuses on this source on
   *  mount. Default is local-internal. */
  defaultSourceId?: string;
  /** Fired once after a (changed) defaultSourceId has been focused, so the
   *  caller can clear its one-shot deep-link target (e.g. Sources ->
   *  "Open in Library"). */
  onDefaultSourceApplied?: () => void;
  /** Shared list-vs-tile mode, controlled centrally so the
   *  Appearance setting applies uniformly across Queue,
   *  Library, Favourites, Playlists, and Multi-room. */
  viewMode: CollectionViewMode;
  onViewModeChange: (mode: CollectionViewMode) => void;
  /** Resolved boolean from Settings -> Appearance -> Classical
   *  metadata. False suppresses the strip regardless of tags. */
  showClassicalStrip: boolean;
  /** RESOLVED long-text mode for the track-shaped (file) tiles. */
  textMode: TextOverflowMode;
  /** Raw Aa override (ui.list.text_mode.browse). */
  textModeOverride: ListTextModeOverride;
  onTextModeOverrideChange: (mode: ListTextModeOverride) => void;
}

// Classify a browse failure so the notice can say "took too long"
// (DLNA ContentDirectory / SOAP timeouts are common on Jellyfin/Plex-
// class servers) rather than a flat "couldn't load". Matches the
// framework's Transient/deadline vocabulary case-insensitively.
function isTimeoutMessage(message: string): boolean {
  return /timeout|timed out|deadline|took too long|transient/i.test(message);
}

export function LibrarySurface({
  defaultSourceId,
  onDefaultSourceApplied,
  viewMode,
  onViewModeChange,
  showClassicalStrip,
  textMode,
  textModeOverride,
  onTextModeOverrideChange
}: LibrarySurfaceProps) {
  useLocale();
  // The artwork_resolved subscription is mounted once by the shell, so a
  // landing reaches every list surface, not only this one.
  const library = useLibrary();
  const sources = library.sources;
  const scanBeat = useMemo(
    () => libraryScanHeartbeat(sources, library.scanProgress),
    [sources, library.scanProgress]
  );
  const retractBeat = useMemo(
    () => libraryRetractHeartbeat(sources, library.scanProgress),
    [sources, library.scanProgress]
  );
  // Read-only watch of storage_usb_drives.removal so USB Remove
  // can name each stage the backend actually publishes. This
  // hook also exposes mount/repair/rename; Library never calls
  // those.
  const usb = useUsbDrives();
  const audioQueue = useAudioQueue();
  const fav = useFavourites();
  const playlists = usePlaylists();
  const [addToPlaylistTarget, setAddToPlaylistTarget] =
    useState<BrowsePlaylistTarget | null>(null);
  const [saveAsTarget, setSaveAsTarget] =
    useState<BrowsePlaylistTarget | null>(null);
  // Derive a fast lookup of which URIs are already favourited
  // from the live audio_favourites subject. Avoids one
  // is_favourite call per row.
  const favouriteUris = useMemo(() => {
    const set = new Set<string>();
    fav.state?.items.forEach((item) => set.add(item.uri));
    return set;
  }, [fav.state]);
  // Browse-tile enrichment (real title + artist + lazy cover art).
  // Default ON: the resolver is concurrency-safe (8-parallel gate) and
  // TrackTile lazy-loads, so only visible tiles fetch and same-album
  // tiles share one mpd-album URL - the original reason for gating it
  // off (fetch storm) no longer applies. Set localStorage
  // evo.ui.browseArtwork = "off" to fall back to filename-only tiles.
  const browseArtworkOn = useMemo(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem("evo.ui.browseArtwork") !== "off";
    } catch {
      return true;
    }
  }, []);
  const [selectedSource, setSelectedSource] = useState<string>(
    defaultSourceId ?? "local-internal"
  );
  // Deep-link: when the caller sets a new defaultSourceId (e.g. Sources ->
  // "Open in Library" for a just-mounted NAS), focus it, then signal the
  // caller to clear its one-shot target so it does not stick.
  useEffect(() => {
    if (defaultSourceId) {
      setSelectedSource(defaultSourceId);
      onDefaultSourceApplied?.();
    }
    // defaultSourceId is the trigger; setters are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultSourceId]);
  const [browseState, setBrowseState] = useState<BrowseLibraryResponse | null>(
    null
  );
  // A failed browse (media-server offline, or a SOAP ContentDirectory
  // timeout) must read as an honest error, NOT a perpetual "Loading" -
  // browseState stays null on failure, so without this the folder view
  // spins forever. `timeout` picks the "took too long" copy over the
  // generic failure copy.
  const [browseError, setBrowseError] = useState<
    { message: string; timeout: boolean } | null
  >(null);
  // DLNA navigation trail. A DLNA path is a single opaque ContentDirectory
  // object id per level, NOT a "/"-joined filesystem path, so crumbs can't
  // be derived by splitting the path (that shows the raw id and never
  // accumulates). Instead we push {name, objectId} as the operator drills
  // in, so the breadcrumb reads "Music / Family Music" and each crumb can
  // navigate back up. Reset when the source changes.
  const [dlnaTrail, setDlnaTrail] = useState<{ name: string; path: string }[]>(
    []
  );
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>("");
  // Browse-by-dimension state. browseMode selects folder vs a tag
  // facet; facetState holds the facet value list; drill/drillTracks
  // hold the selected value and its resolved tracks (interim: via
  // search_library until the framework browse_by_* verbs accept a facet
  // selector and return the matching tracks directly).
  const [browseMode, setBrowseMode] = useState<BrowseMode>("folder");
  const [facetState, setFacetState] = useState<FacetBrowseResponse | null>(null);
  const [drill, setDrill] = useState<{ facet: FacetKind; value: string } | null>(
    null
  );
  const [drillTracks, setDrillTracks] = useState<LibraryEntry[] | null>(null);

  const runAction = useCallback(
    async (
      label: string,
      operation: () => Promise<{ ok: boolean; message?: string }>
    ): Promise<boolean> => {
      if (busy) return false;
      setBusy(true);
      setFeedback(t("collection.feedback.working", { label }));
      try {
        const result = await operation();
        if (result.ok) {
          setFeedback("");
          return true;
        }
        setFeedback(
          result.message ?? t("collection.feedback.incomplete", { label })
        );
        return false;
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        setFeedback(t("collection.feedback.failed", { label, detail }));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [busy]
  );

  // Play history (D1 + D2): Recently played and Most played. Not browse
  // modes, not tied to the selected source, available on a media server.
  // Opening one is one read with the envelope version only; the list is
  // what the answer carries. Pressing the open control again closes it.
  type HistoryView =
    | { kind: "recent"; rows: PlayRecord[] }
    | { kind: "most"; rows: PlayCount[] };
  const [historyView, setHistoryView] = useState<HistoryView | null>(null);
  const [historyLoading, setHistoryLoading] = useState<"recent" | "most" | null>(null);
  const recentlyPlayed = library.recentlyPlayed;
  const mostPlayed = library.mostPlayed;
  const onOpenHistory = useCallback((kind: "recent" | "most") => {
    if (historyView?.kind === kind) {
      setHistoryView(null);
      return;
    }
    setHistoryLoading(kind);
    void (async () => {
      try {
        if (kind === "recent") {
          const r = await recentlyPlayed();
          if (r.ok) setHistoryView({ kind: "recent", rows: r.value });
          else setFeedback(r.message);
        } else {
          const r = await mostPlayed();
          if (r.ok) setHistoryView({ kind: "most", rows: r.value });
          else setFeedback(r.message);
        }
      } finally {
        setHistoryLoading(null);
      }
    })();
  }, [historyView, recentlyPlayed, mostPlayed]);

  // Forget a track (E1): one control on a file tile, confirmed on a
  // dialog. Confirm is one request with the file's uri; after the answer
  // the URI leaves every list on screen - browse entries, the facet drill,
  // an open history panel - with no second read. Not a queue action; the
  // browse kebab's six ids are untouched. A directory has no such control.
  const [forgetTarget, setForgetTarget] = useState<LibraryEntry | null>(null);
  const onForgetFile = useCallback((entry: LibraryEntry) => {
    if (entry.kind !== "file") return;
    setForgetTarget(entry);
  }, []);
  const dropForgottenUri = useCallback((uri: string) => {
    setBrowseState((cur) =>
      cur === null
        ? cur
        : { ...cur, entries: cur.entries.filter((e) => e.uri !== uri) }
    );
    setDrillTracks((cur) =>
      cur === null ? cur : cur.filter((e) => e.uri !== uri)
    );
    setHistoryView((cur) => {
      if (cur === null) return cur;
      if (cur.kind === "recent") {
        return { kind: "recent", rows: cur.rows.filter((r) => r.uri !== uri) };
      }
      return { kind: "most", rows: cur.rows.filter((r) => r.uri !== uri) };
    });
  }, []);

  // Forget an album (E2): one control on an album tile, confirmed on a
  // dialog. Confirm is one request by the identity the album drill uses
  // (album_id, else title + parent artist); after the answer the tile
  // leaves the album list and an open drill of that album drops its
  // tracks, with no second read. Artist, genre and year tiles get no
  // such control; the file keeps its own.
  // The dialog remembers which source's album list the tile came from:
  // the operator may switch mode or source while it is open, and the
  // confirm still forgets that album without touching any other list.
  const [forgetAlbumTarget, setForgetAlbumTarget] = useState<{
    entry: FacetEntry;
    sourceId: string;
  } | null>(null);
  const onForgetAlbum = useCallback((entry: FacetEntry) => {
    setForgetAlbumTarget({ entry, sourceId: selectedSource });
  }, [selectedSource]);
  const dropForgottenAlbum = useCallback((target: { entry: FacetEntry; sourceId: string }) => {
    // The album cache is written from the album cache only - never from
    // whatever list is on screen.
    const key = `${target.sourceId}:album`;
    const cached = FACET_CACHE.get(key);
    if (cached !== undefined) {
      FACET_CACHE.set(key, { ...cached, entries: withoutAlbum(cached.entries, target.entry) });
    }
    // The painted list is filtered only when it is that source's album list.
    if (browseMode === "album" && selectedSource === target.sourceId) {
      setFacetState((cur) =>
        cur === null ? cur : { ...cur, entries: withoutAlbum(cur.entries, target.entry) }
      );
    }
    if (drill?.facet === "album" && drill.value === target.entry.value) {
      setDrillTracks([]);
    }
  }, [browseMode, drill, selectedSource]);

  // Search (F1): one field, submitted. One request per submit with the
  // query alone - no source_ids, so every enabled source is searched. The
  // results are painted in the answer's order; a hit the decoder kept (a
  // dlna: file included) is THE file tile, so its Play now is the
  // existing play of that URI. Sources named in stale_sources are shown.
  const [searchDraft, setSearchDraft] = useState<string>("");
  const [searchState, setSearchState] = useState<
    (SearchLibraryResponse & { query: string }) | null
  >(null);
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const searchLibrary = library.searchLibrary;
  // The one search path. The form submit and a chosen suggestion both go
  // through it; library.search_library is sent from here and nowhere
  // else on the surface.
  const submitSearch = useCallback((query: string) => {
    setSearchLoading(true);
    void (async () => {
      try {
        const r = await searchLibrary(query);
        if (r.ok) {
          setSearchState({ ...r.value, query });
          setFeedback("");
        } else {
          setFeedback(r.message);
        }
      } finally {
        setSearchLoading(false);
      }
    })();
  }, [searchLibrary]);
  const onSubmitSearch = useCallback((event: Event) => {
    event.preventDefault();
    const query = searchDraft.trim();
    if (query.length === 0) return;
    submitSearch(query);
  }, [searchDraft, submitSearch]);

  // Suggestions (F2): a keystroke neither searches nor suggests at once.
  // When typing pauses, one library.suggest with the latest prefix; a
  // later keystroke replaces the pending prefix. An empty field (spaces
  // included) sends nothing and clears the list. A stale answer - one
  // that lands after a newer prefix - is dropped, not painted.
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const suggestTimer = useRef<number | null>(null);
  const suggestSeq = useRef<number>(0);
  const suggest = library.suggest;
  const onSearchInput = useCallback((value: string) => {
    setSearchDraft(value);
    if (suggestTimer.current !== null) {
      window.clearTimeout(suggestTimer.current);
      suggestTimer.current = null;
    }
    const prefix = value.trim();
    if (prefix.length === 0) {
      suggestSeq.current += 1;
      setSuggestions([]);
      return;
    }
    suggestTimer.current = window.setTimeout(() => {
      suggestTimer.current = null;
      const seq = ++suggestSeq.current;
      void (async () => {
        const r = await suggest(prefix);
        if (seq !== suggestSeq.current) return;
        setSuggestions(r.ok ? r.value : []);
      })();
    }, SUGGEST_PAUSE_MS);
  }, [suggest]);
  const onChooseSuggestion = useCallback((s: string) => {
    if (suggestTimer.current !== null) {
      window.clearTimeout(suggestTimer.current);
      suggestTimer.current = null;
    }
    suggestSeq.current += 1;
    setSuggestions([]);
    setSearchDraft(s);
    const query = s.trim();
    if (query.length === 0) return;
    submitSearch(query);
  }, [submitSearch]);
  useEffect(
    () => () => {
      if (suggestTimer.current !== null) window.clearTimeout(suggestTimer.current);
    },
    []
  );

  // Voice (F3): one mic beside the field, the browser speech recognition
  // this shell already has. A recognised "search ..." puts the words in
  // the field and goes through submitSearch once; play / pause / next
  // are refused by the mic's own dispatcher - this mic is not a voice
  // plane for anything else. A browser without recognition says so and
  // sends nothing. One utterance, one search: the session stops after it.
  const [voiceState, setVoiceState] = useState<
    { kind: "idle" } | { kind: "listening" } | { kind: "note"; text: string }
  >({ kind: "idle" });
  const voiceSession = useRef<VoiceSession | null>(null);
  const stopVoice = useCallback(() => {
    voiceSession.current?.stop();
    voiceSession.current = null;
  }, []);
  const onVoiceSearch = useCallback((query: string) => {
    if (suggestTimer.current !== null) {
      window.clearTimeout(suggestTimer.current);
      suggestTimer.current = null;
    }
    suggestSeq.current += 1;
    setSuggestions([]);
    setSearchDraft(query);
    stopVoice();
    setVoiceState({ kind: "idle" });
    submitSearch(query);
  }, [stopVoice, submitSearch]);
  const onToggleVoice = useCallback(() => {
    if (voiceSession.current !== null) {
      stopVoice();
      setVoiceState({ kind: "idle" });
      return;
    }
    // A refuse or a note ends the session: the recogniser is stopped first,
    // then the handle is let go, so an idle mic is a stopped session and
    // nothing is left listening. A status from a session the operator has
    // already stopped paints nothing.
    let session: VoiceSession | null = null;
    let ended = false;
    const endWith = (text: string): void => {
      ended = true;
      if (session !== null) session.stop();
      if (voiceSession.current === session) voiceSession.current = null;
      setVoiceState({ kind: "note", text });
    };
    session = startVoiceInput(
      searchVoiceDispatcher(onVoiceSearch),
      (status) => {
        if (voiceSession.current !== session && session !== null && !ended) return;
        if (status.kind === "unsupported") {
          endWith(t("library.voiceUnsupported"));
        } else if (status.kind === "started") {
          if (!ended) setVoiceState({ kind: "listening" });
        } else if (status.kind === "no_match") {
          endWith(t("library.voiceNoMatch", { text: status.text }));
        } else if (status.kind === "dispatched" && status.verb.kind !== "search") {
          endWith(t("library.voiceHint"));
        } else if (status.kind === "error") {
          const line = voiceErrorLine(status.message, window.isSecureContext);
          endWith(t(line.key, line.params));
        } else if (status.kind === "stopped") {
          if (voiceSession.current === session) voiceSession.current = null;
          setVoiceState((cur) => (cur.kind === "listening" ? { kind: "idle" } : cur));
        }
      }
    );
    if (ended) {
      session.stop();
    } else {
      voiceSession.current = session;
    }
  }, [onVoiceSearch, stopVoice]);
  useEffect(() => () => stopVoice(), [stopVoice]);
  const sourceDisplayName = useCallback(
    (id: string): string => sources?.find((s) => s.id === id)?.displayName ?? id,
    [sources]
  );

  // A history row plays the way a library file plays: append, then play
  // that URI (the composition onPlayNowFile uses). No title is fetched.
  const onPlayHistoryRow = useCallback((uri: string) => {
    void runAction(t("collection.playNow"), () =>
      audioQueue.appendAndPlay([uri])
    );
  }, [audioQueue, runAction]);

  // Browse the selected source whenever it changes (or on mount).
  // Source change clears the path back to root for a clean entry
  // point - operators expect the source picker to reset the cursor.
  // A later response from an older ask must not paint: a slow DLNA
  // folder and a newer navigation (or a stale root fetch) would
  // otherwise overwrite each other.
  const browse = library.browse;
  const browseGenRef = useRef(0);
  const followRunRef = useRef(0);
  const browseSource = useCallback(
    async (sourceId: string, path: string): Promise<void> => {
      const gen = ++browseGenRef.current;
      followRunRef.current += 1;
      const r = await browse(sourceId, path);
      if (gen !== browseGenRef.current) return;
      if (r.ok) {
        setBrowseState(r.value);
        setBrowseError(null);
        setFeedback("");
      } else if (browseRefusalIsMissingStore(r.message)) {
        // 400 / unknown source is a gone store, not a listing
        // and not Remove. Floor. Do not toast the refuse.
        setBrowseState(null);
        setBrowseError(null);
        setFeedback("");
        if (sourceId !== FALLBACK_SOURCE_ID) {
          setSelectedSource(FALLBACK_SOURCE_ID);
        }
      } else {
        setBrowseState(null);
        setBrowseError({ message: r.message, timeout: isTimeoutMessage(r.message) });
        setFeedback(r.message);
      }
    },
    [browse]
  );

  const loadMoreBrowse = useCallback(async (): Promise<void> => {
    if (browseState === null || browseState.nextPage === null) return;
    const r = await browse(
      selectedSource,
      browseState.path,
      browseState.nextPage
    );
    if (r.ok) {
      setBrowseState({
        ...r.value,
        entries: [...browseState.entries, ...r.value.entries]
      });
      setFeedback("");
    } else {
      setFeedback(r.message);
    }
  }, [browse, browseState, selectedSource]);

  const loadFacet = useCallback(
    async (
      facet: FacetKind,
      sourceId: string,
      force = false
    ): Promise<void> => {
      setDrill(null);
      setDrillTracks(null);
      const key = `${sourceId}:${facet}`;
      if (!force) {
        const cached = FACET_CACHE.get(key);
        if (cached !== undefined) {
          setFacetState(cached);
          setFeedback("");
          return;
        }
      }
      setFacetState(null);
      const r = await library.browseByDimension(facet, sourceId);
      if (r.ok) {
        FACET_CACHE.set(key, r.value);
        setFacetState(r.value);
        setFeedback("");
      } else if (browseRefusalIsMissingStore(r.message)) {
        setFacetState(null);
        setFeedback("");
        if (sourceId !== FALLBACK_SOURCE_ID) {
          setSelectedSource(FALLBACK_SOURCE_ID);
        }
      } else {
        setFacetState(null);
        setFeedback(r.message);
      }
    },
    // library.browseByDimension is a stable useCallback; depending on
    // the whole `library` object (new each render) would loop the
    // effect below and thrash the list.
    [library.browseByDimension]
  );

  // Floor a gone store when the sources list moves. Do not browse.
  // A republish (NAS index heartbeat, an unrelated share remount)
  // used to sit on the same effect as the root fetch, which sent
  // the operator back to Video / Music / Photos mid-DLNA drill.
  useEffect(() => {
    if (sources === null) return;
    const next = selectedStoreOrFloor(
      sources.map((s) => s.id),
      selectedSource
    );
    if (next !== selectedSource) {
      setSelectedSource(next);
    }
  }, [sources, selectedSource]);

  // Fetch on mode / source change. Folder mode walks the root; a
  // dimension mode loads its facet value list. Source change resets
  // both to a clean entry point. The sources *list arriving* is the
  // gate (null → ready). A later republish of that list is not a
  // source change — browseFollow owns that signal.
  const sourcesMissing = sources === null;
  useEffect(() => {
    if (sourcesMissing) return;
    if (browseMode === "folder") {
      setFacetState(null);
      setDrill(null);
      setDrillTracks(null);
      void browseSource(selectedSource, "");
    } else {
      void loadFacet(browseMode, selectedSource);
    }
  }, [browseMode, selectedSource, browseSource, loadFacet, sourcesMissing]);

  // Drill a facet value to its tracks via the exact tag-scoped
  // browse_by_<facet> selector (BRW-1).
  const openDrill = useCallback(
    (facet: FacetKind, value: string) => {
      setDrill({ facet, value });
      setDrillTracks(null);
      void (async () => {
        const r = await library.drillDimension(facet, selectedSource, value);
        if (r.ok) {
          setDrillTracks(r.value);
          setFeedback("");
        } else {
          setDrillTracks([]);
          setFeedback(r.message);
        }
      })();
    },
    [library.drillDimension, selectedSource]
  );

  const clearDrill = useCallback(() => {
    setDrill(null);
    setDrillTracks(null);
  }, []);

  const selected = useMemo(
    () => sources?.find((s) => s.id === selectedSource) ?? null,
    [sources, selectedSource]
  );

  // DLNA sources are ContentDirectory browse-only — tag facets
  // have no MPD substrate. Force folder mode when the operator
  // selects a network_dlna source.
  const isDlnaSource = selected?.kind === "network_dlna";

  useEffect(() => {
    if (isDlnaSource && browseMode !== "folder") {
      setBrowseMode("folder");
    }
  }, [isDlnaSource, browseMode]);

  // Derived: breadcrumb segments from the current browse path.
  // The framework's browse uses "/"-joined paths; root is the
  // empty string. Each crumb is a clickable navigation back up
  // the tree.
  const crumbs = useMemo(() => {
    const path = browseState?.path ?? "";
    if (path === "") return [];
    return path.split("/").reduce<{ name: string; path: string }[]>(
      (acc, segment) => {
        const prev = acc[acc.length - 1]?.path ?? "";
        const combined = prev === "" ? segment : `${prev}/${segment}`;
        acc.push({ name: segment, path: combined });
        return acc;
      },
      []
    );
  }, [browseState?.path]);

  // A new source starts at root with an empty trail.
  useEffect(() => {
    setDlnaTrail([]);
  }, [selectedSource]);

  const onNavigateEntry = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind === "directory") {
        if (isDlnaSource) {
          setDlnaTrail((prev) => [
            ...prev,
            { name: entry.name, path: entry.uri }
          ]);
        }
        void browseSource(selectedSource, entry.uri);
      }
    },
    [browseSource, selectedSource, isDlnaSource]
  );

  // Crumbs shown in the breadcrumb: for DLNA the name trail; for local /
  // NAS the "/"-split path. Navigating a DLNA crumb truncates the trail
  // to that level (step back up); the root crumb clears it.
  const displayCrumbs = isDlnaSource ? dlnaTrail : crumbs;
  const onCrumbNavigate = useCallback(
    (idx: number, path: string) => {
      if (isDlnaSource) {
        setDlnaTrail((prev) => prev.slice(0, idx + 1));
      }
      void browseSource(selectedSource, path);
    },
    [isDlnaSource, browseSource, selectedSource]
  );

  // Follow a sources republish for the browsed source. useLibrary applies
  // every audio_library_sources republish to `sources`; the browsed row's
  // signature (state, counts, mount) and the set of source ids the
  // republish carried are what the folder listing can follow. A row that
  // changed - or any source that left the list, since a yanked stick's
  // tree is pruned under the local library too while the local row
  // itself often does not move - refetches the path on screen and, when
  // that path no longer answers (a pruned tree, a scrubbed folder), walks
  // up crumb by crumb to the first path that does, ending at the root. A
  // browsed row that is gone (Remove / yank) falls back to the floor
  // source. An unrelated source's change or arrival leaves this row
  // byte-identical and the id set whole: nothing moves. Folder mode only;
  // no second socket ask; never a reload.
  const browsedNow = useMemo<BrowsedSource | undefined>(
    () =>
      sources === null
        ? undefined
        : { id: selectedSource, sig: sourceRowSignature(selected), ids: sources.map((s) => s.id) },
    [sources, selectedSource, selected]
  );
  const browsedPrevRef = useRef<BrowsedSource | undefined>(undefined);
  const browsePathRef = useRef<string>("");
  browsePathRef.current = browseState?.path ?? "";
  const crumbPathsRef = useRef<string[]>([]);
  crumbPathsRef.current = displayCrumbs.map((c) => c.path);
  useEffect(() => {
    if (browsedNow === undefined) return;
    const prev = browsedPrevRef.current;
    const next = browsedNow;
    browsedPrevRef.current = next;
    const follow = browseFollow(prev, next);
    if (prev !== undefined && prev.id !== next.id) {
      // A source switch: the source-change effect browses the new root;
      // a walk still in flight for the old source must not paint over it.
      followRunRef.current += 1;
    }
    if (follow === "hold") return;
    if (follow === "source-gone") {
      followRunRef.current += 1;
      setSelectedSource(FALLBACK_SOURCE_ID);
      return;
    }
    if (browseMode !== "folder") return;
    const sourceId = next.id;
    const run = ++followRunRef.current;
    browseGenRef.current += 1;
    const crumbPaths = crumbPathsRef.current;
    void (async (): Promise<void> => {
      let last = "";
      for (const path of walkUpPaths(browsePathRef.current, crumbPaths)) {
        const r = await browse(sourceId, path);
        if (run !== followRunRef.current) return;
        if (r.ok) {
          setBrowseState(r.value);
          setBrowseError(null);
          setFeedback("");
          if (isDlnaSource) {
            const at = crumbPaths.indexOf(path);
            setDlnaTrail((prev) => (at >= 0 ? prev.slice(0, at + 1) : []));
          }
          return;
        }
        // A SOAP / deadline miss is not a pruned folder. Walking
        // up would land on Video / Music / Photos and lie.
        if (isTimeoutMessage(r.message)) {
          setBrowseError({ message: r.message, timeout: true });
          setFeedback(r.message);
          return;
        }
        last = r.message;
      }
      // Nothing on this source answers, root included: the honest error,
      // never the listing from before the republish.
      setBrowseState(null);
      setBrowseError({ message: last, timeout: isTimeoutMessage(last) });
      setFeedback(last);
    })();
    // The browsed row is the signal; the rest is read through refs so an
    // unrelated re-render never re-runs the follow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [browsedNow]);

  const onPlaylistEntry = useCallback(
    (entry: LibraryEntry, replace: boolean) => {
      if (entry.kind !== "playlist") return;
      void runAction(
        replace ? t("queue.loadAction") : t("queue.appendAction"),
        () =>
          replace
            ? audioQueue.loadPlaylist(entry.name)
            : audioQueue.appendPlaylist(entry.name)
      );
    },
    [audioQueue, runAction]
  );

  // Play now on one file: append, then play that URI. The live
  // queue is kept. Clear and play is the composed replace
  // (audioQueue.playNow). onEnqueueFile stays Next and Add.
  const onPlayNowFile = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind !== "file") return;
      void runAction(t("collection.playNow"), () =>
        audioQueue.appendAndPlay([entry.uri])
      );
    },
    [audioQueue, runAction]
  );

  const onClearAndPlayFile = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind !== "file") return;
      void runAction(t("collection.clearAndPlay"), () =>
        audioQueue.playNow([entry.uri])
      );
    },
    [audioQueue, runAction]
  );

  const onSaveFile = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind !== "file") return;
      setSaveAsTarget({
        kind: "uris",
        name: storedPlaylistName(entry.title ?? entry.name),
        uris: [entry.uri]
      });
    },
    []
  );

  const onEnqueueFile = useCallback(
    (entry: LibraryEntry, top: boolean) => {
      if (entry.kind !== "file") return;
      const currentPosition = audioQueue.queue?.currentPosition ?? null;
      const position =
        top && currentPosition !== null ? currentPosition + 1 : undefined;
      void runAction(
        top ? t("collection.playNext") : t("collection.addToQueue"),
        () => audioQueue.enqueue([entry.uri], position)
      );
    },
    [audioQueue, runAction]
  );


  // ---- Unified queue / playlist actions (criteria-based) --------
  // One action set over any selection. The plugin's multi-dimensional
  // verbs (queue.enqueue_selection / playlist.save_selection) resolve
  // the criteria to tracks server-side (MPD findadd/searchadd) and
  // apply the mode in one roundtrip - no URI list crosses the wire, so
  // it scales to any library size. Zero-match returns an explicit empty
  // and leaves the queue untouched.
  const facetSelection = useCallback(
    (facet: FacetKind, value: string, artist?: string | null): Selection => {
      const sel: Selection = { dimension: facet, value };
      if (
        facet === "album" &&
        artist !== undefined &&
        artist !== null &&
        artist.length > 0
      ) {
        sel.parent = { tag: "albumartist", value: artist };
      }
      return sel;
    },
    []
  );

  const onFacetQueue = useCallback(
    (
      facet: FacetKind,
      value: string,
      mode: QueueMode,
      artist?: string | null
    ) => {
      const selection = facetSelection(facet, value, artist);
      void runAction(value, () =>
        mode === "now"
          ? audioQueue.appendAndPlaySelection(selection)
          : audioQueue.enqueueSelection(selection, toVerbMode(mode))
      );
    },
    [audioQueue, runAction, facetSelection]
  );

  const onFacetAddToPlaylist = useCallback(
    (facet: FacetKind, value: string, artist?: string | null) => {
      setAddToPlaylistTarget({
        kind: "criteria",
        name: value,
        selection: facetSelection(facet, value, artist)
      });
    },
    [facetSelection]
  );

  const onFacetSave = useCallback(
    (facet: FacetKind, value: string, artist?: string | null) => {
      setSaveAsTarget({
        kind: "criteria",
        name: storedPlaylistName(value),
        selection: facetSelection(facet, value, artist)
      });
    },
    [facetSelection]
  );

  const onDirectoryQueue = useCallback(
    (entry: LibraryEntry, mode: QueueMode) => {
      if (entry.kind !== "directory") return;
      const selection = { dimension: "folder" as const, value: entry.uri };
      void runAction(entry.name, () =>
        mode === "now"
          ? audioQueue.appendAndPlaySelection(selection)
          : audioQueue.enqueueSelection(selection, toVerbMode(mode))
      );
    },
    [audioQueue, runAction]
  );

  // Folder-level queue actions for a DLNA MediaServer container. A
  // network container has no MPD folder substrate, so it can't use the
  // `folder` Criteria path above; enqueueContainer issues one
  // enqueue_selection and surfaces an empty folder as feedback.
  // entry.uri is the container's stable dlna: id.
  const onDlnaContainerQueue = useCallback(
    (entry: LibraryEntry, mode: QueueMode) => {
      if (entry.kind !== "directory") return;
      void runAction(entry.name, () =>
        mode === "now"
          ? audioQueue.appendAndPlayContainer(selectedSource, entry.uri)
          : audioQueue.enqueueContainer(
              selectedSource,
              entry.uri,
              toVerbMode(mode)
            )
      );
    },
    [audioQueue, runAction, selectedSource]
  );

  // Save a DLNA container as a stored playlist of stable dlna: ids
  // (paged server-side). Named from the container's display name.
  const onDlnaContainerSave = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind !== "directory") return;
      setSaveAsTarget({
        kind: "container",
        name: storedPlaylistName(entry.name),
        uri: entry.uri
      });
    },
    []
  );

  // Save a folder as a stored playlist. The plugin resolves the
  // folder dimension to the directory path and MPD's playlistadd
  // expands it recursively - no URI list on the wire. The playlist
  // is named from the folder's DISPLAY name (entry.name), never its
  // URI: the framework's validate_playlist_name refuses the "/" that
  // every folder URI carries.
  const onDirectorySave = useCallback(
    (entry: LibraryEntry) => {
      if (entry.kind !== "directory") return;
      setSaveAsTarget({
        kind: "criteria",
        name: storedPlaylistName(entry.name),
        selection: { dimension: "folder", value: entry.uri }
      });
    },
    []
  );

  const onToggleFavourite = useCallback(
    (entry: LibraryEntry) => {
      const isFav = favouriteUris.has(entry.uri);
      void runAction(
        isFav
          ? t("collection.removeFromFavourites")
          : t("collection.addToFavourites"),
        () =>
          isFav
            ? fav.removeFavourite(entry.uri)
            : fav.addFavourite(entry.uri)
      );
    },
    [fav, favouriteUris, runAction]
  );

  const onWakeSource = useCallback(
    (source: SourceRecord) => {
      void runAction(t("library.wakeAction", { name: source.displayName }), async () => {
        const r = await library.wakeSource(source.id);
        if (r.ok) return { ok: true };
        return { ok: false, message: r.message };
      });
    },
    [library, runAction]
  );

  const onProbeSource = useCallback(
    (source: SourceRecord) => {
      void runAction(t("library.probeAction", { name: source.displayName }), async () => {
        const r = await library.probeSource(source.id);
        if (r.ok) return { ok: true };
        return { ok: false, message: r.message };
      });
    },
    [library, runAction]
  );

  const onUpdateSource = useCallback(
    (source: SourceRecord) => {
      void runAction(t("library.rescanAction", { name: source.displayName }), async () => {
        const r = await library.updateSource(source.id);
        if (r.ok) return { ok: true };
        return { ok: false, message: r.message };
      });
    },
    [library, runAction]
  );

  const [removeTarget, setRemoveTarget] = useState<SourceRecord | null>(null);
  // USB Remove: one library.remove_source, then the large working
  // heartbeat whose stages follow storage_usb_drives.removal only, then
  // the forced "USB device is safe to remove." modal - which opens only
  // once the verb answered ok AND this source has left the library
  // list. No stage is claimed before a frame names it; the frame that
  // was already on the subject when Confirm was pressed is ignored, so
  // a stale removal cannot advance or open anything; no timer advances
  // a stage. If the verb answered ok but the source is still listed
  // after a bounded wait, that is a failure paint, never the modal.
  const [usbRemove, setUsbRemove] = useState<{
    sourceId: string;
    mountPath: string;
    /** The last stage the subject named for THIS remove; null until it
     *  names one. */
    stage: UsbRemovalStage | null;
    verbDone: boolean;
  } | null>(null);
  const [usbSafeModal, setUsbSafeModal] = useState(false);
  // The removal frame already on the subject at Confirm - stale by
  // definition - so only a frame that arrived after it counts.
  const staleRemovalRef = useRef<UsbRemoval | null>(null);
  const onRemoveSource = useCallback(
    (source: SourceRecord) => {
      setRemoveTarget(source);
    },
    []
  );

  // Remove and the household. A household lock paints the one household
  // line and opens the one household door. When the household protects
  // the sources group and no sitting is cached, the one existing card is
  // asked before Remove is sent; cancel sends nothing.
  const household = useHouseholdModal();
  const sitting = useStepUpSitting();
  const admitRemove = useCallback(async (): Promise<boolean> => {
    if (
      !removeNeedsSitting(household?.household.snapshot ?? null, sitting.live)
    ) {
      return true;
    }
    return await sitting.request();
  }, [household, sitting]);

  const startUsbRemove = useCallback(
    async (target: SourceRecord): Promise<void> => {
      if (busy) return;
      setBusy(true);
      setFeedback("");
      staleRemovalRef.current = usb.removal;
      setUsbRemove({
        sourceId: target.id,
        mountPath: target.mountPath,
        stage: null,
        verbDone: false
      });
      const r = await library.removeSource(target.id);
      if (!r.ok) {
        setUsbRemove(null);
        setBusy(false);
        if (isHouseholdLocked(r)) {
          setFeedback(t("household.locked.body"));
          if (household !== null) household.open();
          return;
        }
        setFeedback(r.message);
        return;
      }
      setUsbRemove((prev) =>
        prev !== null && prev.sourceId === target.id
          ? { ...prev, verbDone: true }
          : prev
      );
    },
    [busy, library, usb.removal, household]
  );

  // Stages: from the subject, and only from the subject.
  useEffect(() => {
    if (usbRemove === null) return;
    const incoming = usb.removal;
    if (incoming === null || incoming === staleRemovalRef.current) return;
    if (
      usbRemovalMatches(incoming, {
        sourceId: usbRemove.sourceId,
        mountPath: usbRemove.mountPath
      }) &&
      incoming.stage !== usbRemove.stage
    ) {
      setUsbRemove({ ...usbRemove, stage: incoming.stage });
    }
  }, [usb.removal, usbRemove]);

  // The modal gate: verb ok AND the source gone from the library list.
  // The heartbeat unmounts in the same render the modal mounts.
  useEffect(() => {
    if (usbRemove === null || !usbRemove.verbDone) return;
    const gone =
      sources !== null &&
      !sources.some((s) => s.id === usbRemove.sourceId);
    if (gone) {
      setUsbRemove(null);
      setUsbSafeModal(true);
      setBusy(false);
      return;
    }
    // Bounded wait for the republish that should already be in flight.
    // Past it, the volume may be off but the card remains: a failure
    // paint, not the modal. This timer never sets a stage.
    const handle = window.setTimeout(() => {
      setUsbRemove(null);
      setBusy(false);
      setFeedback(t("library.usbRemoveStillHeld"));
    }, USB_REMOVE_LIST_GRACE_MS);
    return () => window.clearTimeout(handle);
  }, [usbRemove, sources]);

  const onRefresh = useCallback(() => {
    if (browseMode === "folder") {
      void browseSource(selectedSource, browseState?.path ?? "");
    } else if (drill !== null) {
      openDrill(drill.facet, drill.value);
    } else {
      FACET_CACHE.delete(`${selectedSource}:${browseMode}`);
      void loadFacet(browseMode, selectedSource, true);
    }
  }, [
    browseMode,
    browseSource,
    selectedSource,
    browseState?.path,
    drill,
    openDrill,
    loadFacet
  ]);

  // The library browse is a file-tree walker: directories and the
  // tracks inside them. Stored playlists surface here only because
  // MPD lists them at the music root, but they are dead ends in the
  // browse (no drill path) AND they have dedicated, drillable homes -
  // the Favourites and Playlists surfaces. So drop playlist-kind
  // entries. Also hide any "__"-prefixed name: that is the framework's
  // internal-store convention (e.g. the __favourites__ playlist that
  // backs the heart feature) and must never be a user-facing tile.
  const visibleEntries = useMemo(
    () =>
      (browseState?.entries ?? []).filter(
        (entry) => entry.kind !== "playlist" && !entry.name.startsWith("__")
      ),
    [browseState?.entries]
  );

  // Track-shaped tile - shared by the folder file rows and the
  // dimension-drill track results so both look and behave identically
  // (artwork, favourite toggle, enqueue, kebab).
  const renderFileTile = (entry: LibraryEntry) => {
    const isFav = favouriteUris.has(entry.uri);
    return (
      <TrackTile
        key={`file:${entry.uri}`}
        shape={viewMode === "tile" ? "card" : "row"}
        title={browseArtworkOn ? entry.title ?? entry.name : entry.name}
        artist={browseArtworkOn ? entry.artist : null}
        album={browseArtworkOn ? entry.album : null}
        artworkUrl={browseArtworkOn ? artworkSrc(entry.artworkHash, entry.artworkUrl) : null}
        placeholderIcon={<Music size={16} />}
        classical={showClassicalStrip ? entry.classical : null}
        textMode={textMode}
        actions={
          <>
            <button
              type="button"
              className={
                isFav ? "track-tile-fav track-tile-action-on" : "track-tile-fav"
              }
              onClick={() => onToggleFavourite(entry)}
              disabled={busy}
              aria-pressed={isFav}
              aria-label={
                isFav
                  ? t("collection.removeFromFavourites")
                  : t("collection.addToFavourites")
              }
              title={
                isFav
                  ? t("collection.removeFromFavourites")
                  : t("collection.addToFavourites")
              }
            >
              <Heart size={14} fill={isFav ? "currentColor" : "none"} />
            </button>
            <button
              type="button"
              onClick={() => onEnqueueFile(entry, false)}
              disabled={busy}
              aria-label={t("collection.addToQueue")}
              title={t("library.fileAddTitle")}
            >
              <Plus size={14} />
            </button>
            <button
              type="button"
              onClick={() => onForgetFile(entry)}
              disabled={busy}
              aria-label={t("library.forget")}
              title={t("library.forget")}
            >
              <EyeOff size={14} />
            </button>
            <KebabMenu
              disabled={busy}
              items={browseQueueKebabItems({
                onQueue: (mode) => {
                  if (mode === "now") onPlayNowFile(entry);
                  else if (mode === "next") onEnqueueFile(entry, true);
                  else if (mode === "append") onEnqueueFile(entry, false);
                  else onClearAndPlayFile(entry);
                },
                onAddToPlaylist: () =>
                  setAddToPlaylistTarget({
                    kind: "uris",
                    name: entry.name,
                    uris: [entry.uri]
                  }),
                onSave: () => onSaveFile(entry)
              })}
            />
          </>
        }
      />
    );
  };

  // ----- render ----------------------------------------------------

  return (
    <div className="library-surface">
      <div className="library-surface-head">
        <div>
          <h2 className="library-surface-title">{t("library.title")}</h2>
          <p className="library-surface-meta">
            {library.connection.kind === "reconnecting"
              ? t("library.reconnecting")
              : sources === null
                ? library.connection.kind === "error"
                  ? t("library.unreachable", {
                      reason:
                        library.connection.reason ?? t("collection.noDetail")
                    })
                  : t("library.loadingSources")
                : sources.length === 0
                  ? t("library.noAdmitted")
                  : t(
                      sources.length === 1
                        ? "library.sourceCount.one"
                        : "library.sourceCount.many",
                      { n: sources.length }
                    )}
          </p>
        </div>
        <div className="library-head-actions">
          <ListTextModeControl
            value={textModeOverride}
            onChange={onTextModeOverrideChange}
          />
          <div
            className="collection-view-toggle"
            role="group"
            aria-label={t("collection.viewMode")}
          >
            <button
              type="button"
              className={
                viewMode === "list"
                  ? "collection-view-toggle-button collection-view-toggle-active"
                  : "collection-view-toggle-button"
              }
              onClick={() => onViewModeChange("list")}
              aria-pressed={viewMode === "list"}
              aria-label={t("collection.listView")}
              title={t("collection.listView")}
            >
              <List size={14} />
            </button>
            <button
              type="button"
              className={
                viewMode === "tile"
                  ? "collection-view-toggle-button collection-view-toggle-active"
                  : "collection-view-toggle-button"
              }
              onClick={() => onViewModeChange("tile")}
              aria-pressed={viewMode === "tile"}
              aria-label={t("collection.tileView")}
              title={t("collection.tileView")}
            >
              <LayoutGrid size={14} />
            </button>
          </div>
          <button
            type="button"
            className="library-refresh"
            onClick={onRefresh}
            aria-label={t("library.refreshAria")}
            disabled={busy}
          >
            {busy ? (
              <Loader2 size={16} className="library-spin" />
            ) : (
              <RotateCw size={16} />
            )}
          </button>
        </div>
      </div>

      {feedback ? (
        <div className="library-feedback" role="status">
          {feedback}
        </div>
      ) : null}

      <section className="library-sources">
        {sources === null ? null : sources.length === 0 ? (
          <div className="library-empty">{t("library.noneAdmittedYet")}</div>
        ) : (
          sources.map((source) => (
            <div
              key={source.id}
              className={
                source.id === selectedSource
                  ? "library-source-row library-source-selected"
                  : "library-source-row"
              }
            >
              <button
                type="button"
                className="library-source-info"
                onClick={() => setSelectedSource(source.id)}
              >
                <div className="library-source-name">
                  <span>{source.displayName}</span>
                  <span
                    className={
                      "library-state-badge library-state-" + source.state
                    }
                  >
                    {formatSourceState(source.state)}
                  </span>
                </div>
                <div className="library-source-meta">
                  <span className="library-kind-chip">
                    {formatSourceKind(source.kind)}
                  </span>
                  {/* A media server (DLNA) has no filesystem mount and no
                      scanned track count - showing "0 of 0 tracks" or a
                      mount path is meaningless. Local/NAS sources keep both. */}
                  {source.kind !== "network_dlna" ? (
                    <>
                      <span className="library-meta-sep">-</span>
                      <span>{source.mountPath}</span>
                      <span className="library-meta-sep">-</span>
                      {(() => {
                        // While a scan is in flight for this source, show
                        // the live scan line from the scan-progress subject;
                        // the count settles on its own (sources republish)
                        // when the scan completes - no reload. The wire's
                        // in-flight count is zero: that paints as a
                        // numberless "Indexing...", never "0 of M".
                        const line = scanProgressLine(library.scanProgress[source.id]);
                        if (line !== null) {
                          return (
                            <span className="library-scanning">
                              {line.key === "library.indexingUnderway"
                                ? t("library.indexingUnderway")
                                : line.key === "library.indexingOf"
                                  ? t("library.indexingOf", {
                                      scanned: line.scanned.toLocaleString(),
                                      total: line.total.toLocaleString()
                                    })
                                  : t("library.indexing", {
                                      scanned: line.scanned.toLocaleString()
                                    })}
                            </span>
                          );
                        }
                        return (
                          <span>
                            {t("library.tracksOfTotal", {
                              available:
                                source.trackCountAvailable.toLocaleString(),
                              total: source.trackCount.toLocaleString()
                            })}
                          </span>
                        );
                      })()}
                    </>
                  ) : null}
                </div>
              </button>
              <div className="library-source-actions">
                {/* Wake and Rescan are local-library recovery/scan actions.
                    A DLNA MediaServer indexes itself and is browsed live over
                    ContentDirectory - there is nothing to wake or scan, and
                    "rescan" routes through MPD and errors. Offer neither for
                    network_dlna; Probe (re-check reachability) + Remove stay. */}
                {source.state === "offline" && source.kind !== "network_dlna" ? (
                  <button
                    type="button"
                    className="library-action-primary"
                    onClick={() => onWakeSource(source)}
                    disabled={busy}
                  >
                    {t("library.wake")}
                  </button>
                ) : null}
                {source.kind !== "network_dlna" ? (
                  <button
                    type="button"
                    onClick={() => onUpdateSource(source)}
                    disabled={busy || source.state === "offline"}
                    title={
                      source.state === "offline"
                        ? t("library.updateRefusedOffline")
                        : t("library.rescanTitle")
                    }
                  >
                    {t("library.rescan")}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => onProbeSource(source)}
                  disabled={busy}
                >
                  {t("library.probe")}
                </button>
                {isRemovable(source.kind) ? (
                  <button
                    type="button"
                    className="library-action-danger"
                    onClick={() => onRemoveSource(source)}
                    disabled={busy}
                  >
                    {t("library.remove")}
                  </button>
                ) : null}
              </div>
            </div>
          ))
        )}
      </section>

      <div className="library-browse">
        <form className="library-search" onSubmit={onSubmitSearch} role="search">
          <label className="library-search-label" htmlFor="library-search-input">
            {t("library.searchLabel")}
          </label>
          <input
            id="library-search-input"
            className="library-search-input"
            type="search"
            value={searchDraft}
            placeholder={t("library.searchPlaceholder")}
            onInput={(ev) => onSearchInput((ev.currentTarget as HTMLInputElement).value)}
            onKeyDown={(ev) => {
              if (ev.key === "Escape") {
                suggestSeq.current += 1;
                setSuggestions([]);
              }
            }}
            disabled={searchLoading}
            autoComplete="off"
            aria-autocomplete="list"
            aria-controls="library-search-suggestions"
            aria-expanded={suggestions.length > 0}
          />
          <button
            type="button"
            className={
              voiceState.kind === "listening"
                ? "library-mode-btn library-mode-active"
                : "library-mode-btn"
            }
            onClick={onToggleVoice}
            disabled={searchLoading}
            aria-pressed={voiceState.kind === "listening"}
            aria-label={voiceState.kind === "listening" ? t("library.voiceStop") : t("library.voiceStart")}
            title={voiceState.kind === "listening" ? t("library.voiceStop") : t("library.voiceStart")}
          >
            {voiceState.kind === "listening" ? <MicOff size={14} /> : <Mic size={14} />}
          </button>
          <button
            type="submit"
            className="library-mode-btn"
            disabled={searchLoading || searchDraft.trim().length === 0}
            title={t("library.searchSubmit")}
          >
            <Search size={14} />
            <span>{t("library.searchSubmit")}</span>
          </button>
        </form>
        {voiceState.kind === "listening" ? (
          <p className="library-search-stale" role="status">{t("library.voiceListening")}</p>
        ) : voiceState.kind === "note" ? (
          <p className="library-search-stale" role="status">{voiceState.text}</p>
        ) : null}
        {suggestions.length > 0 ? (
          <ul
            id="library-search-suggestions"
            className="library-suggestions"
            role="listbox"
            aria-label={t("library.suggestions")}
          >
            {suggestions.map((s, i) => (
              <li key={`${i}:${s}`} role="option" aria-selected={false}>
                <button type="button" className="library-suggestion" onClick={() => onChooseSuggestion(s)}>
                  {s}
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        {searchState !== null ? (
          <section className="library-search-results" aria-label={t("library.searchResults")}>
            <div className="library-history-head">
              <h3 className="library-history-title">
                {t("library.searchResults", { query: searchState.query })}
              </h3>
              <button
                type="button"
                className="library-history-close"
                onClick={() => setSearchState(null)}
                aria-label={t("library.searchClose")}
                title={t("library.searchClose")}
              >
                <X size={14} />
              </button>
            </div>
            {searchState.staleSources.length > 0 ? (
              <p className="library-search-stale" role="status">
                {t("library.searchStale", {
                  names: searchState.staleSources.map(sourceDisplayName).join(", ")
                })}
              </p>
            ) : null}
            {searchState.truncated ? (
              <p className="library-search-stale">{t("library.searchTruncated")}</p>
            ) : null}
            {searchState.results.length === 0 ? (
              <div className="library-empty">
                {t("library.searchEmpty", { query: searchState.query })}
              </div>
            ) : (
              <div className={viewMode === "tile" ? "library-entries library-entries-tile" : "library-entries"}>
                {searchState.results.map((entry) =>
                  entry.kind === "file" ? (
                    renderFileTile(entry)
                  ) : (
                    <div key={`hit:${entry.uri}`} className="library-history-row">
                      <span className="library-history-uri">{entry.name}</span>
                    </div>
                  )
                )}
              </div>
            )}
          </section>
        ) : null}
        {/* end library-search-results */}

        <div
          className="library-browse-modes"
          role="group"
          aria-label={t("library.browseBy")}
        >
          {(isDlnaSource
            ? BROWSE_MODES.filter((m) => m.id === "folder")
            : BROWSE_MODES
          ).map((m) => {
            const Icon = m.icon;
            const active = browseMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                className={
                  active
                    ? "library-mode-btn library-mode-active"
                    : "library-mode-btn"
                }
                onClick={() => setBrowseMode(m.id)}
                aria-pressed={active}
                title={t(m.labelKey as never)}
              >
                <Icon size={14} />
                <span>{t(m.labelKey as never)}</span>
              </button>
            );
          })}
        </div>

        <div
          className="library-history-actions"
          role="group"
          aria-label={t("library.playHistory")}
        >
          <button
            type="button"
            className={
              historyView?.kind === "recent"
                ? "library-mode-btn library-mode-active"
                : "library-mode-btn"
            }
            onClick={() => onOpenHistory("recent")}
            aria-pressed={historyView?.kind === "recent"}
            disabled={historyLoading !== null}
            title={t("library.recentlyPlayed")}
          >
            <History size={14} />
            <span>{t("library.recentlyPlayed")}</span>
          </button>
          <button
            type="button"
            className={
              historyView?.kind === "most"
                ? "library-mode-btn library-mode-active"
                : "library-mode-btn"
            }
            onClick={() => onOpenHistory("most")}
            aria-pressed={historyView?.kind === "most"}
            disabled={historyLoading !== null}
            title={t("library.mostPlayed")}
          >
            <TrendingUp size={14} />
            <span>{t("library.mostPlayed")}</span>
          </button>
        </div>

        {historyView !== null ? (
          <section className="library-history" aria-label={historyView.kind === "recent" ? t("library.recentlyPlayed") : t("library.mostPlayed")}>
            <div className="library-history-head">
              <h3 className="library-history-title">
                {historyView.kind === "recent" ? t("library.recentlyPlayed") : t("library.mostPlayed")}
              </h3>
              <button
                type="button"
                className="library-history-close"
                onClick={() => setHistoryView(null)}
                aria-label={t("library.historyClose")}
                title={t("library.historyClose")}
              >
                <X size={14} />
              </button>
            </div>
            {historyView.rows.length === 0 ? (
              <div className="library-empty">{t("library.historyEmpty")}</div>
            ) : (
              <ul className="library-history-list">
                {historyView.kind === "recent"
                  ? historyView.rows.map((row, i) => (
                      <li key={`${row.uri}:${row.finishedAt}:${i}`} className="library-history-row">
                        <span className="library-history-uri">{row.uri}</span>
                        <span className="library-history-meta">{formatFinishedAt(row.finishedAt)}</span>
                        <button
                          type="button"
                          className="library-history-play"
                          onClick={() => onPlayHistoryRow(row.uri)}
                          disabled={busy}
                          aria-label={t("collection.playNow")}
                          title={t("collection.playNow")}
                        >
                          <Play size={14} />
                        </button>
                      </li>
                    ))
                  : historyView.rows.map((row) => (
                      <li key={row.uri} className="library-history-row">
                        <span className="library-history-uri">{row.uri}</span>
                        <span className="library-history-meta">{tn("library.playCount", row.count)}</span>
                        <button
                          type="button"
                          className="library-history-play"
                          onClick={() => onPlayHistoryRow(row.uri)}
                          disabled={busy}
                          aria-label={t("collection.playNow")}
                          title={t("collection.playNow")}
                        >
                          <Play size={14} />
                        </button>
                      </li>
                    ))}
              </ul>
            )}
          </section>
        ) : null}
        {/* end library-history */}

        <div className="library-breadcrumb">
          <span className="library-breadcrumb-label">{t("library.browsing")}</span>
          <button
            type="button"
            className="library-crumb"
            onClick={() => {
              if (browseMode === "folder") {
                if (isDlnaSource) setDlnaTrail([]);
                void browseSource(selectedSource, "");
              } else clearDrill();
            }}
            disabled={busy}
          >
            {selected?.displayName ?? selectedSource}
          </button>
          {browseMode === "folder"
            ? displayCrumbs.map((c, idx) => (
                <span key={`${c.path}-${idx}`} className="library-crumb-wrap">
                  <ChevronRight size={12} className="library-crumb-sep" />
                  {idx === displayCrumbs.length - 1 ? (
                    <span className="library-crumb-current">{c.name}</span>
                  ) : (
                    <button
                      type="button"
                      className="library-crumb"
                      onClick={() => onCrumbNavigate(idx, c.path)}
                      disabled={busy}
                    >
                      {c.name}
                    </button>
                  )}
                </span>
              ))
            : (
              <span className="library-crumb-wrap">
                <ChevronRight size={12} className="library-crumb-sep" />
                {drill === null ? (
                  <span className="library-crumb-current">
                    {t(`library.mode.${browseMode}` as never)}
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      className="library-crumb"
                      onClick={clearDrill}
                      disabled={busy}
                    >
                      {t(`library.mode.${browseMode}` as never)}
                    </button>
                    <ChevronRight size={12} className="library-crumb-sep" />
                    <span className="library-crumb-current">{drill.value}</span>
                  </>
                )}
              </span>
            )}
        </div>

        {isDlnaSource ? (
          <p className="library-source-note">{t("library.mediaServerNote")}</p>
        ) : null}

        {browseMode !== "folder" ? (
          drill !== null ? (
            drillTracks === null ? (
              <div className="library-empty">{t("collection.loading")}</div>
            ) : drillTracks.length === 0 ? (
              <div className="library-empty">{t("library.drillEmpty")}</div>
            ) : (
              <>
                <div className="library-drill-actions">
                  <button
                    type="button"
                    className="library-drill-action"
                    disabled={busy}
                    onClick={() =>
                      onFacetQueue(drill.facet, drill.value, "now")
                    }
                  >
                    <Play size={14} /> {t("collection.playNow")}
                  </button>
                  <button
                    type="button"
                    className="library-drill-action"
                    disabled={busy}
                    onClick={() =>
                      onFacetQueue(drill.facet, drill.value, "append")
                    }
                  >
                    <ListPlus size={14} /> {t("collection.addToQueue")}
                  </button>
                  <button
                    type="button"
                    className="library-drill-action"
                    disabled={busy}
                    onClick={() => onFacetSave(drill.facet, drill.value)}
                  >
                    <ListMusic size={14} /> {t("collection.saveAsPlaylist")}
                  </button>
                </div>
                <div
                  className={
                    viewMode === "tile"
                      ? "library-entries library-entries-tile"
                      : "library-entries"
                  }
                >
                  {drillTracks.map((entry) => renderFileTile(entry))}
                </div>
              </>
            )
          ) : facetState === null ? (
            <div className="library-empty">{t("collection.loading")}</div>
          ) : facetState.entries.length === 0 ? (
            <div className="library-empty">{t("library.emptyDir")}</div>
          ) : (
            <div
              className={
                viewMode === "tile"
                  ? "library-entries library-entries-tile"
                  : "library-entries"
              }
            >
              {facetState.entries.map((entry) => (
                <FacetTile
                  key={`${browseMode}:${entry.value}`}
                  facet={browseMode as FacetKind}
                  entry={entry}
                  viewMode={viewMode}
                  busy={busy}
                  onOpen={() => openDrill(browseMode as FacetKind, entry.value)}
                  onForget={
                    browseMode === "album"
                      ? () => onForgetAlbum(entry)
                      : undefined
                  }
                  onQueue={(mode) =>
                    onFacetQueue(
                      browseMode as FacetKind,
                      entry.value,
                      mode,
                      entry.artist
                    )
                  }
                  onSave={() =>
                    onFacetSave(
                      browseMode as FacetKind,
                      entry.value,
                      entry.artist
                    )
                  }
                  onAddToPlaylist={() =>
                    onFacetAddToPlaylist(
                      browseMode as FacetKind,
                      entry.value,
                      entry.artist
                    )
                  }
                />
              ))}
            </div>
          )
        ) : browseState?.stale === true ? (
          <div className="library-stale-banner">
            <strong>{t("library.staleTitle")}</strong> {t("library.staleBody")}
          </div>
        ) : null}

        {browseMode === "folder" ? (
          browseError !== null ? (
          <div className="library-empty library-notice-error">
            {browseError.timeout
              ? t("library.browseTimeout")
              : t("library.browseFailed")}
          </div>
        ) : browseState === null ? (
          <div className="library-empty">{t("collection.loading")}</div>
        ) : visibleEntries.length === 0 ? (
          <div className="library-empty">
            {selected?.state === "probing"
              ? t("library.probing")
              : selected?.state === "offline"
              ? t("library.sourceOffline")
              : t("library.emptyDir")}
          </div>
        ) : (
          <div
            className={
              viewMode === "tile"
                ? "library-entries library-entries-tile"
                : "library-entries"
            }
          >
            {visibleEntries.map((entry) => {
              // Track-shaped results render THE tile; directories
              // and playlists stay navigation rows (containers) and
              // only adopt the icon-toolbox shape.
              if (entry.kind === "file") {
                return renderFileTile(entry);
              }
              if (entry.kind === "directory") {
                // Cover-forward folder tile: the folder's own art via
                // the mpd-directory cover_url, folder glyph as fallback.
                // DLNA containers are browse-only (no MPD folder
                // queue substrate) — open-only actions.
                return (
                  <TrackTile
                    key={`dir:${entry.uri}`}
                    shape={viewMode === "tile" ? "card" : "row"}
                    title={entry.name}
                    artworkUrl={
                      entry.coverUrl !== null
                        ? applyArtworkSize(entry.coverUrl, readArtworkSize())
                        : null
                    }
                    placeholderIcon={<FolderOpen size={16} />}
                    textMode={textMode}
                    onPrimaryAction={() => onNavigateEntry(entry)}
                    primaryActionLabel={t("library.dirOpen", { name: entry.name })}
                    primaryActionTitle={t("library.dirOpen", { name: entry.name })}
                    actions={
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            isDlnaSource
                              ? onDlnaContainerQueue(entry, "now")
                              : onDirectoryQueue(entry, "now")
                          }
                          disabled={busy}
                          aria-label={t("collection.playNow")}
                          title={t("collection.playNow")}
                        >
                          <Play size={14} />
                        </button>
                        <KebabMenu
                          disabled={busy}
                          items={browseQueueKebabItems({
                            onQueue: (mode) =>
                              isDlnaSource
                                ? onDlnaContainerQueue(entry, mode)
                                : onDirectoryQueue(entry, mode),
                            onAddToPlaylist: () =>
                              setAddToPlaylistTarget(
                                isDlnaSource
                                  ? {
                                      kind: "container",
                                      name: entry.name,
                                      uri: entry.uri
                                    }
                                  : {
                                      kind: "criteria",
                                      name: entry.name,
                                      selection: {
                                        dimension: "folder",
                                        value: entry.uri
                                      }
                                    }
                              ),
                            onSave: () =>
                              isDlnaSource
                                ? onDlnaContainerSave(entry)
                                : onDirectorySave(entry)
                          })}
                        />
                      </>
                    }
                  />
                );
              }
              // Playlist (normally filtered from visibleEntries).
              return (
                <div
                  key={`${entry.kind}:${entry.uri}`}
                  className={
                    (viewMode === "tile"
                      ? "library-entry library-entry-tile"
                      : "library-entry") +
                    " library-entry-" +
                    entry.kind
                  }
                >
                  <button
                    type="button"
                    className="library-entry-name"
                    onClick={() => onNavigateEntry(entry)}
                    disabled
                  >
                    <ListMusic size={16} />
                    <span>{entry.name}</span>
                  </button>
                  <div className="library-entry-actions">
                    <button
                      type="button"
                      onClick={() => onPlaylistEntry(entry, true)}
                      disabled={busy}
                      aria-label={t("collection.loadToQueue")}
                      title={t("library.plLoadTitle")}
                    >
                      <Play size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onPlaylistEntry(entry, false)}
                      disabled={busy}
                      aria-label={t("collection.appendToQueue")}
                      title={t("library.plAppendTitle")}
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          )
        ) : null}
        {browseMode === "folder" &&
        browseState !== null &&
        browseState.nextPage !== null ? (
          <div className="library-load-more">
            <button
              type="button"
              onClick={() => void loadMoreBrowse()}
              disabled={busy}
            >
              {t("library.loadMore")}
            </button>
          </div>
        ) : null}
      </div>

      {addToPlaylistTarget !== null ? (
        <PlaylistPickerDialog
          title={t("collection.addToPlaylist")}
          hint={t("collection.appendHint", { name: addToPlaylistTarget.name })}
          playlists={playlists.index?.playlists ?? []}
          confirmLabel={t("dialog.add")}
          onCancel={() => setAddToPlaylistTarget(null)}
          onConfirm={(name) => {
            const target = addToPlaylistTarget;
            setAddToPlaylistTarget(null);
            void runAction(
              t("library.addToNamed", { item: target.name, playlist: name }),
              async () => {
              if (target.kind === "uris") {
                return playlists.addToPlaylist(name, target.uris);
              }
              if (target.kind === "criteria") {
                return playlists.saveSelection(name, target.selection, "append");
              }
              return playlists.saveSelectionContainer(
                name,
                selectedSource,
                target.uri,
                "append"
              );
            });
          }}
        />
      ) : null}

      {saveAsTarget !== null ? (
        <PromptDialog
          title={t("collection.saveAsPlaylist")}
          label={t("playlist.nameLabel")}
          initialValue={saveAsTarget.name}
          placeholder={saveAsTarget.name}
          hint={t("queue.saveAsHint")}
          confirmLabel={t("dialog.save")}
          onCancel={() => setSaveAsTarget(null)}
          onConfirm={(name) => {
            const target = saveAsTarget;
            setSaveAsTarget(null);
            const playlistName = storedPlaylistName(name);
            void (async () => {
              const ok = await runAction(
                t("library.saveAsPlaylistName", { name: playlistName }),
                async () => {
                  if (target.kind === "uris") {
                    const created = await playlists.createPlaylist(playlistName);
                    if (!created.ok) return created;
                    return playlists.addToPlaylist(playlistName, target.uris);
                  }
                  if (target.kind === "criteria") {
                    return playlists.saveSelection(
                      playlistName,
                      target.selection,
                      "create"
                    );
                  }
                  return playlists.saveSelectionContainer(
                    playlistName,
                    selectedSource,
                    target.uri,
                    "create"
                  );
                }
              );
              if (ok) {
                setFeedback(t("library.savedAsPlaylist", { name: playlistName }));
              }
            })();
          }}
        />
      ) : null}

      {removeTarget !== null ? (
        <ConfirmDialog
          title={t("library.removeSourceTitle")}
          message={t(removeSourceMessageKey(removeTarget.kind), {
            name: removeTarget.displayName
          })}
          confirmLabel={t("library.remove")}
          destructive
          onCancel={() => setRemoveTarget(null)}
          onConfirm={() => {
            const target = removeTarget;
            setRemoveTarget(null);
            void admitRemove().then((admitted) => {
              if (!admitted) return;
              if (target.kind === "local_usb") {
                void startUsbRemove(target);
                return;
              }
              void runAction(
                t("library.removeAction", { name: target.displayName }),
                async () => {
                const r = await library.removeSource(target.id);
                if (r.ok) return { ok: true };
                if (isHouseholdLocked(r)) {
                  if (household !== null) household.open();
                  return { ok: false, message: t("household.locked.body") };
                }
                return { ok: false, message: r.message };
              });
            });
          }}
        />
      ) : null}

      {forgetTarget !== null ? (
        <ConfirmDialog
          title={t("library.forgetTitle")}
          message={t("library.forgetMessage", {
            name: forgetTarget.title ?? forgetTarget.name
          })}
          confirmLabel={t("library.forget")}
          destructive
          onCancel={() => setForgetTarget(null)}
          onConfirm={() => {
            const target = forgetTarget;
            setForgetTarget(null);
            void runAction(t("library.forgetAction"), async () => {
              const r = await library.forgetTrack(target.uri);
              if (!r.ok) return { ok: false, message: r.message };
              dropForgottenUri(target.uri);
              return { ok: true };
            });
          }}
        />
      ) : null}

      {forgetAlbumTarget !== null ? (
        <ConfirmDialog
          title={t("library.forgetAlbumTitle")}
          message={t("library.forgetAlbumMessage", {
            name: forgetAlbumTarget.entry.value
          })}
          confirmLabel={t("library.forgetAlbum")}
          destructive
          onCancel={() => setForgetAlbumTarget(null)}
          onConfirm={() => {
            const target = forgetAlbumTarget;
            setForgetAlbumTarget(null);
            void runAction(t("library.forgetAlbumAction"), async () => {
              const r = await library.forgetAlbum(target.entry);
              if (!r.ok) return { ok: false, message: r.message };
              dropForgottenAlbum(target);
              return { ok: true };
            });
          }}
        />
      ) : null}

      {usbRemove !== null ? (
        <UsbRemovalHeartbeat visible stage={usbRemove.stage} />
      ) : null}
      {usbRemove === null && retractBeat !== null ? (
        <LibraryRetractHeartbeat name={retractBeat.name} />
      ) : null}
      {usbRemove === null && retractBeat === null && scanBeat !== null ? (
        <LibraryScanHeartbeat
          name={scanBeat.name}
          scanned={scanBeat.scanned}
          total={scanBeat.total}
          startedAtMs={scanBeat.startedAtMs}
        />
      ) : null}
      {usbSafeModal ? (
        <UsbSafeToRemoveModal onAck={() => setUsbSafeModal(false)} />
      ) : null}
    </div>
  );
}
