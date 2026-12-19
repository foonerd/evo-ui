#!/usr/bin/env bash
#
# test-promote-private-list.sh — promote refuses when it cannot read
# the private identifier list, and the leak step it runs is the gate
# that needs it.
#
# promote.sh extracts the tag into a staging tree and runs that
# tree's check-public-leaks.sh. The gate fails without the private
# identifier list, so a promote without the list must stop at its
# preconditions, before the staging build, and say why.
#
# The script is copied into a throwaway directory and run from
# there: its eng root is then a directory that is not a git
# checkout, so a run that gets past the list check stops at the
# next precondition and changes nothing.
#
# Exits 0 when every assertion holds.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PROMOTE="${REPO_ROOT}/scripts/release/promote.sh"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/ui-promote-list.XXXXXX")"
# shellcheck disable=SC2317,SC2329  # invoked via the EXIT trap
cleanup() { rm -rf "${WORK}"; }
trap cleanup EXIT

mkdir -p "${WORK}/eng/scripts/release" "${WORK}/public"
cp "${PROMOTE}" "${WORK}/eng/scripts/release/promote.sh"
OUT="${WORK}/out.txt"

OK=0
FAIL=0
ok()   { OK=$((OK + 1)); echo "ok: $1"; }
fail() { FAIL=$((FAIL + 1)); echo "FAIL: $1" >&2; cat "${OUT}" >&2; }

run_promote() {
    local rc=0
    "$@" bash "${WORK}/eng/scripts/release/promote.sh" \
        --tag v9.9.9.9 --public-repo "${WORK}/public" --dry-run \
        >"${OUT}" 2>&1 || rc=$?
    echo "${rc}"
}

REFUSAL="EVO_PRIVATE_IDENTIFIER_LIST must name the private identifier list"

# Stopping at the list check means the next precondition is never
# reached: a refusal that only warns would print the same words and
# then fail one check later.
NEXT="eng repo root has no .git"

rc="$(run_promote env -u EVO_PRIVATE_IDENTIFIER_LIST)"
if [[ "${rc}" == "3" ]] && grep -Fq "${REFUSAL}" "${OUT}" && ! grep -Fq "${NEXT}" "${OUT}"; then
    ok "no list named: refused at the preconditions (exit 3)"
else
    fail "no list named: expected exit 3 and the refusal, got exit ${rc}"
fi

rc="$(run_promote env EVO_PRIVATE_IDENTIFIER_LIST="${WORK}/absent.tsv")"
if [[ "${rc}" == "3" ]] && grep -Fq "${REFUSAL}" "${OUT}" && ! grep -Fq "${NEXT}" "${OUT}"; then
    ok "list named but not readable: refused at the preconditions (exit 3)"
else
    fail "list not readable: expected exit 3 and the refusal, got exit ${rc}"
fi

# With a readable list the run gets past this refusal and stops at
# the next precondition, for that precondition's reason.
printf '%s\t%s\t%s\n' "Stand-in class" 'zz-standin-[0-9]+' "zz-standin-$((3 + 4))" \
    > "${WORK}/list.tsv"
rc="$(run_promote env EVO_PRIVATE_IDENTIFIER_LIST="${WORK}/list.tsv")"
if [[ "${rc}" == "3" ]] && ! grep -Fq "${REFUSAL}" "${OUT}" \
    && grep -Fq "${NEXT}" "${OUT}"; then
    ok "readable list: past the list check, stopped at the next precondition"
else
    fail "readable list: expected the next precondition's refusal, got exit ${rc}"
fi

# The refusal comes before the staging build.
if grep -Fq "Step 1/8" "${OUT}"; then
    fail "the staging build started in a run that should have stopped at the preconditions"
else
    ok "nothing was staged"
fi

# The leak step runs the staged tree's own gate, and that gate is
# the one that fails without the list.
if grep -Fq 'bash scripts/preflight/check-public-leaks.sh' "${PROMOTE}" \
    && grep -Fq 'load_private_identifiers' "${REPO_ROOT}/scripts/preflight/check-public-leaks.sh"; then
    ok "the leak step runs the gate that reads the list"
else
    fail "the leak step no longer runs the gate that reads the list"
fi

# No release step may tell the gate to skip the private classes.
: > "${OUT}"
if grep -n -e '--public-classes-only' \
    "${PROMOTE}" "${REPO_ROOT}/scripts/release/pre-tag-check.sh" >"${OUT}" 2>&1; then
    fail "a release script passes --public-classes-only"
else
    ok "no release script skips the private classes"
fi

echo "promote private-list fixture: ${OK} ok, ${FAIL} fail"
[[ ${FAIL} -eq 0 ]]
