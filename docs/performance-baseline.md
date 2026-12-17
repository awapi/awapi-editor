# Performance baseline — REL-03 (030)

Measured 2026-12-16, before large-file mode. These are local observations, not
cross-platform guarantees or the release sign-off for task 040.

## Environment

- macOS 27.2.1 (26B131), arm64, Mac17,8, Apple M5 Pro, 18 logical CPUs,
  64 GiB RAM, local disk with 1.1 TiB free.
- Awapi Editor 0.5.6, revision `9098f0f91e1f` **plus uncommitted work** including
  status metrics, JSON tools and UUID insertion. Production Vite bundles built
  with `pnpm run build`; Electron 44.11.3, Monaco 0.57.0, Node 22.21.1
  (controller), pnpm 10.33.1.
- Unpackaged Electron loading the built renderer from disk, no Vite server or
  DevTools. Main bundle SHA-256 `03d0315ae463e49644a31aeff9b0f8de3bf7913d0412536a0131a8e9f3e0e7a6`;
  renderer entry `index-DJ8arwz9.js`.

## Results

Five measured trials per normal workload, in run order. Peak is the **maximum
sampled process-tree RSS** across those trials, not additional memory per action.

| Workload | Trials (ms) | Median (ms) | Peak (MiB) | 040 median target |
| --- | --- | ---: | ---: | --- |
| Cold start to blank editor | 532, 530, 532, 519, 539 | 532 | 534 | < 2,000 |
| Open 1 MB | 60, 57, 57, 63, 57 | 57 | 589 | < 500 |
| New tab after 1 MB open | 22, 25, 26, 25, 26 | 25 | 591 | < 100 |
| Launch and restore 50 tabs | 556, 531, 533, 544, 552 | 544 | 567 | — |
| Switch last to first restored tab | 24, 19, 28, 22, 25 | 24 | 573 | < 100 |

Large-file probes used separate fresh processes. Times exclude startup. Each
time and peak pair below describes one attempt; failures are **not** open times.

| Size | Elapsed (ms) | Peak (MiB) | Outcome |
| --- | ---: | ---: | --- |
| 10 MB | 257 | 672 | Opened |
| 20 MB | 473 | 788 | Opened |
| 50 MB | 1,217 | 1,221 | Opened |
| 100 MB | 2,407 | 2,161 | Opened |
| 200 MB | 60,091 | 3,868 | No ready editor by the 60 s deadline; process stopped |
| 1 GB | 674 | 2,353 | Rejected during decoding, `ERR_STRING_TOO_LONG` |

An earlier pass also opened 10 MB in 265 ms and 50 MB in 1,197 ms. The 200 MB
timeout is from that pass. The first 1 GB run logged the same decoder error
but waited for readiness until timeout; the timed rerun stops at the error.
`TextDecoder` could not create a string longer than `0x1fffffe8` characters.
This is a character limit, not a universal file-size limit.

## Proposed thresholds for 031

Check the size **before** reading or decoding the whole file, including on
session restore. Use decimal bytes to match the fixtures.

| File size | Proposed default | Evidence |
| --- | --- | --- |
| Below 20,000,000 bytes | Normal editing | 10 MB opened in 257 ms. |
| 20,000,000 to 49,999,999 bytes | Reduced-cost editing; defer full-document metrics and expensive language features | 20 MB already took 473 ms on this machine. |
| 50,000,000 bytes and above | Paged, explicitly read-only viewer with progress, cancellation and search; never save a partial view over the original | 50 MB exceeded one second and 1 GiB RSS; 100 MB exceeded two seconds and 2 GiB. Larger probes did not open. |

These were conservative starting points for 031. Recheck the
boundaries on lower-memory machines, multibyte text, long lines and structured
files. The baseline measures readiness, not scroll or typing latency.

## Reproduce

From the repository root on a graphical macOS/Linux host with `ps`, run:

```sh
pnpm run build
node scripts/performance.cjs
node scripts/performance.cjs 20 100
```

The [runner](../scripts/performance.cjs) accepts individual cases, e.g.
`node scripts/performance.cjs 1 restore` for a smoke test. Without arguments
it alternates `1` and `restore` five times, then runs `10 50 200 1000` once.
Keep benchmark windows visible and avoid interacting with them. Allow over
1 GB of free disk space and several GiB of memory. Each phase emits a JSON
line. A failed case gives a nonzero exit status; keep stderr for diagnostics.

- Each launch uses new temporary settings, session data and fixtures, removed
  after exit. Cold means a new process and profile, **not** a flushed OS disk
  cache. Fixture creation is outside the timer; recently written data may be cached.
- Plain ASCII UTF-8 `.txt`, LF, 100 bytes per line including LF, repeated
  marked lines from [the fixture generator](../scripts/performance-utils.mjs).
  1 MB = 1,000,000 bytes; 1 GB = 1,000,000,000 bytes. Restore seeds 50 clean
  disk-backed files of 16,000 bytes each, last tab active.
- Start the monotonic timer before process spawn, file-open/new-tab event
  dispatch or tab click. Wait for the expected tab count, character count and
  Monaco line marker (or blank line), then one more animation frame. Restore
  includes launch, not rendering all 50 editors simultaneously.
- The parent samples `ps` about every 30 ms, summing main and descendant RSS.
  Short actions include the latest sample at their start. Peaks can miss
  transients or count shared pages more than once. The runner stops a case
  after 60 seconds and halts the batch above 6 GiB sampled RSS.

## Large-file mode verification (031)

On the same host and runtime, after rebuilding with `pnpm run build`, run
`node scripts/performance.cjs 10 20 50 100 200 1000`. One measured trial per
size on 2026-12-16. The 10 MB and 20 MB times are for an editable document.
At 50 MB and above the timer measures **first page visible**, not loading the
whole file. The runner checks the fixture marker and rendered viewer, jumps
to the last lines and back, starts a no-match search, waits for progress and
times the Cancel click until the cancelled state appears.

| Size | Mode | Ready (ms) | Peak through ready (MiB) | Last / first (ms) | Cancel (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| 10 MB | Normal | 242 | 678 | — | — |
| 20 MB | Reduced | 208 | 779 | — | — |
| 50 MB | Paged | 27 | 564 | 15 / 19 | 9 |
| 100 MB | Paged | 26 | 551 | 15 / 20 | 10 |
| 200 MB | Paged | 22 | 543 | 28 / 40 | 16 |
| 1 GB | Paged | 25 | 548 | 15 / 18 | 18 |

Peak sampled RSS across the entire 1 GB navigation and cancellation trial
was 593 MiB. The viewer reads nominal 256 KiB pages, preferring a line break
within 4 KiB of each boundary. Long lines may span pages. Search carries a
possible partial match to the next page and stops issuing reads on cancellation;
one bounded in-flight read may finish and its result is discarded. Encoding
is inferred from a short sample, not from a validation pass over the full file.
These timings do not measure a complete 1 GB search or replace the five-run
release checks.
