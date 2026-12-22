# Vendored Three.js (`0.174.0`)

`engine-pattern` vendors a minimal, pinned ES-module subset of [Three.js](https://threejs.org/) (`0.174.0`, MIT license) so the hybrid WebGL2 fixture runs 100% locally and offline under strict `script-src 'self'` CSP with zero Node.js build step, zero CDN calls, and no duplicate copy.

`OrbitControls.js` and `RoomEnvironment.js` are intentionally omitted: camera presets (`iso`, `side`) live strictly inside the pure runtime state (`src/runtime/state.js`) and never inside mutable renderer controls.

## Files and SHA-256 Checksums

Total vendored size: **706,853 bytes** uncompressed.

| File | Bytes | SHA-256 | Upstream source |
| --- | ---: | --- | --- |
| `three.core.min.js` | 370199 | `5b48b9aeb135d530189b434a983ddf1d9483f67cf52f26adda8622a7bdd30708` | `https://unpkg.com/three@0.174.0/build/three.core.min.js` |
| `three.module.min.js` | 336654 | `55a51b908c29dfe6b9589d4556dba6fb870a14a118646f155b96b0d33e3e2bea` | `https://unpkg.com/three@0.174.0/build/three.module.min.js` |

## Local Modifications

None. Both files are verbatim upstream builds verified against their SHA-256 checksums.

## License

```text
The MIT License

Copyright © 2010-2025 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
