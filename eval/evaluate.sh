#!/usr/bin/env bash
# Functional evaluation entry point for engine-pattern.
# Honest gating: requires ENGINE_PATTERN_BROWSER for the full browser/eval pass.
# Locally without an approved browser binary, exits 1 with BLOCKED/UNVERIFIED.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1

fail=0

echo "=== 1. Test suite (scripts/test.sh) ==="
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
  echo "NOTE: ~/lab/bin/lab not present in this environment (CI runner); OKF checked on lab host."
fi

echo "=== 3. Browser Preflight (M0) and H5 Cost-Floor Benchmark Gate ==="
echo "Prerequisite: set ENGINE_PATTERN_BROWSER to a pinned sandboxed browser binary (see docs/browser-preflight.md)."
if [[ -n "${ENGINE_PATTERN_BROWSER:-}" ]]; then
  tmp_dir="${TMPDIR:-/tmp/opencode}"
  mkdir -p "$tmp_dir"
  if ! TMPDIR="$tmp_dir" python3 src/cli/preflight.py --runs 3 --out "${PREFLIGHT_OUT:-$tmp_dir/preflight-report.json}" >/dev/null; then
    echo "FAIL: M0 browser preflight failed" >&2
    fail=1
  else
    echo "PASS: M0 browser preflight (3/3)"
  fi
  if ! TMPDIR="$tmp_dir" python3 eval/bench.py --pairs "${BENCH_PAIRS:-10}" --warmup "${BENCH_WARMUP:-1}" --frames "${BENCH_FRAMES:-300}" --out "${BENCH_OUT:-$tmp_dir/bench-report.json}" >/dev/null; then
    echo "FAIL: H5 cost-floor / Arm A benchmark gate failed" >&2
    fail=1
  else
    echo "PASS: H5 cost-floor / Arm A benchmark (${BENCH_PAIRS:-10} interleaved pairs, ${BENCH_FRAMES:-300} moving frames)"
  fi
else
  echo "BLOCKED/UNVERIFIED: ENGINE_PATTERN_BROWSER is unset (local sandboxed Chromium is blocked on the lab host by apparmor_restrict_unprivileged_userns=1; approved browser gate runs on GitHub Actions ubuntu-22.04 — see docs/browser-preflight.md). Refusing to report full pass." >&2
  fail=1
fi

if [[ "$fail" -eq 0 ]]; then
  echo "PASS: objective evaluation"
else
  echo "FAIL: objective evaluation" >&2
fi
exit "$fail"
