---
type: Reference
title: "M0 Browser Preflight — Headless Chromium on the lab host"
description: "Pinned chrome-headless-shell provenance, SHA-256 checksums, and M0 sandboxed preflight results: blocked on the lab host, verified on GitHub Actions ubuntu-22.04 (explicit SwiftShader)."
tags: [preflight, browser, chromium, webgl2, swiftshader, sandbox, m0]
status: stable
---

# Verdict

**BLOCKED / UNVERIFIED on the lab host (2026-12-21); VERIFIED on GitHub Actions `ubuntu-22.04` with the explicit ANGLE/SwiftShader profile (2026-12-22).**

Per the M0 kill-switch in [plan.md](plan.md), the local graphics lane is **stopped**: sandboxed `chrome-headless-shell` exits immediately (`0/3` in both unforced and explicit ANGLE/SwiftShader profiles) because Ubuntu 26.04 sets `kernel.apparmor_restrict_unprivileged_userns = 1` and user-space Chromium has no usable AppArmor user-namespace profile or SUID sandbox. Per lab boundaries, we did **not** disable the sandbox (`--no-sandbox`), bypass GPU blocklists, install system packages, or change host sysctl/AppArmor rules.

A skip is never green: `src/cli/preflight.py` exits `1` (`"status": "blocked"`).

# Pinned Browser Binary (User-Space Cache)

Kept outside Git and outside `/tmp/opencode` under `~/.cache/engine-pattern-browser/`.

| Field | Value |
| --- | --- |
| Product / channel | Google Chrome for Testing — `chrome-headless-shell` (Stable) |
| Version / revision | `159.0.8154.112` (revision `1739869`) |
| Platform | `linux-arm64` |
| Source URL | `https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.112/linux-arm64/chrome-headless-shell-linux-arm64.zip` |
| Archive size | `130,065,932` bytes (`124.04 MiB`) |
| Archive SHA-256 | `c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00` (verified with `sha256sum -c`) |
| Binary SHA-256 (`chrome-headless-shell`) | `0a0ae9cdeed19e69c21ff4a5df6c499531f949a2ee4e514fe26ad8071ccfd19b` |
| Disk usage (`~/.cache/engine-pattern-browser/`) | `407 MiB` total (`124 MiB` archive + `~283 MiB` extracted, incl. bundled `libEGL.so`, `libGLESv2.so`, `libvk_swiftshader.so`, `libvulkan.so.1`) |
| License | Google Chrome for Testing / Chromium open source (`ABOUT` and `LICENSE.headless_shell` in extracted directory) |
| Shared-library check (`ldd`) | `0` missing libraries (`chrome-headless-shell --version` → `Google Chrome for Testing 159.0.8154.112`) |

# Host Environment Observed

- OS / Arch: Ubuntu 26.04.1 LTS `aarch64`, 2 shared vCPUs (Neoverse-N1), CPU-only.
- `os.access('/dev/dri/renderD128', R_OK | W_OK)`: `False`.
- `/proc/sys/kernel/apparmor_restrict_unprivileged_userns`: `1`.
- `/proc/sys/kernel/unprivileged_userns_clone`: `1`.

# Preflight Results (3/3 Fresh Sandboxed Launches)

Command: `TMPDIR=/tmp/opencode python3 src/cli/preflight.py`

| Profile | Launch | WebGL2 + 2-color readback | Composited PNG | AX tree (`Accessibility.getFullAXTree`) | Result |
| --- | --- | --- | --- | --- | --- |
| `unforced` | `0/3` | unverified (not reached) | unverified (not reached) | unverified (not reached) | **BLOCKED** |
| `explicit_swiftshader` | `0/3` | unverified (not reached) | unverified (not reached) | unverified (not reached) | **BLOCKED** |

## Exact Flags Attempted

- **`unforced`:**
  `--no-first-run --no-default-browser-check --disable-extensions --disable-background-networking --disable-sync --force-color-profile=srgb --font-render-hinting=none --window-size=800,600 --remote-debugging-port=0 --user-data-dir=<ephemeral> about:blank`
- **`explicit_swiftshader`:**
  same flags plus `--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader`

## Exact Error (Identical Across All 6 Fresh Launches)

```text
RuntimeError: Browser exited early (code=-5):
[FATAL:content/browser/zygote_host/zygote_host_impl_linux.cc:145] No usable sandbox!
If you are running on Ubuntu 23.10+ or another Linux distro that has disabled
unprivileged user namespaces with AppArmor, see
https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md.
```

- GL renderer/vendor: not reached (browser exited in zygote before creating renderer/CDP socket).
- Console/JS/HTTP errors: none reached.
- Local offline fixture server (`scripts/lab.sh`): verified HTTP `200` on `/index.html`, `/styles.css`, and `/preflight.js` with `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:`.

# GitHub Actions Runner Preflight (2026-12-22)

`ubuntu-latest` (Ubuntu 24.04) hit the same AppArmor user-namespace block (`No usable sandbox!`) for the user-space browser. `ubuntu-22.04` (`apparmor_restrict_unprivileged_userns=0`) launches the pinned `chrome-headless-shell` sandboxed with no bypass flags. Workflow: `.github/workflows/preflight.yml` (pin `ubuntu-22.04`, Python 3.13, checksummed download, `src/cli/preflight.py --runs 3`).

- Pinned `linux64` archive (`chrome-headless-shell-linux64.zip`, `159.0.8154.112`, `131,970,436` bytes): SHA-256 `698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802`.
- Extracted binary SHA-256: `a8b58fe0879807d121e7e969032a896f890492a4a2ca125918cee67bff6665f9`.
- Run `50934507974` on PR #1 (ubuntu-22.04): `status: pass`.
  - `unforced`: `0/3` — launch, composited screenshot and AX tree work, but `canvas.getContext('webgl2')` returns null (no GPU and no automatic SwiftShader); PNG/RGBA hashes identical across 3 launches.
  - `explicit_swiftshader` (`--use-gl=angle --use-angle=swiftshader-webgl --enable-unsafe-swiftshader`): **`3/3` all checks pass** — sandboxed launch, WebGL2 context + red/blue readback match, composited PNG, browser AX tree (heading, button, slider, `image` role for `<canvas role="img">`); **RGBA and PNG SHA-256 identical across all 3 fresh launches**.
- AX note: Chromium reports `<canvas role="img">` with AX role `image`; the check accepts `image` or `img`.

# Approved Runner

**GitHub Actions `ubuntu-22.04`** with the explicit ANGLE/SwiftShader profile for headless WebGL2; the browser sandbox remains enabled (no `--no-sandbox`, no host changes). `ubuntu-latest` is not usable for this user-space browser because of the AppArmor user-namespace restriction.

# Original Runner Options (lab host blocked, kept for history)



1. **GitHub Actions `ubuntu-latest` (preferred if hosted there):** Runs the exact same Python stdlib CDP harness (`src/cli/preflight.py`) against a pinned Chromium with an AppArmor-permitted runner sandbox; reproducible in CI.
2. **Alternative GPU desktop host (fallback):** Windows desktop with hardware GPU and installed Chrome/Edge; runs the same `src/cli/preflight.py` via `ENGINE_PATTERN_BROWSER`.
3. **Stop graphics lane:** Keep only pure-runtime Bun/Python state-boundary tests (H1 + sled precision regression) and H6 ADR without local browser graphics gates.
