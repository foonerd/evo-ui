#!/usr/bin/env bash
#
# check-public-leaks.sh — fail-fast guard against working-voice +
# decision-narrative leaks in evo-ui-eng source.
#
# The evo-ui-eng repository is engineering-tier; its source is
# released to the public evo-ui repository via squash-and-scrub.
# Several classes of identifier MUST NOT appear in the shipped
# artefacts because they describe the engineering process, not
# the running system:
#
#   1. ADR references (`ADR-NNNN`, `ADR-NNNN §M`). Decision-doc
#      identifiers are private to the engineering journal. Rewrite
#      each comment to describe the *constraint* directly ("the
#      universal collection pattern", "the three-affordance
#      breadcrumb", "the theme `domain_icons` contract") rather
#      than the doc that ratified it.
#
#   2. Internal-org identifiers (`framework delivery group`,
#      `UI team`, `delivery group`) and engineering-side roles.
#      Source should describe the framework's current behaviour,
#      not which agent / group authored or holds which change.
#
#   3. Release-version strings (`v0.1.13`, `0.1.13-RC`, etc.).
#      Source code is version-agnostic. Version pinning lives in
#      `Cargo.toml` / `package.json`, not in comments.
#
#   4. Chunk identifiers (`(S5a)`, `(U1)`, `chunk-NN`,
#      `wave-N`). These are release-engineering narrative
#      markers, not framework primitives.
#
#   5. Deferral language (`defer`, `deferral`, `postpone`,
#      `follow-on release`, `backlog`, `future release`).
#      Scope is a wall; "we will do this later" never appears in
#      shipped source. Either it's in scope and we did it, or
#      it's out of scope and the source doesn't mention it.
#
# Private identifiers are a second class, and none of them is
# written here: the addresses, host names, accounts and network
# names of the infrastructure a release is validated on, and
# maintainer names and contact details. A gate that spells them out
# publishes them. They are read from the private identifier list
# (see private-identifiers.sh) and looked for in every file of the
# tree, whatever its directory, the guard scripts included, and in
# the path names. A release step that cannot read the list fails.
#
# Usage:
#   check-public-leaks.sh [--public-classes-only]
#
# --public-classes-only skips the private classes and says so in the
# verdict. It is for a checkout that cannot hold the private list,
# such as a contributor's clone of the public repository. No release
# step passes it.
#
# Exits 0 when clean. Exits 1 with a punch list when any pattern
# matches, when the private identifier list cannot be read, or when
# the tree holds no file to read. Exits 2 on a usage error.

set -eo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "${REPO_ROOT}"

# The name the private identifier list knows this repository by.
GATE_REPO="evo-ui"

# shellcheck source=scripts/preflight/private-identifiers.sh
source "${REPO_ROOT}/scripts/preflight/private-identifiers.sh"

PUBLIC_ONLY=0
case "${1:-}" in
    "") ;;
    --public-classes-only) PUBLIC_ONLY=1 ;;
    *)
        echo "usage: check-public-leaks.sh [--public-classes-only]" >&2
        exit 2
        ;;
esac

# The private classes are read before anything is scanned: a release
# step that cannot read them has no business reporting on the rest.
PRIVATE_LABELS=()
PRIVATE_PATTERNS=()
if [[ ${PUBLIC_ONLY} -eq 0 ]]; then
    if ! load_private_identifiers "${GATE_REPO}"; then
        echo "public-leak check: FAILED, the private identifier list could not be read." >&2
        echo "Every release step reads it. --public-classes-only is for a checkout" >&2
        echo "that cannot hold the list, and proves the journal-voice classes only." >&2
        exit 1
    fi
fi

SCAN_PATHS=(
    "apps/evo-ui-shell/src"
    "apps/evo-ui-shell/scripts"
    "apps/evo-ui-shell/tests"
    "apps/evo-ui-shell/docs"
    "apps/evo-ui-runtime/src"
    "docs"
    "scripts"
)

declare -a FAILURES=()

scan_pattern() {
    local label="$1"
    local pattern="$2"
    local exclusion_egrep="${3:-^$}"

    # Exclude the guard family — this scanner and the control that
    # proves it fire — so pattern definitions documented in their
    # own comments, and the samples the control plants, do not
    # register as leaks against themselves. Named by exact path
    # rather than by folder, so a new file under scripts/preflight/
    # is scanned like anything else.
    local hits
    hits="$(grep -rnE "${pattern}" "${SCAN_PATHS[@]}" 2>/dev/null | \
            grep -vE "scripts/preflight/check-public-leaks(-positive)?\.sh:" | \
            grep -vE "${exclusion_egrep}" || true)"
    if [[ -n "${hits}" ]]; then
        FAILURES+=("=== ${label} ===")
        FAILURES+=("${hits}")
        FAILURES+=("")
    fi
}

# 1. ADR identifiers.
scan_pattern "ADR identifiers" 'ADR-[0-9]{4}'

# 1b. Risk-register and parked-decision identifiers. The same
# family as the ADR reference above and private to the engineering
# journal for the same reason: a reader of the shipped source
# cannot consult the register, so the number tells them nothing
# the comment should not have said directly. Rewrite each to state
# the constraint it stands for.
#
# Word-bounded so a token that merely ends in the letter — a CSS
# custom property, a grid area, an identifier like `SENSOR-042` —
# cannot false-hit. Three digits minimum, matching the register's
# own numbering.
scan_pattern "Risk-register identifiers (R-NNN)" '\bR-[0-9]{3,}'
scan_pattern "Parked-decision identifiers (PD-NNN)" '\bPD-[0-9]{3,}'

