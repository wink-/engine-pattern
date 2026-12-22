#!/usr/bin/env bash
# Automated offline tests for engine-pattern (non-browser H1 runtime + static checks).
# Browser H0/H2/H3/H7 tests are gated separately pending an approved runner.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[test] Running H1 pure runtime and fixture tests (Bun)..."
bun test src/tests/runtime.test.js

echo "[test] Checking Python CLI syntax..."
python3 -m py_compile src/cli/cdp.py src/cli/preflight.py

SHELLCHECK=""
if command -v shellcheck >/dev/null 2>&1; then
  SHELLCHECK="shellcheck"
elif [[ -x "$HOME/.local/bin/shellcheck" ]]; then
  SHELLCHECK="$HOME/.local/bin/shellcheck"
fi
if [[ -n "$SHELLCHECK" ]]; then
  echo "[test] Running shellcheck on scripts/*.sh and eval/*.sh..."
  "$SHELLCHECK" scripts/lab.sh scripts/test.sh eval/evaluate.sh
fi

echo "[test] NOTE: Browser tests (H0/H2/H3/H7) are NOT run here — M0 browser preflight is pending an approved runner (see docs/browser-preflight.md)."
echo "PASS: non-browser H1 tests and static checks"
