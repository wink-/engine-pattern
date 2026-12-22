#!/usr/bin/env bash
# Automated offline tests for engine-pattern.
# - Always runs H1 pure runtime tests (Bun), vendor SHA-256 + zero-CDN checks,
#   Python CLI syntax/unit checks, and shellcheck (when available).
# - Runs H2/H3/H7 browser tests whenever ENGINE_PATTERN_BROWSER is set.
# - Never silently skips browser tests in CI (CI=true requires ENGINE_PATTERN_BROWSER).
set -euo pipefail
cd "$(dirname "$0")/.."

echo "[test] 1. H1 pure runtime and fixture tests (Bun)..."
bun test src/tests/runtime.test.js

echo "[test] 2. Vendor Three.js 0.174.0 SHA-256 and zero-CDN hygiene..."
python3 - <<'PY'
import hashlib, pathlib, re

root = pathlib.Path(".")
expected = {
    "vendor/three.core.min.js": (370199, "5b48b9aeb135d530189b434a983ddf1d9483f67cf52f26adda8622a7bdd30708"),
    "vendor/three.module.min.js": (336654, "55a51b908c29dfe6b9589d4556dba6fb870a14a118646f155b96b0d33e3e2bea"),
}
for rel, (size, sha) in expected.items():
    p = root / rel
    if not p.is_file():
        raise SystemExit(f"Missing vendored file: {rel}")
    data = p.read_bytes()
    got_sha = hashlib.sha256(data).hexdigest()
    if len(data) != size or got_sha != sha:
        raise SystemExit(f"Checksum/size mismatch for {rel}: size={len(data)} sha={got_sha}")

# Ensure zero external http(s):// asset links inside browser runtime/UI/control files
url_re = re.compile(r"https?://", re.I)
for folder in ("src/runtime", "src/scene", "src/render", "src/semantic", "src/ui", "src/control", "src/preflight"):
    for f in sorted((root / folder).rglob("*")):
        if f.is_file() and f.suffix in (".html", ".css", ".js"):
            txt = f.read_text(encoding="utf-8")
            if url_re.search(txt):
                raise SystemExit(f"External URL found in {f}")
print("Vendor SHA-256 and zero-CDN checks: OK (706,853 B)")
PY

echo "[test] 3. Python CLI syntax and unit checks..."
python3 -m py_compile src/cli/cdp.py src/cli/png_util.py src/cli/preflight.py src/cli/harness.py eval/bench.py
python3 - <<'PY'
import pathlib, struct, zlib
from src.cli.cdp import build_launch_cmd
from src.cli.png_util import crop_rgba, decode_png_rgba, is_blank_rgba, rgba_diff_pixels

for bad in ("--no-sandbox", "--disable-setuid-sandbox", "--ignore-gpu-blocklist"):
    try:
        build_launch_cmd(pathlib.Path("/bin/true"), pathlib.Path("/tmp/opencode"), extra_flags=[bad])
    except ValueError:
        pass
    else:
        raise AssertionError(f"Expected refusal for {bad}")

def chunk(ctype, data):
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)

ihdr = struct.pack(">IIBBBBB", 2, 1, 8, 6, 0, 0, 0)
raw = b"\x00" + bytes([255, 0, 0, 255, 0, 0, 255, 255])
png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
w, h, rgba = decode_png_rgba(png)
assert (w, h) == (2, 1) and not is_blank_rgba(rgba)
cw, ch, cbytes = crop_rgba(rgba, w, h, {"x": 1, "y": 0, "w": 1, "h": 1})
assert (cw, ch) == (1, 1) and list(cbytes) == [0, 0, 255, 255]
assert rgba_diff_pixels(rgba, rgba) == 0
print("Python CLI unit checks: OK")
PY

SHELLCHECK=""
if command -v shellcheck >/dev/null 2>&1; then
  SHELLCHECK="shellcheck"
elif [[ -x "$HOME/.local/bin/shellcheck" ]]; then
  SHELLCHECK="$HOME/.local/bin/shellcheck"
fi
if [[ -n "$SHELLCHECK" ]]; then
  echo "[test] 4. shellcheck on scripts/*.sh and eval/*.sh..."
  "$SHELLCHECK" scripts/lab.sh scripts/test.sh eval/evaluate.sh
fi

if [[ -n "${ENGINE_PATTERN_BROWSER:-}" ]]; then
  echo "[test] 5. Browser Arm A verification (H2 capture, H3 accessibility, H7 seeded faults)..."
  tmp_dir="${TMPDIR:-/tmp/opencode}"
  mkdir -p "$tmp_dir"
  TMPDIR="$tmp_dir" python3 src/cli/harness.py --suite all --out "${HARNESS_OUT:-$tmp_dir/harness-report.json}" >/dev/null
  echo "PASS: all non-browser and browser (H1/H2/H3/H7) tests"
elif [[ "${CI:-}" == "true" ]]; then
  echo "FAIL: CI=true but ENGINE_PATTERN_BROWSER is unset; refusing silent browser skip." >&2
  exit 1
else
  echo "[test] NOTE: Browser tests (H2/H3/H7) skipped locally because ENGINE_PATTERN_BROWSER is unset (local sandboxed Chromium is blocked; CI ubuntu-22.04 runs the full browser suite)."
  echo "PASS: non-browser H1, vendor, and static checks"
fi
