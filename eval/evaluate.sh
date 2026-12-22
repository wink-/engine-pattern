#!/usr/bin/env bash
# Functional evaluation entry point for engine-pattern.
# Honest gating: runs implemented non-browser checks + OKF validation, and
# explicitly gates on M0 browser preflight (a skip is never green).
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

fail=0

echo "=== 1. Non-browser tests (scripts/test.sh) ==="
if [[ -f scripts/test.sh ]]; then
  if ! bash scripts/test.sh; then
    echo "FAIL: scripts/test.sh" >&2
    fail=1
  fi
else
  echo "FAIL: scripts/test.sh is missing" >&2
  fail=1
fi

echo "=== 2. Documentation OKF validation ==="
if [[ -x "$HOME/lab/bin/lab" ]]; then
  if ! "$HOME/lab/bin/lab" validate docs; then
    echo "FAIL: lab validate docs" >&2
    fail=1
  fi
else
  echo "WARN: ~/lab/bin/lab not found; skipping OKF validation" >&2
fi

echo "=== 3. M0 Browser Preflight Gate (H0/H2/H3/H4/H7 prerequisite) ==="
echo "Prerequisite: set ENGINE_PATTERN_BROWSER to a pinned sandboxed browser binary (see docs/browser-preflight.md)."
if [[ -n "${ENGINE_PATTERN_BROWSER:-}" ]]; then
  if ! TMPDIR="${TMPDIR:-/tmp/opencode}" python3 src/cli/preflight.py >/dev/null; then
    echo "BLOCKED/UNVERIFIED: M0 browser preflight failed (see docs/browser-preflight.md)" >&2
    fail=1
  else
    echo "PASS: M0 browser preflight"
  fi
else
  echo "BLOCKED/UNVERIFIED: ENGINE_PATTERN_BROWSER is unset and local sandboxed Chromium is blocked on the lab host (apparmor_restrict_unprivileged_userns=1; see docs/browser-preflight.md). Browser/graphics gates (H0/H2/H3/H4/H5/H7) are unverified; refusing to report full pass." >&2
  fail=1
fi

if [[ "$fail" -eq 0 ]]; then
  echo "PASS: objective evaluation"
else
  echo "FAIL: objective evaluation (non-browser H1/OKF passed only if shown above; browser M0 gate blocked/unverified)" >&2
fi
exit "$fail"