# 2. Internal-org identifiers.
scan_pattern "Internal-org identifiers" \
    '(framework delivery group|UI team|delivery group)' \
    '/node_modules/|/dist/'

# 2b. Engineering-side roles. A role of the engineering process is
# not something a reader of the shipped source can address; say who
# maintains the thing in terms the reader has ("the maintainers").
scan_pattern "Engineering-side roles" \
    'Engineering Authority' \
    '/node_modules/|/dist/'

# 3. Release-version strings.
scan_pattern "Release-version strings" 'v?0\.1\.[0-9]+\b'

# 4. Chunk / wave / phase / track identifiers.
#
# The numeric+suffix-letter forms ("Wave 2C", "Track 4N",
# "Chunk 3a") are common in the engineering journal. The
# regex carries an optional trailing letter so suffix-letter
# variants do not slip past the gate (a boot.tsx leak in the
# 2026-05-21 sweep hid behind a tighter pattern that required
# a word boundary immediately after the digit).
scan_pattern "Chunk / wave / phase / track identifiers" \
    '(\(S[0-9][a-z]?\)|\(U[0-9]\)|\bchunk-[0-9]+\b|\bwave-[0-9]+\b|\bChunk [0-9]+[A-Za-z]?\b|\bWave [0-9]+[A-Za-z]?\b|\bPhase [0-9]+\b|\bTrack [0-9]+[A-Za-z]?\b)' \
    'IMPLEMENTATION_CHUNK_'

# 5. Deferral language.
scan_pattern "Deferral language" \
    '\b(defer|deferral|deferred|postpone|postponed|follow-on (release|cycle)|backlog|future release|future cycle)\b' \
    '/node_modules/'

# 6. Engineering-tier repository names.
#
# Names of private engineering-tier repositories (evo-internal,
# evo-core-eng, evo-device-audio-eng, and the ui-eng repo itself)
# must not appear in shipped source. The public evo-ui / evo-core /
# evo-device-audio / evo-catalogue-schemas repos exist - those
# names are fine (the catalogue schemas repository is public: the
# shelf contracts a plugin author implements). Rewrite each hit to describe the artefact
# or contract directly ("the framework's list_plugins surface",
# "the shelf's published schema", "the reference plugin
# manifest") rather than name-dropping the engineering repo the
# artefact was authored in.
scan_pattern "Engineering-tier repository names" \
    '\b(evo-internal|evo-core-eng|evo-device-audio-eng|evo-ui-eng)\b' \
    '/node_modules/|/dist/'

# Private identifiers: every file of the tree. In a git checkout
# that is every committed path; in a plain directory, such as the
# staging tree a promote extracts from the tag, every file found
# there. Which of the two this is is decided by whether this
# directory is the top of a git checkout, never by whether a listing
# came back empty: an empty listing is a failure, not a pass.
ALL_FILES=()
if [[ ${PUBLIC_ONLY} -eq 0 ]]; then
    top="$(git rev-parse --show-toplevel 2>/dev/null || true)"
    if [[ -n "${top}" && "$(cd "${top}" && pwd -P)" == "$(pwd -P)" ]]; then
        SUBJECT="committed paths"
        mapfile -d '' -t ALL_FILES < <(git ls-files -z)
    else
        SUBJECT="files"
        mapfile -d '' -t ALL_FILES < <(find . -name .git -prune -o -type f -print0 \
            | sed -z 's#^\./##' | sort -z)
    fi
    if [[ ${#ALL_FILES[@]} -eq 0 ]]; then
        echo "public-leak check: FAILED, no file to scan (${SUBJECT})." >&2
        echo "A gate that read nothing has shown nothing." >&2
        exit 1
    fi
fi

scan_private() {
    local label="$1" pattern="$2" hits names
    hits=$(printf '%s\0' "${ALL_FILES[@]}" \
        | xargs -0 grep -HnIE -- "${pattern}" 2>/dev/null || true)
    # The path names themselves: a published tree publishes them too.
    names=$(printf '%s\n' "${ALL_FILES[@]}" | grep -E -- "${pattern}" || true)
    if [[ -n "${names}" ]]; then
        names=$(printf '%s\n' "${names}" | sed 's/^/(path name) /')
        hits="${hits:+${hits}
}${names}"
    fi
    if [[ -n "${hits}" ]]; then
        FAILURES+=("=== ${label} ===")
        FAILURES+=("${hits}")
        FAILURES+=("")
    fi
}

for i in "${!PRIVATE_PATTERNS[@]}"; do
    scan_private "${PRIVATE_LABELS[$i]}" "${PRIVATE_PATTERNS[$i]}"
done

if [[ ${#FAILURES[@]} -gt 0 ]]; then
    printf '%s\n' "${FAILURES[@]}"
    echo
    echo "FAIL: public-leak patterns detected. Rewrite each comment"
    echo "      to describe the constraint directly, then re-run this"
    echo "      check before committing."
    exit 1
fi

if [[ ${PUBLIC_ONLY} -eq 1 ]]; then
    echo "OK: public-leak scan clean across ${SCAN_PATHS[*]} (private identifier list not read: journal-voice classes only)"
else
    echo "OK: public-leak scan clean across ${SCAN_PATHS[*]}; ${#PRIVATE_PATTERNS[@]} private identifier classes read over ${#ALL_FILES[@]} ${SUBJECT}"
fi
exit 0
