# Codex usage scanner measurements

Measured on December 31, 2026 on macOS arm64 with Node 25.9.0. Baseline is main at d10351b. Implementation is on feat/rust-token-scanner. No additional transcript parser has been moved to Rust.

## Implementation

Read-only overview requests reuse the pane snapshot already taken by the request. Terminal mutations still obtain fresh status. Team token reporting parses dispatch timestamps once and uses sorted timestamp lookup, retaining audit order and ambiguity handling for overlapping intervals.

Codex account usage uses a dedicated harbor-host --token-scan process. Node selects profile files, combines concurrent reads of the same login generation and preserves the usage API and 30-second cache. Rust scans one file at a time with a reusable 2 MiB tail buffer. Limits are eight in-flight requests, 24 files per request, 128 KiB request framing and 64 KiB per selected measurement. Startup work counts against the queue limit. A scanner timeout closes its own process. It can restart on the next request. Existing PTYs stay open.

The host advertises tokenScanV1. An older installed host continues using the JavaScript reader until rebuilt. The compatibility reader now reads files sequentially. Invalid records, symlink files and oversized measurements are skipped. RFC 3339 timestamps with UTC or numeric timezone offsets are accepted. Nonstandard timestamp strings accepted by JavaScript Date.parse are outside the Rust format contract.

## Overview and Team measurements

The overview fixture has six shell sessions with kind=agent, mocked tmux and ps commands, and authenticated HTTP requests. Each cell is the median of five warm bursts. A four-client burst ends after all four responses finish.

| Work | Baseline | Updated | Observed tmux calls per burst |
| --- | ---: | ---: | --- |
| One overview client | 251.5 ms | 41.0 ms | 7 → 1 |
| Four overview clients | 875.7 ms | 42.7 ms | 25–28 → 1 |
| 1,000 completed Team turns | 189.95 ms | 7.77 ms | Not applicable |

Team results are medians of seven warm, alternating runs. The fixture has one dispatch and one Codex usage event per turn. All results match the baseline, including token totals. Neither fixture models full production histories.

## CPU, RAM, concurrent scans and terminal input

The committed script scripts/bench-token-scan.mjs generates synthetic files in a temporary directory. It reads the last 2 MiB of each of 24 files, with one token_count row per 50 records. File generation and two warm-up scans occur before measurement. Every scan asserts equality with the expected usage response. No account cache or request coalescing is used, so four clients create four independent scans.

Each case runs for at least 2.5 seconds in a fresh Node process, with three repetitions and alternating baseline/Rust order. A separate parent sends a uniquely identified terminal input every 20 ms over a real localhost WebSocket. The application socket binding forwards it through harbor-host to a raw-mode Node process in a real PTY, which echoes it back. Timing ends at receipt of the echo in the parent. This path excludes tmux, a browser renderer, WAN connections and provider CLIs.

CPU time is sampled from ps for the Node process and descendants, including the Rust host, scanner and PTY echo child. CPU milliseconds per scan divides aggregate CPU time by completed scans. It is not instantaneous CPU utilization. Peak RAM is the maximum sampled sum of descendant RSS in MiB at 100 ms intervals. Shared pages may be counted more than once and short peaks may be missed. The benchmark parent and ps processes are excluded. Asynchronous ps sampling avoids blocking the input sender.

The table gives the median across three repetitions of each reported statistic. The input p95 in each repetition includes only inputs that received echoes. Input loss is listed separately.

| Metric | Baseline, 1 client | Rust, 1 client | Baseline, 4 clients | Rust, 4 clients |
| --- | ---: | ---: | ---: | ---: |
| Scan p50, ms | 43.52 | 6.47 | 188.91 | 24.50 |
| Scan p95, ms | 62.60 | 12.82 | 270.71 | 26.18 |
| Aggregate CPU ms per scan | 79.12 | 7.48 | 71.60 | 6.70 |
| Peak summed RSS, MiB | 835.66 | 124.61 | 1,106.92 | 125.84 |
| Terminal input p50, ms | 18.86 | 0.52 | 79.04 | 0.43 |
| Terminal input p95, ms | 39.42 | 1.68 | 171.36 | 0.98 |
| Inputs sent across all repetitions | 357 | 305 | 374 | 358 |
| Inputs without an echo | 0 | 0 | 321 | 0 |
| PTY exits across three repetitions | 0 | 0 | 3 | 0 |

The baseline four-client fixture exhausted the existing bounded PTY input queue and closed the echo terminal in every repetition. Its latency percentiles therefore describe the surviving samples and cannot represent successful continuous input. This result is specific to repeated uncached scans and 50-Hz input.

One Rust one-client repetition had an input p95 of 85.83 ms and a maximum of 752.91 ms, with a scan p95 of 52.89 ms. The cause was not isolated. All 73 inputs in that repetition eventually echoed. The other two Rust one-client input p95 values were 0.67 and 1.68 ms. This short benchmark on a shared development machine does not establish a production latency guarantee or a 50-host capacity claim.

## Verification

- The full Node suite completed with 1,202 passed, 11 failed and one platform skip out of 1,214 tests. The same 11 failures reproduce in the untouched d10351b checkout. Two concern account-removal history, one Team conversation markup and eight Team header fixtures. Their code is outside this change.
- The focused 31-test Node run passed across native runtime, Codex usage, session tokens, Team request tokens and terminal I/O. A subsequent native/Codex run also tests timeout cleanup with a shortened test timer.
- Rust unit tests passed, six of six. Clippy with warnings denied and rustfmt passed.
- Go transport tests passed with the race detector.
- Native build and production Vite build passed. Vite retains existing warnings about a missing team-browser-panel.css path and large chunks.
- The monitoring and real tmux/PTY smoke test passed in an isolated monitor. The user's running monitor was not restarted.
- The old v1.4.1 host returns the legacy-reader capability result and still serves monitoring.
- Tests cover latest independent quota/token records, ties, timezone offsets, escaped token labels, malformed/incomplete rows, truncated 2 MiB tails, request/file limits, queue saturation and recovery, same-login read coalescing, login-generation cache isolation, scanner crash recovery and live PTY input after scanner timeout.

Windows and Linux execution were not run locally. Multi-platform CI and sustained production testing remain necessary before broader migration.

## Reproduction

Build native binaries first. Provide a separate baseline checkout with its dependencies available. The benchmark only creates and deletes its own temporary data.

~~~sh
rtk npm run build:native
rtk proxy node scripts/bench-token-scan.mjs /path/to/baseline-checkout
rtk proxy node --import ./test/setup-env.js scripts/bench-overview.mjs /path/to/baseline-checkout --shell
rtk proxy node --import ./test/setup-env.js scripts/bench-overview.mjs --shell
rtk proxy node --import ./test/setup-env.js --test --test-concurrency=1 test/native-runtime.test.js test/codex-usage.test.js test/session-tokens.test.js test/team-request-tokens.test.js test/terminal-io.test.js
rtk proxy cargo test --locked --manifest-path native/host/Cargo.toml
rtk proxy cargo clippy --locked --manifest-path native/host/Cargo.toml --all-targets -- -D warnings
rtk proxy cargo fmt --manifest-path native/host/Cargo.toml --check
rtk proxy go -C native/transport test -race ./...
rtk npm run build
~~~

Raw benchmark records accompany the session report. Implementation and initial review were completed on feat/rust-token-scanner before inclusion in v1.4.2.

